import { describe, expect, it } from "vitest";
import type { GameState } from "@werewolf-gm/game-engine";
import {
  PRESET_RULESET,
  applyCommand,
  createGame,
  evaluateVictory,
  playerView,
  publicView,
  selectableTargets,
} from "@werewolf-gm/game-engine";
import {
  executeAndNight,
  finishNight,
  gameWithRoles,
  makeContext,
  run,
  settingsWith,
  startFirstNight,
  toVoting,
  viewOf,
} from "./support/engine-helpers";

const V = "villager";
const W = "werewolf";
const SEER = "seer";
const KNIGHT = "knight";
const MEDIUM = "medium";
const MADMAN = "madman";
const WITCH = "witch";
const LOVER = "lover";

/** 最初の夜を終えて 2 日目の夜に入った状態（初日の処刑はなし）。 */
function secondNight(roles: string[], settings = settingsWith()): GameState {
  const night1 = startFirstNight(gameWithRoles(roles, settings));
  return executeAndNight(toVoting(finishNight(night1)), null);
}

function deathsAtDawn(state: GameState): string[] {
  return state.dawn?.deaths ?? [];
}

describe("createGame", () => {
  const ctx = makeContext();
  const players = [
    { id: "a", name: "A" },
    { id: "b", name: "B" },
    { id: "c", name: "C" },
    { id: "d", name: "D" },
  ];

  it("deals roles and starts role confirmation", () => {
    const result = createGame(
      { players, counts: { werewolf: 1, seer: 1, villager: 2 }, settings: settingsWith() },
      ctx,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.phase.phase).toBe("ROLE_ASSIGNMENT");
    expect(result.value.players.map((p) => p.seat)).toEqual([0, 1, 2, 3]);
  });

  it("rejects an invalid composition", () => {
    const result = createGame(
      { players, counts: { werewolf: 2, villager: 2 }, settings: settingsWith() },
      ctx,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("VALIDATION_FAILED");
  });

  it("rejects duplicate names", () => {
    const result = createGame(
      {
        players: [...players.slice(0, 3), { id: "d", name: " A " }],
        counts: { werewolf: 1, villager: 3 },
        settings: settingsWith(),
      },
      ctx,
    );
    expect(result.ok).toBe(false);
  });

  it("rejects timers out of range", () => {
    const result = createGame(
      {
        players,
        counts: { werewolf: 1, villager: 3 },
        settings: settingsWith({
          timers: { dayDiscussionSeconds: 5, nightSeconds: null, votingSeconds: null },
        }),
      },
      ctx,
    );
    expect(result.ok).toBe(false);
  });
});

describe("role confirmation", () => {
  it("waits until every player has confirmed", () => {
    const game = gameWithRoles([W, SEER, V, V]);
    const early = applyCommand(game, { type: "ADVANCE" }, makeContext());
    expect(early.ok).toBe(false);
    if (!early.ok) expect(early.error.code).toBe("CONFLICT");
    const night = startFirstNight(game);
    expect(night.phase.phase).toBe("NIGHT");
    expect(night.nightNumber).toBe(1);
  });
});

describe("first night (D-009 / D-013)", () => {
  it("gives everyone a dummy task: no attack, guard or potions", () => {
    const night = startFirstNight(gameWithRoles([W, SEER, KNIGHT, WITCH, V]));
    for (const p of night.players) {
      expect(night.night?.tasks[p.id]?.kind).toBe("DUMMY");
    }
    expect(deathsAtDawn(finishNight(night))).toEqual([]);
  });

  it("tells the seer a random non-werewolf at dawn (AT_DAWN)", () => {
    const night = startFirstNight(gameWithRoles([W, SEER, MADMAN, V, V]));
    expect(viewOf(night, "p1").privateResults).toEqual([]);
    const dawn = finishNight(night);
    const [result] = viewOf(dawn, "p1").privateResults;
    expect(result?.verdict).toBe("NOT_WEREWOLF");
    expect(["p2", "p3", "p4"]).toContain(result?.targetId);
  });

  it("tells the seer immediately when results are shown on submit (D-025)", () => {
    const night = startFirstNight(
      gameWithRoles([W, SEER, V, V], settingsWith({ resultTiming: "ON_SUBMIT" })),
    );
    const [result] = viewOf(night, "p1").privateResults;
    expect(result).toMatchObject({ abilityId: "seer.first-night", verdict: "NOT_WEREWOLF" });
    expect(result?.targetId).not.toBe("p0");
    expect(result?.targetId).not.toBe("p1");
  });

  it("shows wolves their teammates and lovers their partner", () => {
    const night = startFirstNight(gameWithRoles([W, W, LOVER, LOVER, V, V, V]));
    expect(viewOf(night, "p0").allies).toEqual([
      { playerId: "p1", relation: "ROLE_MEMBER", roleId: W },
    ]);
    expect(viewOf(night, "p2").allies).toEqual([
      { playerId: "p3", relation: "LINKED_PARTNER", roleId: LOVER },
    ]);
    expect(viewOf(night, "p4").allies).toEqual([]);
  });
});

describe("night resolution (P-07)", () => {
  it("kills the werewolf's target and announces names only", () => {
    const night = secondNight([W, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p2"] },
      ]),
    );
    expect(dawn.phase.phase).toBe("NIGHT_RESOLUTION");
    expect(dawn.dawn).toEqual({ nightNumber: 2, deaths: ["p2"] });
    expect(dawn.players[2]?.alive).toBe(false);
    expect(publicView(dawn).players[2]).toEqual({ id: "p2", name: "P2", seat: 2, alive: false });
  });

  it("does not attack when no werewolf submits (D-007)", () => {
    expect(deathsAtDawn(finishNight(secondNight([W, V, V, V])))).toEqual([]);
  });

  it("does not let werewolves target werewolves (D-028)", () => {
    const night = secondNight([W, W, V, V, V]);
    expect(selectableTargets(night, "p0", "werewolf.attack")).toEqual(["p2", "p3", "p4"]);
    const result = applyCommand(
      night,
      { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p1"] },
      makeContext(),
    );
    expect(result.ok).toBe(false);
  });

  it("follows the majority of werewolves", () => {
    const night = secondNight([W, W, W, V, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p3"] },
        { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "werewolf.attack", targetIds: ["p4"] },
        { type: "SUBMIT_ABILITY", playerId: "p2", abilityId: "werewolf.attack", targetIds: ["p4"] },
      ]),
    );
    expect(deathsAtDawn(dawn)).toEqual(["p4"]);
  });

  it("picks one of the tied targets at random", () => {
    const night = secondNight([W, W, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p2"] },
        { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "werewolf.attack", targetIds: ["p3"] },
      ]),
    );
    expect(deathsAtDawn(dawn)).toHaveLength(1);
    expect(["p2", "p3"]).toContain(deathsAtDawn(dawn)[0]);
  });

  it("shows a werewolf the teammates' current choice (D-007 / P-31)", () => {
    const night = run(secondNight([W, W, SEER, V, V, V]), [
      { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p3"] },
    ]);
    const wolf = viewOf(night, "p1").night?.abilities[0];
    expect(wolf?.teammateChoices).toEqual([{ playerId: "p0", targetIds: ["p3"] }]);
    // 人狼以外には見えない。
    expect(JSON.stringify(viewOf(night, "p2"))).not.toContain("werewolf.attack");
  });

  it("protects the knight's target from the attack", () => {
    const night = secondNight([W, KNIGHT, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p2"] },
        { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "knight.guard", targetIds: ["p2"] },
      ]),
    );
    expect(deathsAtDawn(dawn)).toEqual([]);
  });

  it("does not let the knight guard themself by default (P-10)", () => {
    const night = secondNight([W, KNIGHT, V, V, V]);
    expect(selectableTargets(night, "p1", "knight.guard")).not.toContain("p1");
  });

  it("can forbid guarding the same person twice in a row (D-010)", () => {
    const settings = settingsWith({
      knight: { allowSelfGuard: true, allowConsecutiveGuard: false },
    });
    const night2 = secondNight([W, KNIGHT, V, V, V, V, V], settings);
    expect(selectableTargets(night2, "p1", "knight.guard")).toContain("p1");
    const night3 = executeAndNight(
      toVoting(
        finishNight(
          run(night2, [
            {
              type: "SUBMIT_ABILITY",
              playerId: "p1",
              abilityId: "knight.guard",
              targetIds: ["p2"],
            },
          ]),
        ),
      ),
      null,
    );
    expect(night3.nightNumber).toBe(3);
    expect(selectableTargets(night3, "p1", "knight.guard")).not.toContain("p2");
  });

  it("lets the witch heal (including herself) and poison through protection (P-11)", () => {
    const night = secondNight([W, WITCH, KNIGHT, V, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p1"] },
        { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "witch.heal", targetIds: ["p1"] },
        { type: "SUBMIT_ABILITY", playerId: "p2", abilityId: "knight.guard", targetIds: ["p3"] },
        { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "witch.poison", targetIds: ["p3"] },
      ]),
    );
    // 魔女は回復薬で生き残り、毒薬は護衛を貫通する。
    expect(deathsAtDawn(dawn)).toEqual(["p3"]);
    expect(dawn.players[3]?.death?.cause).toBe("POISON");
  });

  it("uses each potion only once (D-006)", () => {
    const night2 = secondNight([W, WITCH, V, V, V, V, V]);
    const night3 = executeAndNight(
      toVoting(
        finishNight(
          run(night2, [
            { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "witch.heal", targetIds: ["p2"] },
          ]),
        ),
      ),
      null,
    );
    expect(night3.night?.tasks.p1).toEqual({ kind: "ABILITY", abilityIds: ["witch.poison"] });
  });

  it("does not consume a potion that was chosen and then cleared", () => {
    const night2 = secondNight([W, WITCH, V, V, V, V, V]);
    const cleared = run(night2, [
      { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "witch.poison", targetIds: ["p2"] },
      { type: "CLEAR_ABILITY", playerId: "p1", abilityId: "witch.poison" },
    ]);
    const night3 = executeAndNight(toVoting(finishNight(cleared)), null);
    expect(deathsAtDawn(finishNight(cleared))).toEqual([]);
    expect(night3.night?.tasks.p1).toEqual({
      kind: "ABILITY",
      abilityIds: ["witch.heal", "witch.poison"],
    });
  });

  it("kills the partner of a dead lover (D-008)", () => {
    const night = secondNight([W, LOVER, LOVER, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p1"] },
      ]),
    );
    expect(deathsAtDawn(dawn)).toEqual(["p1", "p2"]);
    expect(dawn.players[2]?.death?.cause).toBe("LINKED_DEATH");
  });
});

describe("seer and medium results", () => {
  it("shows the seer's result at dawn only to the seer (AT_DAWN)", () => {
    const night = run(secondNight([W, SEER, V, V, V]), [
      { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "seer.divine", targetIds: ["p0"] },
    ]);
    expect(viewOf(night, "p1").privateResults.filter((r) => r.nightNumber === 2)).toEqual([]);
    const dawn = finishNight(night);
    expect(viewOf(dawn, "p1").privateResults.filter((r) => r.nightNumber === 2)).toEqual([
      {
        playerId: "p1",
        abilityId: "seer.divine",
        nightNumber: 2,
        targetId: "p0",
        verdict: "WEREWOLF",
      },
    ]);
    expect(viewOf(dawn, "p2").privateResults).toEqual([]);
  });

  it("shows the seer's result on submit and locks the choice (D-025)", () => {
    const night = run(
      secondNight([W, SEER, MADMAN, V, V], settingsWith({ resultTiming: "ON_SUBMIT" })),
      [{ type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "seer.divine", targetIds: ["p2"] }],
    );
    const view = viewOf(night, "p1");
    expect(view.privateResults.at(-1)).toMatchObject({ targetId: "p2", verdict: "NOT_WEREWOLF" });
    expect(view.night?.abilities[0]?.locked).toBe(true);
    const again = applyCommand(
      night,
      { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "seer.divine", targetIds: ["p0"] },
      makeContext(),
    );
    expect(again.ok).toBe(false);
    const cleared = applyCommand(
      night,
      { type: "CLEAR_ABILITY", playerId: "p1", abilityId: "seer.divine" },
      makeContext(),
    );
    expect(cleared.ok).toBe(false);
    // 夜の解決で結果を二重に作らない。
    const dawn = finishNight(night);
    expect(viewOf(dawn, "p1").privateResults.filter((r) => r.nightNumber === 2)).toHaveLength(1);
  });

  it("tells the medium whether the executed player was a werewolf (D-015)", () => {
    const night1 = startFirstNight(
      gameWithRoles([W, W, MEDIUM, V, V, V, V], settingsWith({ resultTiming: "ON_SUBMIT" })),
    );
    const night2 = executeAndNight(toVoting(finishNight(night1)), "p0");
    expect(night2.phase.phase).toBe("NIGHT");
    expect(viewOf(night2, "p2").privateResults).toEqual([
      {
        playerId: "p2",
        abilityId: "medium.read",
        nightNumber: 2,
        targetId: "p0",
        verdict: "WEREWOLF",
      },
    ]);
    expect(night2.night?.tasks.p2?.kind).toBe("DUMMY");
  });

  it("reports no execution to the medium (P-09)", () => {
    const night2 = secondNight([W, MEDIUM, V, V, V]);
    const dawn = finishNight(night2);
    expect(viewOf(dawn, "p1").privateResults).toEqual([
      {
        playerId: "p1",
        abilityId: "medium.read",
        nightNumber: 2,
        targetId: null,
        verdict: "NO_TARGET",
      },
    ]);
  });
});

describe("voting (P-05 / D-027)", () => {
  function votingDay(roles: string[], settings = settingsWith()): GameState {
    return toVoting(finishNight(startFirstNight(gameWithRoles(roles, settings))));
  }

  it("rejects a vote for oneself", () => {
    const voting = votingDay([W, V, V, V, V]);
    const result = applyCommand(
      voting,
      { type: "CAST_VOTE", voterId: "p1", targetId: "p1" },
      makeContext(),
    );
    expect(result.ok).toBe(false);
  });

  it("executes the player with the most votes and reveals the votes", () => {
    const voting = votingDay([W, V, V, V, V]);
    const resolved = run(voting, [
      { type: "CAST_VOTE", voterId: "p1", targetId: "p0" },
      { type: "CAST_VOTE", voterId: "p2", targetId: "p0" },
      { type: "CAST_VOTE", voterId: "p3", targetId: "p1" },
      { type: "CAST_VOTE", voterId: "p3", targetId: "p0" }, // 締切までは変更できる
      { type: "CAST_VOTE", voterId: "p0", targetId: "p1" },
      { type: "RESOLVE_VOTE" },
    ]);
    const outcome = resolved.voteHistory.at(-1);
    expect(outcome?.result).toEqual({ type: "EXECUTED", playerId: "p0", byRandom: false });
    expect(outcome?.tally).toEqual({ p0: 3, p1: 1 });
    expect(outcome?.votes).toContainEqual({ voterId: "p4", targetId: null });
    expect(resolved.players[0]?.alive).toBe(false);
  });

  it("does not execute anyone when everyone abstains (D-027)", () => {
    const resolved = run(votingDay([W, V, V, V, V]), [{ type: "RESOLVE_VOTE" }]);
    expect(resolved.voteHistory.at(-1)?.result).toEqual({ type: "NO_EXECUTION" });
    expect(resolved.players.every((p) => p.alive)).toBe(true);
  });

  it("holds one runoff between the tied players, then picks at random", () => {
    const voting = votingDay([W, V, V, V, V]);
    const tied = run(voting, [
      { type: "CAST_VOTE", voterId: "p0", targetId: "p1" },
      { type: "CAST_VOTE", voterId: "p1", targetId: "p0" },
      { type: "RESOLVE_VOTE" },
    ]);
    expect(tied.voteHistory.at(-1)?.result).toEqual({ type: "RUNOFF", candidates: ["p0", "p1"] });
    const runoff = run(tied, [{ type: "ADVANCE" }]);
    expect(runoff.phase.phase).toBe("VOTING");
    expect(runoff.voting?.candidates).toEqual(["p0", "p1"]);
    expect(viewOf(runoff, "p0").voteOptions).toEqual(["p1"]);
    const decided = run(runoff, [
      { type: "CAST_VOTE", voterId: "p2", targetId: "p0" },
      { type: "CAST_VOTE", voterId: "p3", targetId: "p1" },
      { type: "RESOLVE_VOTE" },
    ]);
    const result = decided.voteHistory.at(-1)?.result;
    expect(result?.type).toBe("EXECUTED");
    if (result?.type === "EXECUTED") {
      expect(result.byRandom).toBe(true);
      expect(["p0", "p1"]).toContain(result.playerId);
    }
  });

  it("records only the executed player in the point-and-input method (P-33)", () => {
    const voting = votingDay(
      [W, V, V, V, V],
      settingsWith({ voting: { method: "POINT_AND_INPUT", allowSelfVote: false, runoff: true } }),
    );
    const vote = applyCommand(
      voting,
      { type: "CAST_VOTE", voterId: "p1", targetId: "p0" },
      makeContext(),
    );
    expect(vote.ok).toBe(false);
    const resolved = run(voting, [{ type: "RECORD_EXECUTION", targetId: "p2" }]);
    expect(resolved.voteHistory.at(-1)).toMatchObject({
      method: "POINT_AND_INPUT",
      votes: [],
      result: { type: "EXECUTED", playerId: "p2", byRandom: false },
      deaths: ["p2"],
    });
  });

  it("takes the executed lover's partner along (D-008)", () => {
    const voting = votingDay([W, LOVER, LOVER, V, V, V]);
    const resolved = run(voting, [
      { type: "CAST_VOTE", voterId: "p0", targetId: "p1" },
      { type: "RESOLVE_VOTE" },
    ]);
    expect(resolved.voteHistory.at(-1)?.deaths).toEqual(["p1", "p2"]);
  });
});

describe("victory (P-08)", () => {
  it("lets the village win when the last werewolf is executed", () => {
    const night1 = startFirstNight(gameWithRoles([W, SEER, V, V]));
    const finished = executeAndNight(toVoting(finishNight(night1)), "p0");
    expect(finished.phase.phase).toBe("FINISHED");
    expect(finished.result).toEqual({
      winnerFactionId: "village",
      winConditionId: "village",
      winners: ["p1", "p2", "p3"],
    });
    expect(publicView(finished).revealedRoles).toEqual({ p0: W, p1: SEER, p2: V, p3: V });
  });

  it("lets werewolves (and the madman) win at parity after a night", () => {
    const night1 = startFirstNight(gameWithRoles([W, MADMAN, V, V, V]));
    // 1 日目: 村人 p2 を処刑 → 人狼 1・人狼以外 3
    const night2 = executeAndNight(toVoting(finishNight(night1)), "p2");
    // 2 日目の夜: p3 を襲撃 → 人狼 1・人狼以外 2
    const day2 = finishNight(
      run(night2, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p3"] },
      ]),
    );
    const night3 = executeAndNight(toVoting(day2), "p4");
    // 処刑後: 人狼 1・人狼以外 1（狂人）→ 人狼陣営の勝ち
    expect(night3.phase.phase).toBe("FINISHED");
    expect(night3.result?.winnerFactionId).toBe("werewolf");
    expect(night3.result?.winners).toEqual(["p0", "p1"]);
  });

  it("lets surviving lovers steal the win (D-008)", () => {
    const night1 = startFirstNight(gameWithRoles([W, LOVER, LOVER, V, V]));
    const finished = executeAndNight(toVoting(finishNight(night1)), "p0");
    expect(finished.result).toEqual({
      winnerFactionId: "lovers",
      winConditionId: "lovers",
      winners: ["p1", "p2"],
    });
  });

  it("is a draw when nobody survives", () => {
    const game = gameWithRoles([W, V, V]);
    const players = game.players.map((p) => ({ ...p, alive: false }));
    expect(evaluateVictory(PRESET_RULESET, players)).toEqual({
      winnerFactionId: null,
      winConditionId: null,
      winners: [],
    });
  });

  it("is undecided while werewolves are a minority", () => {
    expect(evaluateVictory(PRESET_RULESET, gameWithRoles([W, V, V]).players)).toBeNull();
  });
});

describe("other commands", () => {
  it("extends the day (P-32)", () => {
    const day = run(finishNight(startFirstNight(gameWithRoles([W, V, V, V]))), [
      { type: "ADVANCE" },
    ]);
    expect(day.phase.phase).toBe("DAY");
    const deadline = day.phase.deadlineAt as number;
    const extended = run(day, [{ type: "EXTEND_DAY", seconds: 60 }]);
    expect(extended.phase.deadlineAt).toBe(deadline + 60_000);
  });

  it("cancels the game and reveals the roles", () => {
    const cancelled = run(startFirstNight(gameWithRoles([W, V, V, V])), [{ type: "CANCEL" }]);
    expect(cancelled.phase.phase).toBe("CANCELLED");
    expect(publicView(cancelled).revealedRoles).not.toBeNull();
    const after = applyCommand(cancelled, { type: "ADVANCE" }, makeContext());
    expect(after.ok).toBe(false);
  });

  it("rejects actions in the wrong phase", () => {
    const night = startFirstNight(gameWithRoles([W, V, V, V]));
    const result = applyCommand(
      night,
      { type: "CAST_VOTE", voterId: "p1", targetId: "p0" },
      makeContext(),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_PHASE_TRANSITION");
  });

  it("rejects actions from dead players", () => {
    const night = secondNight([W, SEER, V, V, V]);
    const dawn = finishNight(
      run(night, [
        { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p1"] },
      ]),
    );
    const night3 = executeAndNight(toVoting(dawn), null);
    expect(night3.night?.tasks.p1?.kind).toBe("SPECTATOR");
    const result = applyCommand(
      night3,
      { type: "SUBMIT_ABILITY", playerId: "p1", abilityId: "seer.divine", targetIds: ["p0"] },
      makeContext(),
    );
    expect(result.ok).toBe(false);
  });

  it("keeps the state JSON-serializable", () => {
    const state = finishNight(secondNight([W, SEER, KNIGHT, WITCH, LOVER, LOVER, V, V]));
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});

describe("projection", () => {
  it("does not include other players' roles before the end", () => {
    const night = startFirstNight(gameWithRoles([W, SEER, V, V]));
    const view = viewOf(night, "p2");
    expect(view.revealedRoles).toBeNull();
    expect(view.allies).toEqual([]);
    for (const p of view.players)
      expect(Object.keys(p).sort()).toEqual(["alive", "id", "name", "seat"]);
    expect(view.self.roleId).toBe(V);
    const json = JSON.stringify(view);
    expect(json).not.toContain('"roleId":"werewolf"');
    expect(json).not.toContain('"roleId":"seer"');
  });

  it("does not show another player's vote during voting", () => {
    const voting = run(toVoting(finishNight(startFirstNight(gameWithRoles([W, V, V, V])))), [
      { type: "CAST_VOTE", voterId: "p1", targetId: "p0" },
    ]);
    expect(viewOf(voting, "p1").ownVote).toEqual({ targetId: "p0" });
    expect(viewOf(voting, "p2").ownVote).toBeNull();
    expect(JSON.stringify(publicView(voting))).not.toContain('"votes"');
  });

  it("returns null for an unknown player", () => {
    expect(playerView(startFirstNight(gameWithRoles([W, V, V])), "nobody")).toBeNull();
  });
});
