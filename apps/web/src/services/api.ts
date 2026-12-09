import type {
  ApiErrorBody,
  CreateRoomResponse,
  ErrorCode,
  GmIdentityResponse,
  GmMode,
  GmRoomSummary,
  JoinRoomResponse,
  RoomLookupResponse,
  RoomSnapshot,
} from "@werewolf-gm/shared";
import { ERROR_CODES } from "@werewolf-gm/shared";
import { errorMessage } from "../i18n/ja";

export type ApiErrorCode = ErrorCode | "NETWORK_ERROR";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
  ) {
    super(errorMessage(code));
    this.name = "ApiError";
  }
}

function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

/**
 * API 呼び出し。トークンは HttpOnly Cookie に入っており JavaScript からは読めない（D-020）。
 * 同一オリジンなので credentials は same-origin で Cookie が送られる。
 */
async function request<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: init.body === undefined ? {} : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR");
  }
  if (!response.ok) {
    let code: ErrorCode = "INTERNAL_ERROR";
    try {
      const body = (await response.json()) as Partial<ApiErrorBody>;
      if (isErrorCode(body.error?.code)) code = body.error.code;
    } catch {
      // JSON でないエラー応答。
    }
    throw new ApiError(response.status, code);
  }
  return (await response.json()) as T;
}

export const api = {
  ensureGmIdentity: () => request<GmIdentityResponse>("/api/gm/identity", { method: "POST" }),
  listGmRooms: () => request<{ rooms: GmRoomSummary[] }>("/api/gm/rooms"),
  createRoom: (gmMode: GmMode) =>
    request<CreateRoomResponse>("/api/rooms", { method: "POST", body: { gmMode } }),
  lookupRoom: (code: string) =>
    request<RoomLookupResponse>(`/api/rooms/lookup/${encodeURIComponent(code)}`),
  joinRoom: (roomId: string, displayName: string) =>
    request<JoinRoomResponse>(`/api/rooms/${roomId}/join`, {
      method: "POST",
      body: { displayName },
    }),
  me: (roomId: string) =>
    request<{ roomId: string; playerId: string; displayName: string }>(`/api/rooms/${roomId}/me`),
  leaveRoom: (roomId: string) =>
    request<{ ok: true }>(`/api/rooms/${roomId}/leave`, { method: "POST" }),
  snapshot: (roomId: string, as: "gm" | "player") =>
    request<RoomSnapshot>(`/api/rooms/${roomId}${as === "gm" ? "?as=gm" : ""}`),
};
