import { describe, expect, it } from "vitest";
import type { EngineContext, RoleCounts } from "@werewolf-gm/game-engine";
import { pickOne, playerView, seededRandom, solveDummyChallenge } from "@werewolf-gm/game-engine";
import type {
  NewGameInput,
  OfflineAction,
  OfflineSession,
} from "../../apps/web/src/features/offline/controller";
import {
  DEFAULT_NEW_GAME_OPTIONS,
  currentPlayerId,
  isOfflineSession,
  reduce,
  resumeStep,
  startSession,
  turnOrder,
} from "../../apps/web/src/features/offline/controller";

/** 時刻を進められる実行環境。 */
function clock(seed = 1) {
  let now = 1_000_000;
  let n = 0;
  const random = seededRandom(seed);
  return {
    ctx: (): EngineContext => ({ now, random, newId: () => `id-${++n}` }),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function input(overrides: Partial<NewGameInput> = {}): NewGameInput {
  return {
    names: ["あ", "い", "う", "え", "お"],
    counts: { werewolf: 1, seer: 1, knight: 1, villager: 2 },
    ...DEFAULT_NEW_GAME_OPTIONS,
    ...overrides,
  };
}

function must(result: ReturnType<typeof reduce>): OfflineSession {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

/** 全員の役職確認を終えて夜の始まりまで進める。 */
function confirmAllRoles(session: OfflineSession, c: ReturnType<typeof clock>): OfflineSession {
  let s = session;
  for (let i = 0; i < s.game.players.length; i++) {
    s = must(reduce(s, { type: "REVEAL_ROLE" }, c.ctx()));
    c.advance(s.config.revealSeconds * 1000);
    s = must(reduce(s, { type: "FINISH_ROLE" }, c.ctx()));
  }
  return s;
}

describe("offline pass-and-play controller", () => {
  it("starts with the first player's hand-off", () => {
    const c = clock();
    const session = must(startSession(input(), c.ctx()));
    expect(session.step).toEqual({ kind: "ROLE_HANDOFF", index: 0 });
    expect(session.game.settings.resultTiming).toBe("ON_SUBMIT");
    expect(session.game.players.map((p) => p.name)).toEqual(["あ", "い", "う", "え", "お"]);
  });

  it("rejects settings outside the allowed range", () => {
    const c = clock();
    const result = startSession(
      input({ config: { revealSeconds: 1, nightTurnSeconds: 15 } }),
      c.ctx(),
    );
    expect(result.ok).toBe(false);
  });

  it("shows each role for the same time (P-28)", () => {
    const c = clock();
    let s = must(startSession(input(), c.ctx()));
    s = must(reduce(s, { type: "REVEAL_ROLE" }, c.ctx()));
    expect(s.step.kind).toBe("ROLE_REVEAL");
    c.advance(s.config.revealSeconds * 1000 - 1);
    expect(reduce(s, { type: "FINISH_ROLE" }, c.ctx()).ok).toBe(false);
    c.advance(1);
    s = must(reduce(s, { type: "FINISH_ROLE" }, c.ctx()));
    expect(s.step).toEqual({ kind: "ROLE_HANDOFF", index: 1 });
    expect(s.game.players[0]?.roleConfirmed).toBe(true);
  });

  it("enters the night after everyone has seen their role", () => {
    const c = clock();
    const s = confirmAllRoles(must(startSession(input(), c.ctx())), c);
    expect(s.step).toEqual({ kind: "NIGHT_INTRO" });
    expect(s.game.phase.phase).toBe("NIGHT");
  });

  it("enforces the equal night turn time (D-025)", () => {
    const c = clock();
    let s = confirmAllRoles(must(startSession(input(), c.ctx())), c);
    s = must(reduce(s, { type: "START_NIGHT_TURNS" }, c.ctx()));
    s = must(reduce(s, { type: "BEGIN_TURN" }, c.ctx()));
    expect(s.step.kind).toBe("NIGHT_TURN");
    expect(reduce(s, { type: "END_TURN" }, c.ctx()).ok).toBe(false);

    const me = currentPlayerId(s)!;
    const other = s.game.players.find((p) => p.id !== me)!.id;
    const task = s.game.night!.tasks[me]!;
    expect(task.kind).toBe("DUMMY"); // 初日は全員ダミー
    if (task.kind === "ABILITY") return;
    const answer = solveDummyChallenge(task.challenge);
    // 手番の本人以外の操作は受け付けない。
    expect(
      reduce(
        s,
        { type: "TURN_COMMAND", command: { type: "COMPLETE_DUMMY", playerId: other, answer } },
        c.ctx(),
      ).ok,
    ).toBe(false);
    // 手番以外のコマンド（投票など）は受け付けない。
    expect(
      reduce(s, { type: "TURN_COMMAND", command: { type: "RESOLVE_NIGHT" } }, c.ctx()).ok,
    ).toBe(false);

    c.advance(s.config.nightTurnSeconds * 1000);
    // 時間が過ぎた後の操作は受け付けない（P-31）。
    expect(
      reduce(
        s,
        { type: "TURN_COMMAND", command: { type: "COMPLETE_DUMMY", playerId: me, answer } },
        c.ctx(),
      ).ok,
    ).toBe(false);
    s = must(reduce(s, { type: "END_TURN" }, c.ctx()));
    expect(s.step).toEqual({ kind: "NIGHT_HANDOFF", index: 1 });
  });

  it("resumes secret screens from the hand-off (phase2-plan 2.4)", () => {
    expect(resumeStep({ kind: "ROLE_REVEAL", index: 2, endsAt: 1 })).toEqual({
      kind: "ROLE_HANDOFF",
      index: 2,
    });
    expect(resumeStep({ kind: "NIGHT_TURN", index: 1, endsAt: 1 })).toEqual({
      kind: "NIGHT_HANDOFF",
      index: 1,
    });
    expect(resumeStep({ kind: "VOTE_TURN", index: 3 })).toEqual({ kind: "VOTE_HANDOFF", index: 3 });
    expect(resumeStep({ kind: "DAY" })).toEqual({ kind: "DAY" });
  });

  it("recognises only a well-formed saved session", () => {
    const c = clock();
    const session = must(startSession(input(), c.ctx()));
    expect(isOfflineSession(JSON.parse(JSON.stringify(session)))).toBe(true);
    expect(isOfflineSession({ version: 2 })).toBe(false);
    expect(isOfflineSession(null)).toBe(false);
    expect(isOfflineSession("x")).toBe(false);
  });

  it("collects votes one by one and shows the result (PASS_DEVICE)", () => {
    const c = clock();
    let s = playUntil(must(startSession(input(), c.ctx())), c, "VOTE_INTRO", 3);
    s = must(reduce(s, { type: "START_VOTE_TURNS" }, c.ctx()));
    const voters = turnOrder(s.game);
    for (let i = 0; i < voters.length; i++) {
      expect(s.step).toEqual({ kind: "VOTE_HANDOFF", index: i });
      s = must(reduce(s, { type: "BEGIN_VOTE" }, c.ctx()));
      s = must(reduce(s, { type: "CAST_VOTE", targetId: null }, c.ctx()));
    }
    expect(s.step).toEqual({ kind: "VOTE_RESULT" });
    expect(s.game.voteHistory.at(-1)?.result).toEqual({ type: "NO_EXECUTION" });
  });

  it("records the executed player (POINT_AND_INPUT)", () => {
    const c = clock();
    let s = playUntil(
      must(startSession(input({ votingMethod: "POINT_AND_INPUT" }), c.ctx())),
      c,
      "VOTE_POINT",
      3,
    );
    const target = turnOrder(s.game)[1]!;
    s = must(reduce(s, { type: "RECORD_EXECUTION", targetId: target }, c.ctx()));
    expect(s.step).toEqual({ kind: "VOTE_RESULT" });
    expect(s.game.players.find((p) => p.id === target)?.alive).toBe(false);
  });

  it("cancels from any step", () => {
    const c = clock();
    const s = must(reduce(must(startSession(input(), c.ctx())), { type: "CANCEL" }, c.ctx()));
    expect(s.step).toEqual({ kind: "ENDED" });
    expect(s.game.phase.phase).toBe("CANCELLED");
  });

  for (const votingMethod of ["PASS_DEVICE", "POINT_AND_INPUT"] as const) {
    it(`plays whole games to the end (${votingMethod}) and skips dead players at night (P-30)`, () => {
      for (let seed = 1; seed <= 20; seed++) {
        const c = clock(seed);
        const names = Array.from({ length: 4 + (seed % 9) }, (_, i) => `P${i}`);
        const counts: RoleCounts =
          names.length >= 12
            ? {
                werewolf: 3,
                seer: 1,
                knight: 1,
                medium: 1,
                madman: 1,
                witch: 1,
                lover: 2,
                villager: names.length - 10,
              }
            : { werewolf: 1, seer: 1, knight: 1, witch: 1, villager: names.length - 4 };
        const s = playUntil(
          must(startSession(input({ names, counts, votingMethod }), c.ctx())),
          c,
          "ENDED",
          seed,
        );
        expect(s.game.phase.phase).toBe("FINISHED");
      }
    });
  }
});

/** ランダムに遊んで、指定の段階まで進める。 */
function playUntil(
  start: OfflineSession,
  c: ReturnType<typeof clock>,
  until: OfflineSession["step"]["kind"],
  seed: number,
): OfflineSession {
  const random = seededRandom(seed * 31);
  let s = start;
  const act = (action: OfflineAction) => {
    s = must(reduce(s, action, c.ctx()));
  };
  for (let i = 0; i < 5000; i++) {
    if (s.step.kind === until) return s;
    switch (s.step.kind) {
      case "ROLE_HANDOFF":
        act({ type: "REVEAL_ROLE" });
        break;
      case "ROLE_REVEAL":
        c.advance(s.config.revealSeconds * 1000);
        act({ type: "FINISH_ROLE" });
        break;
      case "NIGHT_INTRO":
        act({ type: "START_NIGHT_TURNS" });
        break;
      case "NIGHT_HANDOFF": {
        const id = currentPlayerId(s)!;
        expect(s.game.players.find((p) => p.id === id)?.alive).toBe(true);
        act({ type: "BEGIN_TURN" });
        break;
      }
      case "NIGHT_TURN": {
        const playerId = currentPlayerId(s)!;
        const night = playerView(s.game, playerId)!.night!;
        if (night.task.kind === "ABILITY") {
          for (const ability of night.abilities) {
            if (ability.selectableTargetIds.length === 0 || random() < 0.3) continue;
            act({
              type: "TURN_COMMAND",
              command: {
                type: "SUBMIT_ABILITY",
                playerId,
                abilityId: ability.abilityId,
                targetIds: [pickOne(random, ability.selectableTargetIds)],
              },
            });
          }
        } else {
          act({
            type: "TURN_COMMAND",
            command: {
              type: "COMPLETE_DUMMY",
              playerId,
              answer: solveDummyChallenge(night.task.challenge),
            },
          });
        }
        c.advance(s.config.nightTurnSeconds * 1000);
        act({ type: "END_TURN" });
        break;
      }
      case "NIGHT_DONE":
        act({ type: "DAWN" });
        break;
      case "DAWN":
      case "VOTE_RESULT":
        act({ type: "ADVANCE" });
        break;
      case "DAY":
        act({ type: "ADVANCE" });
        break;
      case "VOTE_INTRO":
        act({ type: "START_VOTE_TURNS" });
        break;
      case "VOTE_HANDOFF":
        act({ type: "BEGIN_VOTE" });
        break;
      case "VOTE_TURN": {
        const options = playerView(s.game, currentPlayerId(s)!)!.voteOptions;
        act({
          type: "CAST_VOTE",
          targetId: options.length === 0 || random() < 0.1 ? null : pickOne(random, options),
        });
        break;
      }
      case "VOTE_POINT": {
        const alive = turnOrder(s.game);
        act({ type: "RECORD_EXECUTION", targetId: pickOne(random, alive) });
        break;
      }
      case "ENDED":
        throw new Error(`ended before reaching ${until}`);
    }
  }
  throw new Error(`did not reach ${until}`);
}
