import type { DomainError, ErrorCode } from "@werewolf-gm/shared";
import type { ContentfulStatusCode } from "hono/utils/http-status";

const STATUS_BY_CODE: Record<ErrorCode, ContentfulStatusCode> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  ORIGIN_REJECTED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  ROOM_NOT_JOINABLE: 409,
  DISPLAY_NAME_TAKEN: 409,
  INVALID_PHASE_TRANSITION: 409,
  STALE_PHASE_VERSION: 409,
  GAME_PAUSED: 409,
  GAME_NOT_PAUSED: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

/** API でクライアントに返すエラー。message にはトークン等の秘密情報を入れない。 */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }

  get status(): ContentfulStatusCode {
    return STATUS_BY_CODE[this.code];
  }

  static from(error: DomainError): AppError {
    return new AppError(error.code, error.message);
  }
}
