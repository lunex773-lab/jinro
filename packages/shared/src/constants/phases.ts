/**
 * ゲームフェーズ（v1.0.0 6.1）。
 * 遷移の可否は game-engine の state-machine が判定する。
 */
export const GAME_PHASES = [
  "LOBBY",
  "ROLE_ASSIGNMENT",
  "NIGHT",
  "NIGHT_RESOLUTION",
  "DAY",
  "VOTING",
  "VOTE_RESOLUTION",
  "FINISHED",
  "CANCELLED",
] as const;

export type GamePhase = (typeof GAME_PHASES)[number];

/** これ以上遷移しないフェーズ。 */
export const TERMINAL_PHASES: readonly GamePhase[] = ["FINISHED", "CANCELLED"];

export function isTerminalPhase(phase: GamePhase): boolean {
  return TERMINAL_PHASES.includes(phase);
}
