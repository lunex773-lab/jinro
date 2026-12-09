import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { isWellFormedToken } from "./crypto";

/**
 * トークンは HttpOnly・SameSite=Strict の Cookie に保存する（D-020）。
 * - GM トークン: Path=/api
 * - 参加トークン: Path=/api/rooms/<roomId>（ルームごとに別の Cookie）
 * Secure は HTTPS のときだけ付ける（LAN 内の http での動作確認のため）。
 */
const GM_COOKIE = "wg_gm";
const MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

function playerCookieName(roomId: string): string {
  return `wg_p_${roomId.replace(/-/g, "")}`;
}

function isHttps(c: Context): boolean {
  return new URL(c.req.url).protocol === "https:";
}

function readToken(c: Context, name: string): string | null {
  const value = getCookie(c, name);
  return value !== undefined && isWellFormedToken(value) ? value : null;
}

export function readGmToken(c: Context): string | null {
  return readToken(c, GM_COOKIE);
}

export function writeGmToken(c: Context, token: string): void {
  setCookie(c, GM_COOKIE, token, {
    path: "/api",
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Strict",
    maxAge: MAX_AGE_SECONDS,
  });
}

export function readPlayerToken(c: Context, roomId: string): string | null {
  return readToken(c, playerCookieName(roomId));
}

export function writePlayerToken(c: Context, roomId: string, token: string): void {
  setCookie(c, playerCookieName(roomId), token, {
    path: `/api/rooms/${roomId}`,
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Strict",
    maxAge: MAX_AGE_SECONDS,
  });
}

export function clearPlayerToken(c: Context, roomId: string): void {
  deleteCookie(c, playerCookieName(roomId), {
    path: `/api/rooms/${roomId}`,
    secure: isHttps(c),
    sameSite: "Strict",
  });
}
