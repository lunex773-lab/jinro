import type { DomainError, Result } from "@werewolf-gm/shared";
import { err, ok } from "@werewolf-gm/shared";
import type {
  EngineContext,
  GameCommand,
  GameSettings,
  GameState,
  RoleCounts,
} from "@werewolf-gm/game-engine";
import { DEFAULT_KNIGHT_SETTINGS, applyCommand, createGame } from "@werewolf-gm/game-engine";

/**
 * オフライン「1 台回し」の進行（D-025 / P-28〜P-33）。
 *
 * ゲームのルールはエンジンが決め、ここでは「誰の手番か」「秘密の画面を出してよいか」だけを管理する。
 * 秘密を出す画面（役職の表示・夜の手番）の前には必ず手渡し画面を挟み、持ち時間は全員同じにする。
 * React から切り離した純粋な関数にして、持ち時間の強制をユニットテストで確かめられるようにしている。
 */

export interface PassAndPlayConfig {
  /** 役職を表示する時間（秒。P-28）。 */
  revealSeconds: number;
  /** 夜の 1 人あたりの持ち時間（秒。P-29）。 */
  nightTurnSeconds: number;
}

export const PASS_AND_PLAY_LIMITS = {
  revealSeconds: { min: 5, max: 30, default: 10 },
  nightTurnSeconds: { min: 10, max: 60, default: 15 },
  dayDiscussionSeconds: { min: 30, max: 1800, default: 300 },
} as const;

/** 画面の段階。index は手番の一覧（役職確認は全員、夜と投票は生存者。どちらも席順）の位置。 */
export type Step =
  | { kind: "ROLE_HANDOFF"; index: number }
  | { kind: "ROLE_REVEAL"; index: number; endsAt: number }
  | { kind: "NIGHT_INTRO" }
  | { kind: "NIGHT_HANDOFF"; index: number }
  | { kind: "NIGHT_TURN"; index: number; endsAt: number }
  | { kind: "NIGHT_DONE" }
  | { kind: "DAWN" }
  | { kind: "DAY" }
  | { kind: "VOTE_INTRO" }
  | { kind: "VOTE_HANDOFF"; index: number }
  | { kind: "VOTE_TURN"; index: number }
  | { kind: "VOTE_POINT" }
  | { kind: "VOTE_RESULT" }
  | { kind: "ENDED" };

export interface OfflineSession {
  version: 1;
  game: GameState;
  config: PassAndPlayConfig;
  step: Step;
}

export type OfflineAction =
  | { type: "REVEAL_ROLE" }
  | { type: "FINISH_ROLE" }
  | { type: "START_NIGHT_TURNS" }
  | { type: "BEGIN_TURN" }
  /** 手番中の操作（能力・ダミー）。手番の本人のものだけ、持ち時間内だけ受け付ける。 */
  | { type: "TURN_COMMAND"; command: GameCommand }
  | { type: "END_TURN" }
  | { type: "DAWN" }
  | { type: "ADVANCE" }
  | { type: "EXTEND_DAY"; seconds: number }
  | { type: "START_VOTE_TURNS" }
  | { type: "BEGIN_VOTE" }
  | { type: "CAST_VOTE"; targetId: string | null }
  | { type: "RECORD_EXECUTION"; targetId: string | null }
  | { type: "CANCEL" };

export interface NewGameInput {
  names: string[];
  counts: RoleCounts;
  config: PassAndPlayConfig;
  dayDiscussionSeconds: number;
  votingMethod: GameSettings["voting"]["method"];
  knight: GameSettings["knight"];
}

type SessionResult = Result<OfflineSession, DomainError>;

function fail(code: DomainError["code"], message: string): SessionResult {
  return err({ code, message });
}

/** 1 台回し用のゲーム設定（結果は選んだ直後に出す。フェーズの期限は昼だけ）。 */
export function passAndPlaySettings(input: NewGameInput): GameSettings {
  return {
    knight: input.knight,
    voting: { method: input.votingMethod, allowSelfVote: false, runoff: true },
    resultTiming: "ON_SUBMIT",
    timers: {
      dayDiscussionSeconds: input.dayDiscussionSeconds,
      nightSeconds: null,
      votingSeconds: null,
    },
  };
}

export const DEFAULT_NEW_GAME_OPTIONS = {
  config: {
    revealSeconds: PASS_AND_PLAY_LIMITS.revealSeconds.default,
    nightTurnSeconds: PASS_AND_PLAY_LIMITS.nightTurnSeconds.default,
  },
  dayDiscussionSeconds: PASS_AND_PLAY_LIMITS.dayDiscussionSeconds.default,
  votingMethod: "PASS_DEVICE" as const,
  knight: DEFAULT_KNIGHT_SETTINGS,
};

function validateConfig(config: PassAndPlayConfig): string | null {
  const within = (v: number, l: { min: number; max: number }) =>
    Number.isInteger(v) && v >= l.min && v <= l.max;
  if (!within(config.revealSeconds, PASS_AND_PLAY_LIMITS.revealSeconds)) {
    return "revealSeconds is out of range";
  }
  if (!within(config.nightTurnSeconds, PASS_AND_PLAY_LIMITS.nightTurnSeconds)) {
    return "nightTurnSeconds is out of range";
  }
  return null;
}

export function startSession(input: NewGameInput, ctx: EngineContext): SessionResult {
  const configError = validateConfig(input.config);
  if (configError !== null) return fail("VALIDATION_FAILED", configError);
  const created = createGame(
    {
      players: input.names.map((name) => ({ id: ctx.newId(), name })),
      counts: input.counts,
      settings: passAndPlaySettings(input),
    },
    ctx,
  );
  if (!created.ok) return created;
  return ok({
    version: 1,
    game: created.value,
    config: input.config,
    step: { kind: "ROLE_HANDOFF", index: 0 },
  });
}

/** 役職確認の順番（全員。席順）。 */
export function roleOrder(game: GameState): string[] {
  return game.players.map((p) => p.id);
}

/** 夜と投票の順番（生存者。席順。P-29 / P-30）。夜と投票の間は死亡者が出ないので一定。 */
export function turnOrder(game: GameState): string[] {
  return game.players.filter((p) => p.alive).map((p) => p.id);
}

/** 今の手番の人。手番のない段階では null。 */
export function currentPlayerId(session: OfflineSession): string | null {
  const { step, game } = session;
  switch (step.kind) {
    case "ROLE_HANDOFF":
    case "ROLE_REVEAL":
      return roleOrder(game)[step.index] ?? null;
    case "NIGHT_HANDOFF":
    case "NIGHT_TURN":
    case "VOTE_HANDOFF":
    case "VOTE_TURN":
      return turnOrder(game)[step.index] ?? null;
    default:
      return null;
  }
}

/** フェーズに入った直後の段階。 */
export function stepForPhase(game: GameState): Step {
  switch (game.phase.phase) {
    case "ROLE_ASSIGNMENT":
      return { kind: "ROLE_HANDOFF", index: 0 };
    case "NIGHT":
      return { kind: "NIGHT_INTRO" };
    case "NIGHT_RESOLUTION":
      return { kind: "DAWN" };
    case "DAY":
      return { kind: "DAY" };
    case "VOTING":
      return game.settings.voting.method === "PASS_DEVICE"
        ? { kind: "VOTE_INTRO" }
        : { kind: "VOTE_POINT" };
    case "VOTE_RESOLUTION":
      return { kind: "VOTE_RESULT" };
    default:
      return { kind: "ENDED" };
  }
}

/**
 * 保存した状態から再開するときの段階。秘密を出す画面の途中だった場合は、その人の手渡し画面に戻す
 * （再開画面に秘密情報を出さない。phase2-plan 2.4）。
 */
export function resumeStep(step: Step): Step {
  switch (step.kind) {
    case "ROLE_REVEAL":
      return { kind: "ROLE_HANDOFF", index: step.index };
    case "NIGHT_TURN":
      return { kind: "NIGHT_HANDOFF", index: step.index };
    case "VOTE_TURN":
      return { kind: "VOTE_HANDOFF", index: step.index };
    default:
      return step;
  }
}

function command(
  session: OfflineSession,
  cmd: GameCommand,
  ctx: EngineContext,
): Result<GameState, DomainError> {
  return applyCommand(session.game, cmd, ctx);
}

/** コマンドを適用し、フェーズが変わったら次のフェーズの最初の段階へ移る。 */
function applyAndFollow(
  session: OfflineSession,
  cmd: GameCommand,
  ctx: EngineContext,
): SessionResult {
  const next = command(session, cmd, ctx);
  if (!next.ok) return next;
  return ok({ ...session, game: next.value, step: stepForPhase(next.value) });
}

function wrongStep(action: OfflineAction, step: Step): SessionResult {
  return fail("CONFLICT", `${action.type} is not allowed in ${step.kind}`);
}

export function reduce(
  session: OfflineSession,
  action: OfflineAction,
  ctx: EngineContext,
): SessionResult {
  const { step, game } = session;

  if (action.type === "CANCEL") return applyAndFollow(session, { type: "CANCEL" }, ctx);

  switch (action.type) {
    case "REVEAL_ROLE":
      if (step.kind !== "ROLE_HANDOFF") return wrongStep(action, step);
      return ok({
        ...session,
        step: {
          kind: "ROLE_REVEAL",
          index: step.index,
          endsAt: ctx.now + session.config.revealSeconds * 1000,
        },
      });

    case "FINISH_ROLE": {
      if (step.kind !== "ROLE_REVEAL") return wrongStep(action, step);
      if (ctx.now < step.endsAt) return fail("CONFLICT", "the reveal time has not ended");
      const playerId = roleOrder(game)[step.index];
      if (playerId === undefined) return wrongStep(action, step);
      const confirmed = command(session, { type: "CONFIRM_ROLE", playerId }, ctx);
      if (!confirmed.ok) return confirmed;
      const nextIndex = step.index + 1;
      if (nextIndex < roleOrder(game).length) {
        return ok({
          ...session,
          game: confirmed.value,
          step: { kind: "ROLE_HANDOFF", index: nextIndex },
        });
      }
      return applyAndFollow({ ...session, game: confirmed.value }, { type: "ADVANCE" }, ctx);
    }

    case "START_NIGHT_TURNS":
      if (step.kind !== "NIGHT_INTRO") return wrongStep(action, step);
      return ok({ ...session, step: { kind: "NIGHT_HANDOFF", index: 0 } });

    case "BEGIN_TURN":
      if (step.kind !== "NIGHT_HANDOFF") return wrongStep(action, step);
      return ok({
        ...session,
        step: {
          kind: "NIGHT_TURN",
          index: step.index,
          endsAt: ctx.now + session.config.nightTurnSeconds * 1000,
        },
      });

    case "TURN_COMMAND": {
      if (step.kind !== "NIGHT_TURN") return wrongStep(action, step);
      // 持ち時間を過ぎた操作は受け付けない（選んでいなければ未提出。P-31）。
      if (ctx.now >= step.endsAt) return fail("CONFLICT", "the turn time has ended");
      const playerId = turnOrder(game)[step.index];
      const cmd = action.command;
      const allowed =
        (cmd.type === "SUBMIT_ABILITY" ||
          cmd.type === "CLEAR_ABILITY" ||
          cmd.type === "COMPLETE_DUMMY") &&
        cmd.playerId === playerId;
      if (!allowed) return fail("FORBIDDEN", "only the current player can act in this turn");
      const next = command(session, cmd, ctx);
      if (!next.ok) return next;
      return ok({ ...session, game: next.value });
    }

    case "END_TURN": {
      if (step.kind !== "NIGHT_TURN") return wrongStep(action, step);
      // 持ち時間が来るまで次の人へ進めない（D-025）。
      if (ctx.now < step.endsAt) return fail("CONFLICT", "the turn time has not ended");
      const nextIndex = step.index + 1;
      return ok({
        ...session,
        step:
          nextIndex < turnOrder(game).length
            ? { kind: "NIGHT_HANDOFF", index: nextIndex }
            : { kind: "NIGHT_DONE" },
      });
    }

    case "DAWN":
      if (step.kind !== "NIGHT_DONE") return wrongStep(action, step);
      return applyAndFollow(session, { type: "RESOLVE_NIGHT" }, ctx);

    case "ADVANCE":
      if (step.kind !== "DAWN" && step.kind !== "DAY" && step.kind !== "VOTE_RESULT") {
        return wrongStep(action, step);
      }
      return applyAndFollow(session, { type: "ADVANCE" }, ctx);

    case "EXTEND_DAY": {
      if (step.kind !== "DAY") return wrongStep(action, step);
      const next = command(session, { type: "EXTEND_DAY", seconds: action.seconds }, ctx);
      return next.ok ? ok({ ...session, game: next.value }) : next;
    }

    case "START_VOTE_TURNS":
      if (step.kind !== "VOTE_INTRO") return wrongStep(action, step);
      return ok({ ...session, step: { kind: "VOTE_HANDOFF", index: 0 } });

    case "BEGIN_VOTE":
      if (step.kind !== "VOTE_HANDOFF") return wrongStep(action, step);
      return ok({ ...session, step: { kind: "VOTE_TURN", index: step.index } });

    case "CAST_VOTE": {
      if (step.kind !== "VOTE_TURN") return wrongStep(action, step);
      const voterId = turnOrder(game)[step.index];
      if (voterId === undefined) return wrongStep(action, step);
      const voted = command(
        session,
        { type: "CAST_VOTE", voterId, targetId: action.targetId },
        ctx,
      );
      if (!voted.ok) return voted;
      const nextIndex = step.index + 1;
      if (nextIndex < turnOrder(game).length) {
        return ok({
          ...session,
          game: voted.value,
          step: { kind: "VOTE_HANDOFF", index: nextIndex },
        });
      }
      return applyAndFollow({ ...session, game: voted.value }, { type: "RESOLVE_VOTE" }, ctx);
    }

    case "RECORD_EXECUTION":
      if (step.kind !== "VOTE_POINT") return wrongStep(action, step);
      return applyAndFollow(session, { type: "RECORD_EXECUTION", targetId: action.targetId }, ctx);
  }
}

/** 保存データとして読めるか（版が違う・壊れているものは再開しない）。 */
export function isOfflineSession(value: unknown): value is OfflineSession {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<OfflineSession>;
  return (
    v.version === 1 &&
    typeof v.game === "object" &&
    v.game !== null &&
    v.game.schemaVersion === 1 &&
    Array.isArray(v.game.players) &&
    typeof v.config === "object" &&
    v.config !== null &&
    typeof v.step === "object" &&
    v.step !== null &&
    typeof v.step.kind === "string"
  );
}
