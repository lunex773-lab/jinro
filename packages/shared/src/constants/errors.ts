/**
 * API・WebSocket で返すエラーコード。
 * 画面に出す日本語文言はクライアント側でコードから引く（D-005）。
 */
export const ERROR_CODES = [
  "BAD_REQUEST",
  "VALIDATION_FAILED",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "ORIGIN_REJECTED",
  "ROOM_NOT_JOINABLE",
  "DISPLAY_NAME_TAKEN",
  "INVALID_PHASE_TRANSITION",
  "STALE_PHASE_VERSION",
  "GAME_PAUSED",
  "GAME_NOT_PAUSED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
  };
}
