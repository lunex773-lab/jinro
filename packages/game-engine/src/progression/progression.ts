import { isTerminalPhase } from "@werewolf-gm/shared";
import type { GameCommand, GameState } from "../game/types";

/** 自動で行う次の操作と、それを行ってよくなる時刻（サーバー時刻・epoch ms）。 */
export interface AutomaticStep {
  command: GameCommand;
  dueAt: number;
}

/**
 * 自動進行（AUTO_GM。P-04 / P-37）で次に行う操作を、今の状態だけから決める。
 *
 * - 締切（`phase.deadlineAt`）のあるフェーズでだけ操作を返す。締切がまだ付いていなければ null
 *   （例: 配役確認で全員がそろう前）。
 * - 一時停止中と終了後は null。
 * - 状態だけから決めるので、進行役（DO）が再起動しても Alarm が 2 回鳴っても、
 *   同じ操作を二重に行うことはない（行った後は状態が変わり、別の答えになる）。
 *
 * 進行役は `dueAt <= now` のときに `command` を適用し、そうでなければ `dueAt` にタイマーを合わせる。
 */
export function nextAutomaticStep(state: GameState): AutomaticStep | null {
  const { phase } = state;
  if (isTerminalPhase(phase.phase) || phase.pausedAt !== null || phase.deadlineAt === null) {
    return null;
  }
  const dueAt = phase.deadlineAt;
  switch (phase.phase) {
    case "ROLE_ASSIGNMENT":
    case "NIGHT_RESOLUTION":
    case "DAY":
    case "VOTE_RESOLUTION":
      return { command: { type: "ADVANCE" }, dueAt };
    case "NIGHT":
      return { command: { type: "RESOLVE_NIGHT" }, dueAt };
    case "VOTING":
      return state.settings.voting.method === "PASS_DEVICE"
        ? { command: { type: "RESOLVE_VOTE" }, dueAt }
        : null;
    default:
      return null;
  }
}
