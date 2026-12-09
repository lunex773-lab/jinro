import { describe, expect, it } from "vitest";
import type { GameCommand, GameSettings, GameState, RandomSource } from "@werewolf-gm/game-engine";
import {
  PRESET_RULESET,
  applyCommand,
  createGame,
  evaluateVictory,
  generateDummyChallenge,
  isDummyAnswerCorrect,
  pickOne,
  playerView,
  publicView,
  recommendedComposition,
  seededRandom,
  solveDummyChallenge,
} from "@werewolf-gm/game-engine";
import { settingsWith } from "./support/engine-helpers";

describe("dummy challenges (UNAS 3.2)", () => {
  it("accepts the right answer and rejects a wrong one", () => {
    const random = seededRandom(5);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const challenge = generateDummyChallenge(random);
      seen.add(challenge.type);
      expect(isDummyAnswerCorrect(challenge, solveDummyChallenge(challenge))).toBe(true);
      if (challenge.type !== "CONFIRM") {
        expect(isDummyAnswerCorrect(challenge, { type: "CONFIRM" })).toBe(false);
      }
      if (challenge.type === "PICK_MATCHING") {
        const answer = solveDummyChallenge(challenge);
        const wrong = challenge.options.find(
          (n) => answer.type === "PICK_MATCHING" && n !== answer.value,
        ) as number;
        expect(isDummyAnswerCorrect(challenge, { type: "PICK_MATCHING", value: wrong })).toBe(
          false,
        );
        if (challenge.rule === "EVEN") {
          expect(challenge.options.filter((n) => n % 2 === 0)).toHaveLength(1);
        }
        if (challenge.rule === "ODD") {
          expect(challenge.options.filter((n) => n % 2 !== 0)).toHaveLength(1);
        }
        expect(new Set(challenge.options).size).toBe(challenge.options.length);
      }
    }
    expect(seen).toEqual(new Set(["SELECT_SHAPE", "PATTERN", "PICK_MATCHING", "CONFIRM"]));
  });
});

/**
 * ランダムな自動対戦。毎回の操作の結果と、終了までに守られるべき性質を確かめる。
 * - すべての操作が受け付けられる（無効な操作を作らない）
 * - 恋人は 2 人とも生きているか、2 人とも死んでいる
 * - 初日の夜は誰も死なない
 * - 終了前は、誰の画面にも他人の役職が出ない（仲間として知ってよい人を除く）
 * - 必ず終了し、結果は勝敗判定と一致する
 */
function autoPlay(seed: number, playerCount: number, settings: GameSettings): GameState {
  const random = seededRandom(seed);
  let n = 0;
  const ctx = { now: 1_000_000, random, newId: () => `g${seed}-${++n}` };
  const created = createGame(
    {
      players: Array.from({ length: playerCount }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
      counts: recommendedComposition(playerCount)!,
      settings,
    },
    ctx,
  );
  if (!created.ok) throw new Error(created.error.message);
  let state = created.value;

  const apply = (command: GameCommand) => {
    const result = applyCommand(state, command, ctx);
    if (!result.ok) {
      throw new Error(
        `seed ${seed}: ${command.type} in ${state.phase.phase} failed: ${result.error.message}`,
      );
    }
    state = result.value;
  };

  for (let step = 0; step < 500; step++) {
    checkInvariants(state, seed);
    switch (state.phase.phase) {
      case "ROLE_ASSIGNMENT":
        for (const p of state.players) apply({ type: "CONFIRM_ROLE", playerId: p.id });
        apply({ type: "ADVANCE" });
        break;
      case "NIGHT":
        playNight(state, random, apply);
        apply({ type: "RESOLVE_NIGHT" });
        if (state.nightNumber === 1) expect(state.dawn?.deaths).toEqual([]);
        break;
      case "DAY":
        if (random() < 0.2) apply({ type: "EXTEND_DAY", seconds: 60 });
        apply({ type: "ADVANCE" });
        break;
      case "VOTING":
        if (state.settings.voting.method === "POINT_AND_INPUT") {
          const alive = state.players.filter((p) => p.alive).map((p) => p.id);
          apply({
            type: "RECORD_EXECUTION",
            targetId: random() < 0.1 ? null : pickOne(random, alive),
          });
        } else {
          for (const voter of state.players.filter((p) => p.alive)) {
            const options = playerView(state, voter.id)!.voteOptions;
            const targetId =
              random() < 0.15 || options.length === 0 ? null : pickOne(random, options);
            apply({ type: "CAST_VOTE", voterId: voter.id, targetId });
          }
          apply({ type: "RESOLVE_VOTE" });
        }
        break;
      case "NIGHT_RESOLUTION":
      case "VOTE_RESOLUTION":
        apply({ type: "ADVANCE" });
        break;
      case "FINISHED":
        expect(state.result).toEqual(evaluateVictory(state.ruleset, state.players));
        expect(publicView(state).revealedRoles).not.toBeNull();
        return state;
      default:
        throw new Error(`unexpected phase ${state.phase.phase}`);
    }
  }
  throw new Error(`seed ${seed}: the game did not finish`);
}

function playNight(state: GameState, random: RandomSource, apply: (c: GameCommand) => void) {
  for (const player of state.players) {
    const view = playerView(state, player.id)!;
    const night = view.night!;
    if (night.task.kind !== "ABILITY") {
      apply({
        type: "COMPLETE_DUMMY",
        playerId: player.id,
        answer: solveDummyChallenge(night.task.challenge),
      });
      continue;
    }
    for (const ability of night.abilities) {
      if (ability.selectableTargetIds.length === 0 || random() < 0.2) continue;
      apply({
        type: "SUBMIT_ABILITY",
        playerId: player.id,
        abilityId: ability.abilityId,
        targetIds: [pickOne(random, ability.selectableTargetIds)],
      });
    }
  }
}

function checkInvariants(state: GameState, seed: number) {
  for (const p of state.players) {
    if (p.linkedTo !== null) {
      const partner = state.players.find((q) => q.id === p.linkedTo)!;
      expect(partner.alive, `seed ${seed}: lovers must live and die together`).toBe(p.alive);
    }
  }
  if (state.phase.phase === "FINISHED") return;
  for (const p of state.players) {
    const view = playerView(state, p.id)!;
    expect(view.revealedRoles).toBeNull();
    const knownIds = new Set([p.id, ...view.allies.map((a) => a.playerId)]);
    const json = JSON.stringify(view);
    for (const other of state.players) {
      if (knownIds.has(other.id)) continue;
      // 他人の ID と役職 ID が組で出ていないこと（役職は self と allies にしか入らない）。
      expect(json).not.toContain(`"playerId":"${other.id}","relation"`);
    }
    expect(Object.keys(view.self)).toContain("roleId");
    for (const pub of view.players) {
      expect(Object.keys(pub).sort()).toEqual(["alive", "id", "name", "seat"]);
    }
    const isWolf = state.players.find((q) => q.id === p.id)!.roleId === "werewolf";
    for (const ability of view.night?.abilities ?? []) {
      if (!isWolf) expect(ability.teammateChoices).toEqual([]);
    }
    expect(view.privateResults.every((r) => r.playerId === p.id)).toBe(true);
  }
}

describe("random auto-play", () => {
  const variants: [string, GameSettings][] = [
    ["online-style (AT_DAWN, PASS_DEVICE)", settingsWith()],
    [
      "pass-and-play (ON_SUBMIT, PASS_DEVICE)",
      settingsWith({
        resultTiming: "ON_SUBMIT",
        timers: { dayDiscussionSeconds: 300, nightSeconds: null, votingSeconds: null },
      }),
    ],
    [
      "pass-and-play (ON_SUBMIT, POINT_AND_INPUT)",
      settingsWith({
        resultTiming: "ON_SUBMIT",
        voting: { method: "POINT_AND_INPUT", allowSelfVote: false, runoff: true },
      }),
    ],
    [
      "knight self-guard, no consecutive guard, no runoff",
      settingsWith({
        knight: { allowSelfGuard: true, allowConsecutiveGuard: false },
        voting: { method: "PASS_DEVICE", allowSelfVote: false, runoff: false },
      }),
    ],
  ];

  for (const [name, settings] of variants) {
    it(`finishes every game: ${name}`, () => {
      const winners = new Map<string, number>();
      for (let seed = 1; seed <= 60; seed++) {
        const playerCount = 3 + (seed % 14); // 3〜16 人
        const finished = autoPlay(seed, playerCount, settings);
        const key = finished.result?.winnerFactionId ?? "draw";
        winners.set(key, (winners.get(key) ?? 0) + 1);
      }
      // 偏りすぎていないこと（村人・人狼のどちらも勝つことがある）。
      expect(winners.get("village") ?? 0).toBeGreaterThan(0);
      expect(winners.get("werewolf") ?? 0).toBeGreaterThan(0);
    });
  }

  it("is reproducible with the same seed", () => {
    expect(autoPlay(77, 12, settingsWith())).toEqual(autoPlay(77, 12, settingsWith()));
  });

  it("uses the preset ruleset by default", () => {
    expect(autoPlay(3, 8, settingsWith()).ruleset.id).toBe(PRESET_RULESET.id);
  });
});
