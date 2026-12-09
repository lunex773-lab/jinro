import type { MiddlewareHandler } from "hono";
import type { AppBindings } from "../lib/hono-env";

/**
 * リクエスト ID の付与、API 応答のキャッシュ禁止、構造化ログ。
 * ログには URL のパスとステータスだけを出し、Cookie・本文などの秘密情報は出さない（v1.0.0 14.1）。
 */
export const requestContext: MiddlewareHandler<AppBindings> = async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set("requestId", requestId);
  const started = Date.now();
  await next();
  c.header("X-Request-Id", requestId);
  if (c.res.status !== 101) {
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
  }
  console.log(
    JSON.stringify({
      msg: "request",
      requestId,
      method: c.req.method,
      path: new URL(c.req.url).pathname,
      status: c.res.status,
      ms: Date.now() - started,
    }),
  );
};
