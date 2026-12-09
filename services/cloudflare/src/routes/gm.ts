import { Hono } from "hono";
import type { GmIdentityResponse, GmRoomSummary } from "@werewolf-gm/shared";
import type { AppBindings } from "../lib/hono-env";
import { insertGmIdentity } from "../repositories/gm-identities";
import { listRoomsByGm } from "../repositories/rooms";
import { writeGmToken } from "../security/cookies";
import { generateToken, hashToken } from "../security/crypto";
import { findGm, requireGm } from "../security/gm-auth";

/**
 * GM 識別子（D-019）。ログインはなく、ブラウザの Cookie に保存した GM トークンで識別する。
 */
export const gmRoutes = new Hono<AppBindings>()
  // GM として利用を開始する。すでに有効な GM トークンがあればそれを返す（冪等）。
  .post("/identity", async (c) => {
    const existing = await findGm(c);
    if (existing !== null) {
      const body: GmIdentityResponse = { gmId: existing.gmId, createdAt: existing.createdAt };
      return c.json(body, 200);
    }
    const now = Date.now();
    const gmId = crypto.randomUUID();
    const token = generateToken();
    await insertGmIdentity(c.env.DB, { id: gmId, tokenHash: await hashToken(token), now });
    writeGmToken(c, token);
    const body: GmIdentityResponse = { gmId, createdAt: now };
    return c.json(body, 201);
  })
  .get("/me", async (c) => {
    const gm = await requireGm(c);
    const body: GmIdentityResponse = { gmId: gm.gmId, createdAt: gm.createdAt };
    return c.json(body);
  })
  .get("/rooms", async (c) => {
    const gm = await requireGm(c);
    const rows = await listRoomsByGm(c.env.DB, gm.gmId, 50);
    const body: GmRoomSummary[] = rows.map((r) => ({
      roomId: r.id,
      code: r.code,
      gmMode: r.gm_mode,
      status: r.status,
      createdAt: r.created_at,
    }));
    return c.json({ rooms: body });
  });
