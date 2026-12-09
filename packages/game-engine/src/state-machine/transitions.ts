import type { GamePhase } from "@werewolf-gm/shared";

/**
 * 許可されるフェーズ遷移。
 *
 * v1.0.0 6.1 の遷移図に、承認済み提案で次の4つを加えている。
 * - P-03: NIGHT_RESOLUTION → FINISHED（UNAS 2.3：夜の解決で勝敗が決まる場合）
 * - P-03: 進行中の全フェーズ → CANCELLED（GM の強制終了。勝者なし）
 * - P-05: VOTE_RESOLUTION → VOTING（同数時の決選投票、v1.0.0 10.1 の GM による再投票）
 * - P-05 の帰結: VOTE_RESOLUTION → FINISHED は v1.0.0 のまま
 *
 * 一時停止はフェーズではなく PhaseState.pausedAt で表す（P-03）。
 */
export const PHASE_TRANSITIONS: Readonly<Record<GamePhase, readonly GamePhase[]>> = {
  LOBBY: ["ROLE_ASSIGNMENT", "CANCELLED"],
  ROLE_ASSIGNMENT: ["NIGHT", "CANCELLED"],
  NIGHT: ["NIGHT_RESOLUTION", "CANCELLED"],
  NIGHT_RESOLUTION: ["DAY", "FINISHED", "CANCELLED"],
  DAY: ["VOTING", "FINISHED", "CANCELLED"],
  VOTING: ["VOTE_RESOLUTION", "CANCELLED"],
  VOTE_RESOLUTION: ["NIGHT", "VOTING", "FINISHED", "CANCELLED"],
  FINISHED: [],
  CANCELLED: [],
};

export function canTransition(from: GamePhase, to: GamePhase): boolean {
  return PHASE_TRANSITIONS[from].includes(to);
}
