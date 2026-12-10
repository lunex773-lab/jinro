import { describe, expect, it } from "vitest";
import type { GameCommand, GameSettings, GameState } from "@werewolf-gm/game-engine";
import {
  applyCommand,
  createGame,
  gmView,
  nextAutomaticStep,
  participantView,
  pickOne,
  publicView,
  recommendedComposition,
  seededRandom,
  solveDummyChallenge,
  spectatorView,
} from "@werewolf-gm/game-engine";
import {
  finishNight,
  gameWithRoles,
  makeContext,
  run,
  settingsWith,
  startFirstNight,
  viewOf,
} from "./support/engine-helpers";

/** オンライン（AUTO_GM）の設定。発表の表示時間を付ける（P-37）。 */
function onlineSettings(overrides: Partial<GameSettings> = {}): GameSettings {
  return {
    ...settingsWith(overrides),
    autoAdvance: { afterRolesConfirmedSeconds: 3, revealSeconds: 10 },
  };
}

function at(now: number) {
  return makeContext(1, now);
}

const ROLES = ["werewolf", "seer", "villager", "villager", "villager"];

describe("auto-advance settings", () => {
  it("rejects out-of-range values", () => {
    const players = ROLES.map((_, i) => ({ id: `p${i}`, name: `P${i}` }));
    const counts = { werewolf: 1, seer: 1, villager: 3 };
    for (const autoAdvance of [
      { afterRolesConfirmedSeconds: 0, revealSeconds: 10 },
      { afterRolesConfirmedSeconds: 3, revealSeconds: 61 },
      { afterRolesConfirmedSeconds: 1.5, revealSeconds: 10 },
    ]) {
      const result = createGame(
        { players, counts, settings: { ...settingsWith(), autoAdvance } },
        makeContext(),
      );
      expect(result.ok).toBe(false);
    }
  });

  it("sets a deadline once every player has confirmed, and only once", () => {
    let state = gameWithRoles(ROLES, onlineSettings());
    for (const p of state.players.slice(0, -1)) {
      state = run(state, [{ type: "CONFIRM_ROLE", playerId: p.id }], at(2_000_000));
      expect(state.phase.deadlineAt).toBeNull();
    }
    state = run(state, [{ type: "CONFIRM_ROLE", playerId: "p4" }], at(2_000_000));
    expect(state.phase.deadlineAt).toBe(2_003_000);
    // もう一度押しても締切は延びない。
    state = run(state, [{ type: "CONFIRM_ROLE", playerId: "p4" }], at(2_001_000));
    expect(state.phase.deadlineAt).toBe(2_003_000);
  });

  it("does not set the deadline without auto-advance (pass-and-play)", () => {
    const state = run(
      gameWithRoles(ROLES),
      ROLES.map((_, i) => ({ type: "CONFIRM_ROLE" as const, playerId: `p${i}` })),
    );
    expect(state.phase.deadlineAt).toBeNull();
  });

  it("puts a deadline on the dawn and vote result screens", () => {
    const night = startFirstNight(gameWithRoles(ROLES, onlineSettings()), at(1_000_000));
    const dawn = finishNight(night, at(1_100_000));
    expect(dawn.phase.phase).toBe("NIGHT_RESOLUTION");
    expect(dawn.phase.deadlineAt).toBe(1_110_000);
    const withoutAuto = finishNight(startFirstNight(gameWithRoles(ROLES)), at(1_100_000));
    expect(withoutAuto.phase.deadlineAt).toBeNull();
  });
});

describe("forced advance (P-40)", () => {
  it("moves to the night without waiting for every confirmation", () => {
    const state = run(gameWithRoles(ROLES, onlineSettings()), [
      { type: "CONFIRM_ROLE", playerId: "p0" },
    ]);
    expect(applyCommand(state, { type: "ADVANCE" }, makeContext()).ok).toBe(false);
    const forced = run(state, [{ type: "ADVANCE", force: true }]);
    expect(forced.phase.phase).toBe("NIGHT");
    expect(forced.phase.transitionReason).toBe("ROLES_FORCED");
    // 未確認の人も夜の操作を受け取る（戻ってから役職を確認できる）。
    expect(forced.night?.tasks.p4).toBeDefined();
  });
});

describe("pause and resume (P-03)", () => {
  it("blocks other commands while paused and extends the deadline on resume", () => {
    const night = startFirstNight(gameWithRoles(ROLES, onlineSettings()), at(1_000_000));
    expect(night.phase.deadlineAt).toBe(1_060_000);
    const paused = run(night, [{ type: "PAUSE" }], at(1_010_000));
    expect(publicView(paused).paused).toBe(true);
    expect(nextAutomaticStep(paused)).toBeNull();
    const blocked = applyCommand(paused, { type: "RESOLVE_NIGHT" }, at(1_020_000));
    expect(blocked.ok ? null : blocked.error.code).toBe("GAME_PAUSED");
    const twice = applyCommand(paused, { type: "PAUSE" }, at(1_020_000));
    expect(twice.ok).toBe(false);
    const resumed = run(paused, [{ type: "RESUME" }], at(1_040_000));
    expect(resumed.phase.deadlineAt).toBe(1_090_000);
    expect(applyCommand(resumed, { type: "RESUME" }, at(1_040_000)).ok).toBe(false);
  });

  it("allows cancelling while paused", () => {
    const night = startFirstNight(gameWithRoles(ROLES, onlineSettings()));
    const cancelled = run(night, [{ type: "PAUSE" }, { type: "CANCEL" }]);
    expect(cancelled.phase.phase).toBe("CANCELLED");
    expect(publicView(cancelled).revealedRoles).not.toBeNull();
  });

  it("cannot pause in the lobby-like terminal states", () => {
    const night = startFirstNight(gameWithRoles(ROLES, onlineSettings()));
    const cancelled = run(night, [{ type: "CANCEL" }]);
    expect(applyCommand(cancelled, { type: "PAUSE" }, makeContext()).ok).toBe(false);
  });
});

describe("ending the discussion early (D-033 / P-45)", () => {
  function day(roles = ROLES): GameState {
    const state = finishNight(startFirstNight(gameWithRoles(roles, onlineSettings())));
    return run(state, [{ type: "ADVANCE" }]);
  }

  it("moves to voting when a majority of the living agrees", () => {
    let state = day();
    expect(state.phase.phase).toBe("DAY");
    expect(publicView(state).dayEnd).toEqual({ agreed: 0, required: 3 });
    state = run(state, [
      { type: "REQUEST_END_DAY", playerId: "p3", agree: true },
      { type: "REQUEST_END_DAY", playerId: "p1", agree: true },
    ]);
    expect(state.phase.phase).toBe("DAY");
    expect(publicView(state).dayEnd).toEqual({ agreed: 2, required: 3 });
    expect(viewOf(state, "p1").ownDayEndRequest).toBe(true);
    expect(viewOf(state, "p0").ownDayEndRequest).toBe(false);
    // 押した順番は残さない（席順）。
    expect(state.dayEndRequests).toEqual(["p1", "p3"]);
    state = run(state, [{ type: "REQUEST_END_DAY", playerId: "p0", agree: true }]);
    expect(state.phase.phase).toBe("VOTING");
    expect(state.phase.transitionReason).toBe("DISCUSSION_AGREED");
    expect(state.dayEndRequests).toEqual([]);
    expect(publicView(state).dayEnd).toBeNull();
  });

  it("lets a player withdraw, and pressing twice counts once", () => {
    const state = run(day(), [
      { type: "REQUEST_END_DAY", playerId: "p1", agree: true },
      { type: "REQUEST_END_DAY", playerId: "p1", agree: true },
      { type: "REQUEST_END_DAY", playerId: "p2", agree: true },
      { type: "REQUEST_END_DAY", playerId: "p1", agree: false },
    ]);
    expect(state.phase.phase).toBe("DAY");
    expect(publicView(state).dayEnd).toEqual({ agreed: 1, required: 3 });
  });

  it("does not let the dead agree and counts only the living", () => {
    // 2 日目の昼: 1 日目に p2 を処刑し、2 日目の夜に人狼が p3 を襲う。
    let state = run(day(), [{ type: "ADVANCE" }]);
    expect(state.phase.phase).toBe("VOTING");
    state = run(state, [
      ...["p0", "p1", "p3", "p4"].map((v) => ({
        type: "CAST_VOTE" as const,
        voterId: v,
        targetId: "p2",
      })),
      { type: "RESOLVE_VOTE" },
      { type: "ADVANCE" },
    ]);
    expect(state.phase.phase).toBe("NIGHT");
    state = run(state, [
      { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p3"] },
    ]);
    state = run(finishNight(state), [{ type: "ADVANCE" }]);
    expect(state.phase.phase).toBe("DAY");
    expect(state.players.filter((p) => p.alive).map((p) => p.id)).toEqual(["p0", "p1", "p4"]);
    expect(publicView(state).dayEnd).toEqual({ agreed: 0, required: 2 });
    const dead = applyCommand(
      state,
      { type: "REQUEST_END_DAY", playerId: "p2", agree: true },
      makeContext(),
    );
    expect(dead.ok ? null : dead.error.code).toBe("FORBIDDEN");
  });

  it("is rejected outside the day", () => {
    const night = startFirstNight(gameWithRoles(ROLES, onlineSettings()));
    const result = applyCommand(
      night,
      { type: "REQUEST_END_DAY", playerId: "p1", agree: true },
      makeContext(),
    );
    expect(result.ok ? null : result.error.code).toBe("INVALID_PHASE_TRANSITION");
  });
});

describe("views for online play", () => {
  it("gives the dead a spectator view without the living's secrets (UNAS 6.2)", () => {
    // 人狼 2 人。p1（人狼）を処刑し、次の夜に p0（人狼）が襲撃先を選ぶ。
    const roles = ["werewolf", "werewolf", "seer", "villager", "villager", "villager", "villager"];
    let state = finishNight(startFirstNight(gameWithRoles(roles, onlineSettings())));
    state = run(state, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    state = run(state, [
      ...["p0", "p2", "p3", "p4", "p5", "p6"].map((v) => ({
        type: "CAST_VOTE" as const,
        voterId: v,
        targetId: "p1",
      })),
      { type: "RESOLVE_VOTE" },
      { type: "ADVANCE" },
    ]);
    expect(state.phase.phase).toBe("NIGHT");
    state = run(state, [
      { type: "SUBMIT_ABILITY", playerId: "p0", abilityId: "werewolf.attack", targetIds: ["p3"] },
    ]);

    const dead = participantView(state, "p1");
    expect(dead?.kind).toBe("SPECTATOR");
    const spectator = spectatorView(state, "p1")!;
    expect(spectator.night?.task.kind).toBe("SPECTATOR");
    const json = JSON.stringify(spectator);
    expect(json).not.toContain("teammateChoices");
    expect(json).not.toContain("selectableTargetIds");
    expect(json).not.toContain('"p3"]'); // 襲撃先の配列が入っていない
    expect(Object.keys(spectator)).not.toContain("ownVote");
    expect(Object.keys(spectator)).not.toContain("voteOptions");
    // 生前から知っていた仲間は見える。
    expect(spectator.allies.map((a) => a.playerId)).toEqual(["p0"]);

    // 観戦用ダミーを終えても、本人の画面だけが変わる。
    const before = participantView(state, "p2");
    const task = spectator.night!.task;
    if (task.kind === "ABILITY") throw new Error("unexpected");
    const after = run(state, [
      { type: "COMPLETE_DUMMY", playerId: "p1", answer: solveDummyChallenge(task.challenge) },
    ]);
    expect(participantView(after, "p2")).toEqual(before);
    expect(spectatorView(after, "p1")?.night?.completed).toBe(true);
    expect(spectatorView(state, "p0")).toBeNull();
    expect(participantView(state, "p0")?.kind).toBe("PLAYER");
    expect(participantView(state, "nobody")).toBeNull();
  });

  it("gives the GM only public information until the end", () => {
    const night = startFirstNight(gameWithRoles(ROLES, onlineSettings()));
    const view = gmView(night);
    expect(view.revealedRoles).toBeNull();
    const json = JSON.stringify(view);
    expect(json).not.toContain("werewolf.attack");
    expect(json).not.toContain('"roleId"');
    const cancelled = run(night, [{ type: "CANCEL" }]);
    expect(gmView(cancelled).revealedRoles).toEqual({
      p0: "werewolf",
      p1: "seer",
      p2: "villager",
      p3: "villager",
      p4: "villager",
    });
  });

  it("shows how many have confirmed their roles, but not who", () => {
    const state = run(gameWithRoles(ROLES, onlineSettings()), [
      { type: "CONFIRM_ROLE", playerId: "p2" },
    ]);
    expect(publicView(state).rolesConfirmed).toEqual({ confirmed: 1, total: 5 });
    expect(JSON.stringify(gmView(state))).not.toContain("roleConfirmed");
  });
});

describe("nextAutomaticStep (P-37)", () => {
  it("follows the deadlines of each phase", () => {
    let state = gameWithRoles(ROLES, onlineSettings(), at(1_000_000));
    expect(nextAutomaticStep(state)).toBeNull();
    state = run(
      state,
      ROLES.map((_, i) => ({ type: "CONFIRM_ROLE" as const, playerId: `p${i}` })),
      at(1_000_000),
    );
    expect(nextAutomaticStep(state)).toEqual({
      command: { type: "ADVANCE" },
      dueAt: 1_003_000,
    });
    state = run(state, [{ type: "ADVANCE" }], at(1_003_000));
    expect(nextAutomaticStep(state)).toEqual({
      command: { type: "RESOLVE_NIGHT" },
      dueAt: 1_063_000,
    });
    state = run(state, [{ type: "RESOLVE_NIGHT" }], at(1_063_000));
    expect(nextAutomaticStep(state)).toEqual({ command: { type: "ADVANCE" }, dueAt: 1_073_000 });
    state = run(state, [{ type: "ADVANCE" }], at(1_073_000));
    expect(state.phase.phase).toBe("DAY");
    expect(nextAutomaticStep(state)?.dueAt).toBe(1_373_000);
    state = run(state, [{ type: "ADVANCE" }], at(1_373_000));
    expect(nextAutomaticStep(state)).toEqual({
      command: { type: "RESOLVE_VOTE" },
      dueAt: 1_403_000,
    });
    state = run(state, [{ type: "RESOLVE_VOTE" }], at(1_403_000));
    expect(nextAutomaticStep(state)).toEqual({ command: { type: "ADVANCE" }, dueAt: 1_413_000 });
  });

  it("returns nothing after the game is over", () => {
    const cancelled = run(startFirstNight(gameWithRoles(ROLES, onlineSettings())), [
      { type: "CANCEL" },
    ]);
    expect(nextAutomaticStep(cancelled)).toBeNull();
  });

  it("finishes random games driven only by the automatic steps", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const playerCount = 4 + (seed % 9);
      const random = seededRandom(seed);
      let now = 1_000_000;
      let n = 0;
      const ctx = () => ({ now, random, newId: () => `s${seed}-${++n}` });
      const created = createGame(
        {
          players: Array.from({ length: playerCount }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
          counts: recommendedComposition(playerCount)!,
          settings: onlineSettings(),
        },
        ctx(),
      );
      if (!created.ok) throw new Error(created.error.message);
      let state = created.value;
      const apply = (command: GameCommand) => {
        const result = applyCommand(state, command, ctx());
        if (!result.ok) throw new Error(`seed ${seed}: ${command.type}: ${result.error.message}`);
        state = result.value;
      };

      // apply の中で state が変わるので、型の絞り込みに頼らず毎回読む。
      const isOver = () => state.phase.phase === "FINISHED";
      let steps = 0;
      while (!isOver()) {
        if (++steps > 300) throw new Error(`seed ${seed}: did not finish`);
        // プレイヤーの操作（ランダム）。
        if (state.phase.phase === "ROLE_ASSIGNMENT") {
          for (const p of state.players) apply({ type: "CONFIRM_ROLE", playerId: p.id });
        } else if (state.phase.phase === "NIGHT") {
          for (const p of state.players) {
            const v = participantView(state, p.id)!;
            const task = v.view.night?.task;
            if (task === undefined) continue;
            if (task.kind !== "ABILITY") {
              if (random() < 0.8) {
                apply({
                  type: "COMPLETE_DUMMY",
                  playerId: p.id,
                  answer: solveDummyChallenge(task.challenge),
                });
              }
            } else if (v.kind === "PLAYER") {
              for (const a of v.view.night?.abilities ?? []) {
                if (a.selectableTargetIds.length === 0 || random() < 0.2) continue;
                apply({
                  type: "SUBMIT_ABILITY",
                  playerId: p.id,
                  abilityId: a.abilityId,
                  targetIds: [pickOne(random, a.selectableTargetIds)],
                });
              }
            }
          }
        } else if (state.phase.phase === "DAY" && random() < 0.5) {
          for (const p of state.players.filter((q) => q.alive)) {
            if (state.phase.phase !== "DAY") break;
            apply({ type: "REQUEST_END_DAY", playerId: p.id, agree: true });
          }
        } else if (state.phase.phase === "VOTING") {
          for (const p of state.players.filter((q) => q.alive)) {
            const options = participantView(state, p.id);
            const voteOptions = options?.kind === "PLAYER" ? options.view.voteOptions : [];
            apply({
              type: "CAST_VOTE",
              voterId: p.id,
              targetId:
                voteOptions.length === 0 || random() < 0.1 ? null : pickOne(random, voteOptions),
            });
          }
        }
        if (isOver()) break;
        // 自動進行: 次の締切まで時計を進めて、決められた操作を行う。
        const step = nextAutomaticStep(state);
        if (step === null) {
          if (state.phase.phase === "VOTING" || state.phase.phase === "DAY") continue;
          throw new Error(`seed ${seed}: no automatic step in ${state.phase.phase}`);
        }
        now = Math.max(now, step.dueAt);
        apply(step.command);
      }
      expect(state.result).not.toBeNull();
    }
  });
});
