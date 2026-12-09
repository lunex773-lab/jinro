import type { Context, MiddlewareHandler } from "hono";
import { AppError } from "../lib/errors";
import type { AppBindings } from "../lib/hono-env";

/**
 * CSRF / Cross-Site WebSocket Hijacking 対策（D-020）。
 * 状態を変更するリクエストと WebSocket 接続では、Origin が同一オリジンか
 * TRUSTED_ORIGINS（開発用）に含まれることを要求する。Origin がなければ拒否する。
 */
export function isAllowedOrigin(c: Context<AppBindings>): boolean {
  const origin = c.req.header("Origin");
  if (origin === undefined) return false;
  if (origin === new URL(c.req.url).origin) return true;
  const trusted = c.env.TRUSTED_ORIGINS.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return trusted.includes(origin);
}

export const originGuard: MiddlewareHandler<AppBindings> = async (c, next) => {
  const isUnsafeMethod = !["GET", "HEAD", "OPTIONS"].includes(c.req.method);
  const isWebSocket = c.req.header("Upgrade")?.toLowerCase() === "websocket";
  if ((isUnsafeMethod || isWebSocket) && !isAllowedOrigin(c)) {
    throw new AppError("ORIGIN_REJECTED", "origin not allowed");
  }
  await next();
};
