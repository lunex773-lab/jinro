import type { DomainError, GamePhase, Result } from "@werewolf-gm/shared";
import { err, isTerminalPhase, ok } from "@werewolf-gm/shared";
import { canTransition } from "./transitions";

/**
 * フェーズの状態。遷移ごとに v1.0.0 6.1 の項目（phase / phase_version / started_at /
 * deadline_at / transition_reason / event_id）を保持する。game_id はルーム側で持つ。
 */
export interface PhaseState {
  phase: GamePhase;
  /** 遷移のたびに 1 増える。古い phaseVersion からの操作は拒否する（v1.0.0 6.3）。 */
  phaseVersion: number;
  startedAt: number;
  /** サーバー時刻（epoch ms）。期限のないフェーズは null。 */
  deadlineAt: number | null;
  transitionReason: string;
  eventId: string;
  /** 一時停止中ならその開始時刻（P-03）。 */
  pausedAt: number | null;
}

export function initialPhaseState(params: { now: number; eventId: string }): PhaseState {
  return {
    phase: "LOBBY",
    phaseVersion: 1,
    startedAt: params.now,
    deadlineAt: null,
    transitionReason: "ROOM_CREATED",
    eventId: params.eventId,
    pausedAt: null,
  };
}

export interface TransitionParams {
  to: GamePhase;
  now: number;
  reason: string;
  eventId: string;
  /** 新フェーズの持続時間（ミリ秒）。期限なしなら null。 */
  durationMs: number | null;
  /** 呼び出し側が前提としている phaseVersion。指定時は一致しなければ拒否する。 */
  expectedPhaseVersion?: number;
}

export function transitionPhase(
  state: PhaseState,
  params: TransitionParams,
): Result<PhaseState, DomainError> {
  if (
    params.expectedPhaseVersion !== undefined &&
    params.expectedPhaseVersion !== state.phaseVersion
  ) {
    return err({
      code: "STALE_PHASE_VERSION",
      message: `expected phaseVersion ${params.expectedPhaseVersion}, current ${state.phaseVersion}`,
    });
  }
  if (!canTransition(state.phase, params.to)) {
    return err({
      code: "INVALID_PHASE_TRANSITION",
      message: `cannot transition from ${state.phase} to ${params.to}`,
    });
  }
  // 一時停止中は CANCELLED（強制終了）以外の遷移を受け付けない。
  if (state.pausedAt !== null && params.to !== "CANCELLED") {
    return err({ code: "GAME_PAUSED", message: "game is paused" });
  }
  return ok({
    phase: params.to,
    phaseVersion: state.phaseVersion + 1,
    startedAt: params.now,
    deadlineAt: params.durationMs === null ? null : params.now + params.durationMs,
    transitionReason: params.reason,
    eventId: params.eventId,
    pausedAt: null,
  });
}

/** 一時停止（P-03）。フェーズは変えず、締切の進行だけを止める。 */
export function pausePhase(state: PhaseState, now: number): Result<PhaseState, DomainError> {
  if (isTerminalPhase(state.phase) || state.phase === "LOBBY") {
    return err({ code: "INVALID_PHASE_TRANSITION", message: `cannot pause in ${state.phase}` });
  }
  if (state.pausedAt !== null) {
    return err({ code: "GAME_PAUSED", message: "game is already paused" });
  }
  return ok({ ...state, pausedAt: now });
}

/** 再開（P-03）。停止していた時間だけ締切を延長する。 */
export function resumePhase(state: PhaseState, now: number): Result<PhaseState, DomainError> {
  if (state.pausedAt === null) {
    return err({ code: "GAME_NOT_PAUSED", message: "game is not paused" });
  }
  const pausedFor = Math.max(0, now - state.pausedAt);
  return ok({
    ...state,
    deadlineAt: state.deadlineAt === null ? null : state.deadlineAt + pausedFor,
    pausedAt: null,
  });
}

/** 締切に達しているか。一時停止中は達しない。ちょうど締切時刻のものは締切後とみなす。 */
export function isDeadlineReached(state: PhaseState, now: number): boolean {
  return state.pausedAt === null && state.deadlineAt !== null && now >= state.deadlineAt;
}
