import { Hono } from "hono";
import type { AppBindings } from "../lib/hono-env";

export const healthRoutes = new Hono<AppBindings>().get("/", (c) =>
  c.json({ ok: true, env: c.env.APP_ENV, serverTime: Date.now() }),
);
