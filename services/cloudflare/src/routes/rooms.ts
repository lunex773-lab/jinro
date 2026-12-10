import type { Context } from "hono";
import { Hono } from "hono";
import type { CreateRoomResponse, JoinRoomResponse, RoomLookupResponse } from "@werewolf-gm/shared";
import {
  createRoomRequestSchema,
  joinRoomRequestSchema,
  roomCodeSchema,
  uuidSchema,
} from "@werewolf-gm/shared";
import type { ViewerAuth } from "../durable-objects/room/types";
import { INTERNAL_AUTH_HEADER } from "../durable-objects/room/types";
import { AppError } from "../lib/errors";
import type { AppBindings } from "../lib/hono-env";
import { parseJsonBody } from "../lib/validation";
import {
  deleteRoom,
  findActiveRoomByCode,
  findRoomById,
  tryInsertRoom,
} from "../repositories/rooms";
import { clearPlayerToken, readPlayerToken, writePlayerToken } from "../security/cookies";
import { generateRoomCode } from "../security/crypto";
import { findGm, requireGm } from "../security/gm-auth";

const MAX_CODE_ATTEMPTS = 5;

type Ctx = Context<AppBindings>;

/** 存在するルームの DO スタブ。存在しない ID で DO を作らないよう、先に D1 で確認する。 */
async function roomStub(c: Ctx) {
  const parsed = uuidSchema.safeParse(c.req.param("roomId"));
  if (!parsed.success) throw new AppError("NOT_FOUND", "room not found");
  const row = await findRoomById(c.env.DB, parsed.data);
  if (row === null) throw new AppError("NOT_FOUND", "room not found");
  return { roomId: row.id, stub: c.env.ROOM.getByName(row.id) };
}

function requirePlayerToken(c: Ctx, roomId: string): string {
  const token = readPlayerToken(c, roomId);
  if (token === null) throw new AppError("UNAUTHORIZED", "not joined");
  return token;
}

/** ?as=gm なら GM として、それ以外は参加者として認証する。 */
async function viewerAuth(c: Ctx, roomId: string): Promise<ViewerAuth> {
  if (c.req.query("as") === "gm") {
    const gm = await requireGm(c);
    return { kind: "GM", gmId: gm.gmId };
  }
  return { kind: "PLAYER", token: requirePlayerToken(c, roomId) };
}

export const roomRoutes = new Hono<AppBindings>()
  // ルーム作成（GM）。
  .post("/", async (c) => {
    const gm = await requireGm(c);
    const body = await parseJsonBody(c, createRoomRequestSchema);
    const now = Date.now();
    const roomId = crypto.randomUUID();
    let code: string | null = null;
    for (let i = 0; i < MAX_CODE_ATTEMPTS && code === null; i++) {
      const candidate = generateRoomCode();
      if (
        await tryInsertRoom(c.env.DB, {
          id: roomId,
          code: candidate,
          gmId: gm.gmId,
          gmMode: body.gmMode,
          now,
        })
      ) {
        code = candidate;
      }
    }
    if (code === null) throw new AppError("CONFLICT", "could not allocate a room code");
    const result = await c.env.ROOM.getByName(roomId).init({
      roomId,
      code,
      gmId: gm.gmId,
      gmMode: body.gmMode,
      now,
    });
    if (!result.ok) {
      await deleteRoom(c.env.DB, roomId);
      throw AppError.from(result.error);
    }
    const response: CreateRoomResponse = { roomId, code };
    return c.json(response, 201);
  })
  // ルームコードから参加先を引く（参加画面用）。進行中のルームだけ返す。
  .get("/lookup/:code", async (c) => {
    const parsed = roomCodeSchema.safeParse(c.req.param("code"));
    if (!parsed.success) throw new AppError("NOT_FOUND", "room not found");
    const row = await findActiveRoomByCode(c.env.DB, parsed.data);
    if (row === null) throw new AppError("NOT_FOUND", "room not found");
    const body: RoomLookupResponse = {
      roomId: row.id,
      code: row.code,
      joinable: row.status === "OPEN",
    };
    return c.json(body);
  })
  // 参加。すでに参加済みなら同じ参加者を返す（冪等）。
  .post("/:roomId/join", async (c) => {
    const { roomId, stub } = await roomStub(c);
    const existingToken = readPlayerToken(c, roomId);
    if (existingToken !== null) {
      const me = await stub.whoAmI(existingToken);
      if (me.ok) {
        const body: JoinRoomResponse = { roomId, ...me.value };
        return c.json(body, 200);
      }
    }
    const request = await parseJsonBody(c, joinRoomRequestSchema);
    // GM のトークンを持つ端末からの参加は、GM 本人の参加として扱う（AUTO_GM。P-39）。
    const gm = await findGm(c);
    const result = await stub.join(request.displayName, Date.now(), gm?.gmId ?? null);
    if (!result.ok) throw AppError.from(result.error);
    writePlayerToken(c, roomId, result.value.token);
    const body: JoinRoomResponse = {
      roomId,
      playerId: result.value.playerId,
      displayName: result.value.displayName,
    };
    return c.json(body, 201);
  })
  .get("/:roomId/me", async (c) => {
    const { roomId, stub } = await roomStub(c);
    const result = await stub.whoAmI(requirePlayerToken(c, roomId));
    if (!result.ok) throw AppError.from(result.error);
    return c.json({ roomId, ...result.value });
  })
  .post("/:roomId/leave", async (c) => {
    const { roomId, stub } = await roomStub(c);
    const result = await stub.leave(requirePlayerToken(c, roomId), Date.now());
    if (!result.ok) throw AppError.from(result.error);
    clearPlayerToken(c, roomId);
    return c.json({ ok: true });
  })
  // WebSocket。Cookie で認証し、DO には新しく組み立てた要求だけを渡す
  // （クライアントのヘッダーを DO に素通しさせない）。
  .get("/:roomId/ws", async (c) => {
    if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
      throw new AppError("BAD_REQUEST", "expected websocket");
    }
    const { roomId, stub } = await roomStub(c);
    const auth = await viewerAuth(c, roomId);
    return stub.fetch("https://room.internal/ws", {
      headers: { Upgrade: "websocket", [INTERNAL_AUTH_HEADER]: JSON.stringify(auth) },
    });
  })
  // 受信者ごとに投影済みのスナップショット。
  .get("/:roomId", async (c) => {
    const { roomId, stub } = await roomStub(c);
    const result = await stub.getSnapshot(await viewerAuth(c, roomId), Date.now());
    if (!result.ok) throw AppError.from(result.error);
    return c.json(result.value);
  });
