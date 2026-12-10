import { evictDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { ROOM_CODE_PATTERN } from "@werewolf-gm/shared";
import { TestClient, eventually } from "../support/client";

describe("health", () => {
  it("responds without credentials", async () => {
    const r = await new TestClient().json<{ ok: boolean; env: string }>("/api/health");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, env: "local" });
  });
});

describe("GM identity (D-019)", () => {
  it("issues an identity once and returns the same one afterwards", async () => {
    const gm = new TestClient();
    const first = await gm.json<{ gmId: string }>("/api/gm/identity", { method: "POST" });
    expect(first.status).toBe(201);
    const cookie = gm.cookies.get("wg_gm");
    expect(cookie?.path).toBe("/api");
    const second = await gm.json<{ gmId: string }>("/api/gm/identity", { method: "POST" });
    expect(second.status).toBe(200);
    expect(second.body.gmId).toBe(first.body.gmId);
    const me = await gm.json<{ gmId: string }>("/api/gm/me");
    expect(me.body.gmId).toBe(first.body.gmId);
  });

  it("sets an HttpOnly SameSite=Strict cookie", async () => {
    const response = await new TestClient().request("/api/gm/identity", { method: "POST" });
    const header = response.headers.getSetCookie().join("\n");
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/SameSite=Strict/i);
  });

  it("stores only the token hash", async () => {
    const gm = new TestClient();
    const gmId = await gm.becomeGm();
    const token = gm.cookies.get("wg_gm")?.value ?? "";
    const row = await env.DB.prepare(`SELECT token_hash FROM gm_identities WHERE id = ?`)
      .bind(gmId)
      .first<{ token_hash: string }>();
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.token_hash).not.toBe(token);
  });

  it("rejects GM endpoints without an identity", async () => {
    expect((await new TestClient().request("/api/gm/me")).status).toBe(401);
    expect((await new TestClient().request("/api/gm/rooms")).status).toBe(401);
  });
});

describe("rooms", () => {
  it("creates a room with a readable code and lists it for the GM", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const room = await gm.createRoom("AUTO_GM");
    expect(room.code).toMatch(ROOM_CODE_PATTERN);
    const list = await gm.json<{ rooms: { roomId: string; status: string; gmMode: string }[] }>(
      "/api/gm/rooms",
    );
    expect(list.body.rooms).toContainEqual(
      expect.objectContaining({ roomId: room.roomId, status: "OPEN", gmMode: "AUTO_GM" }),
    );
  });

  it("looks up a room by code (case-insensitive)", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const room = await gm.createRoom();
    const r = await new TestClient().json<{ roomId: string; joinable: boolean }>(
      `/api/rooms/lookup/${room.code.toLowerCase()}`,
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ roomId: room.roomId, joinable: true });
    expect((await new TestClient().request("/api/rooms/lookup/AAAAAA")).status).toBe(404);
  });

  it("lets players join with a per-room cookie and is idempotent", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const alice = new TestClient();
    const joined = await alice.join(roomId, "アリス");
    expect(joined.status).toBe(201);
    const cookie = [...alice.cookies.values()][0];
    expect(cookie?.path).toBe(`/api/rooms/${roomId}`);
    const again = await alice.join(roomId, "別の名前");
    expect(again.status).toBe(200);
    expect(again.body.playerId).toBe(joined.body.playerId);
  });

  it("rejects duplicate names after NFKC / case normalization", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    expect((await new TestClient().join(roomId, "Ｔａｒｏ")).status).toBe(201);
    const dup = await new TestClient().json<{ error: { code: string } }>(
      `/api/rooms/${roomId}/join`,
      { method: "POST", body: { displayName: "taro" } },
    );
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DISPLAY_NAME_TAKEN");
  });

  it("validates display names", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const r = await new TestClient().json<{ error: { code: string } }>(
      `/api/rooms/${roomId}/join`,
      { method: "POST", body: { displayName: "   " } },
    );
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("returns a projected snapshot to players and the GM", async () => {
    const gm = new TestClient();
    const gmId = await gm.becomeGm();
    const { roomId, code } = await gm.createRoom();
    const alice = new TestClient();
    const { body } = await alice.join(roomId, "アリス");
    const asPlayer = await alice.json<{
      you: { kind: string; playerId: string };
      room: { code: string; phase: string; phaseVersion: number };
      players: { displayName: string }[];
    }>(`/api/rooms/${roomId}`);
    expect(asPlayer.status).toBe(200);
    expect(asPlayer.body.you).toMatchObject({ kind: "PLAYER", playerId: body.playerId });
    expect(asPlayer.body.room).toMatchObject({ code, phase: "LOBBY", phaseVersion: 1 });
    expect(asPlayer.body.players.map((p) => p.displayName)).toEqual(["アリス"]);
    const asGm = await gm.json<{ you: { kind: string; gmId: string } }>(
      `/api/rooms/${roomId}?as=gm`,
    );
    expect(asGm.body.you).toEqual({ kind: "GM", gmId, playerId: null });
  });

  it("lets a player leave in the lobby and frees the name", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const alice = new TestClient();
    await alice.join(roomId, "アリス");
    expect((await alice.request(`/api/rooms/${roomId}/leave`, { method: "POST" })).status).toBe(
      200,
    );
    expect(alice.cookies.size).toBe(0);
    expect((await alice.request(`/api/rooms/${roomId}`)).status).toBe(401);
    expect((await new TestClient().join(roomId, "アリス")).status).toBe(201);
  });

  it("writes players and audit logs to D1 through the outbox", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const alice = new TestClient();
    const { body } = await alice.join(roomId, "アリス");
    const player = await eventually(() =>
      env.DB.prepare(`SELECT display_name FROM players WHERE id = ?`)
        .bind(body.playerId)
        .first<{ display_name: string }>(),
    );
    expect(player.display_name).toBe("アリス");

    expect((await alice.request(`/api/rooms/${roomId}/leave`, { method: "POST" })).status).toBe(
      200,
    );
    const left = await eventually(() =>
      env.DB.prepare(`SELECT left_at FROM players WHERE id = ? AND left_at IS NOT NULL`)
        .bind(body.playerId)
        .first<{ left_at: number }>(),
    );
    expect(left.left_at).toBeGreaterThan(0);

    const actions = await eventually(async () => {
      const r = await env.DB.prepare(
        `SELECT action, actor_kind, detail FROM audit_logs WHERE room_id = ? ORDER BY created_at, rowid`,
      )
        .bind(roomId)
        .all<{ action: string; actor_kind: string; detail: string | null }>();
      return r.results.length >= 3 ? r.results : null;
    });
    expect(actions.map((a) => [a.action, a.actor_kind])).toEqual([
      ["ROOM_CREATED", "GM"],
      ["PLAYER_JOINED", "PLAYER"],
      ["PLAYER_LEFT", "PLAYER"],
    ]);
    // 監査ログに秘密情報（トークン）を入れない。
    for (const a of actions) expect(a.detail ?? "").not.toMatch(/token/i);
  });
});

describe("websocket", () => {
  it("sends a snapshot on HELLO and lobby events afterwards", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const gmSocket = await gm.connect(roomId, "gm");
    const initial = await gmSocket.hello();
    expect(initial.snapshot.you.kind).toBe("GM");
    expect(initial.snapshot.players).toEqual([]);

    const alice = new TestClient();
    const { body } = await alice.join(roomId, "アリス");
    const joined = await gmSocket.next("EVENT");
    expect(joined.event).toMatchObject({
      eventType: "PLAYER_JOINED",
      roomId,
      sequence: 1,
      phaseVersion: 1,
      payload: { player: { playerId: body.playerId, displayName: "アリス" } },
    });

    const aliceSocket = await alice.connect(roomId);
    const presence = await gmSocket.next("PRESENCE");
    expect(presence).toEqual({
      type: "PRESENCE",
      eventType: "PLAYER_RECONNECTED",
      playerId: body.playerId,
    });
    const snap = await aliceSocket.hello();
    expect(snap.snapshot.players[0]).toMatchObject({ displayName: "アリス", connected: true });

    aliceSocket.close();
    const gone = await gmSocket.next("PRESENCE", (m) => m.eventType === "PLAYER_DISCONNECTED");
    expect(gone.playerId).toBe(body.playerId);
    gmSocket.close();
  });

  it("returns missed events after reconnecting (v1.0.0 15.1)", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    await new TestClient().join(roomId, "A");
    await new TestClient().join(roomId, "B");
    await new TestClient().join(roomId, "C");
    const socket = await gm.connect(roomId, "gm");
    const snap = await socket.hello(1);
    expect(snap.snapshot.lastSequence).toBe(3);
    expect(snap.missedEvents.map((e) => e.sequence)).toEqual([2, 3]);
    socket.close();
  });

  it("answers ping with pong without waking the object", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const socket = await gm.connect(roomId, "gm");
    socket.send("ping");
    expect(await socket.nextRaw()).toBe("pong");
    socket.close();
  });

  it("keeps state across a Durable Object restart", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const alice = new TestClient();
    await alice.join(roomId, "アリス");
    const stub = env.ROOM.getByName(roomId);
    await evictDurableObject(stub, { webSockets: "close" });
    const after = await alice.json<{ players: { displayName: string }[]; lastSequence: number }>(
      `/api/rooms/${roomId}`,
    );
    expect(after.status).toBe(200);
    expect(after.body.players.map((p) => p.displayName)).toEqual(["アリス"]);
    // アリス自身の参加イベントがアリスのストリームの 1 番。
    expect(after.body.lastSequence).toBe(1);
    const socket = await alice.connect(roomId);
    const snap = await socket.hello();
    expect(snap.snapshot.room.phase).toBe("LOBBY");
    socket.close();
  });
});
