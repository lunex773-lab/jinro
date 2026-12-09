import { listDurableObjectIds } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { TestClient } from "../support/client";

async function roomWithPlayer() {
  const gm = new TestClient();
  await gm.becomeGm();
  const room = await gm.createRoom();
  const player = new TestClient();
  const { body } = await player.join(room.roomId, "アリス");
  return { gm, player, playerId: body.playerId, ...room };
}

describe("CSRF / origin checks (D-020)", () => {
  it("rejects state-changing requests without Origin", async () => {
    const r = await new TestClient(null).json<{ error: { code: string } }>("/api/gm/identity", {
      method: "POST",
    });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("ORIGIN_REJECTED");
  });

  it("rejects cross-site requests", async () => {
    const r = await new TestClient("https://evil.example").request("/api/gm/identity", {
      method: "POST",
    });
    expect(r.status).toBe(403);
  });

  it("rejects cross-site WebSocket connections even with valid cookies", async () => {
    const { player, roomId } = await roomWithPlayer();
    const evil = new TestClient("https://evil.example");
    for (const [name, cookie] of player.cookies) evil.cookies.set(name, cookie);
    const r = await evil.request(`/api/rooms/${roomId}/ws`, { headers: { Upgrade: "websocket" } });
    expect(r.status).toBe(403);
    expect(r.webSocket).toBeNull();
  });

  it("allows safe methods without Origin", async () => {
    expect((await new TestClient(null).request("/api/health")).status).toBe(200);
  });
});

describe("authorization", () => {
  it("does not let a player act as GM", async () => {
    const { player, roomId } = await roomWithPlayer();
    expect((await player.request(`/api/rooms/${roomId}?as=gm`)).status).toBe(401);
    expect((await player.request("/api/rooms", { method: "POST", body: {} })).status).toBe(401);
    const ws = await player.request(`/api/rooms/${roomId}/ws?as=gm`, {
      headers: { Upgrade: "websocket" },
    });
    expect(ws.status).toBe(401);
  });

  it("does not let another GM read the room", async () => {
    const { roomId } = await roomWithPlayer();
    const other = new TestClient();
    await other.becomeGm();
    const r = await other.json<{ error: { code: string } }>(`/api/rooms/${roomId}?as=gm`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("FORBIDDEN");
  });

  it("does not accept a token from another room", async () => {
    const a = await roomWithPlayer();
    const b = await roomWithPlayer();
    const tokenA = [...a.player.cookies.values()][0]?.value ?? "";
    const intruder = new TestClient();
    intruder.cookies.set(`wg_p_${b.roomId.replace(/-/g, "")}`, {
      value: tokenA,
      path: `/api/rooms/${b.roomId}`,
    });
    expect((await intruder.request(`/api/rooms/${b.roomId}`)).status).toBe(401);
  });

  it("rejects malformed and unknown tokens", async () => {
    const { roomId } = await roomWithPlayer();
    for (const value of ["x", "A".repeat(43), "../../etc"]) {
      const c = new TestClient();
      c.cookies.set(`wg_p_${roomId.replace(/-/g, "")}`, { value, path: `/api/rooms/${roomId}` });
      expect((await c.request(`/api/rooms/${roomId}`)).status).toBe(401);
    }
  });

  it("returns 404 for unknown rooms without creating a Durable Object", async () => {
    const before = (await listDurableObjectIds(env.ROOM)).length;
    const c = new TestClient();
    expect((await c.request(`/api/rooms/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await c.request(`/api/rooms/not-a-uuid`)).status).toBe(404);
    expect(
      (
        await c.request(`/api/rooms/${crypto.randomUUID()}/join`, {
          method: "POST",
          body: { displayName: "x" },
        })
      ).status,
    ).toBe(404);
    expect((await listDurableObjectIds(env.ROOM)).length).toBe(before);
  });

  it("rejects unknown fields (no mass assignment)", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const r = await gm.request("/api/rooms", {
      method: "POST",
      body: { gmMode: "HUMAN_GM", gmId: "someone-else" },
    });
    expect(r.status).toBe(400);
  });

  it("rejects oversized bodies", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const r = await gm.request("/api/rooms", { method: "POST", body: "x".repeat(20_000) });
    expect(r.status).toBe(400);
  });
});

describe("secret handling", () => {
  it("never returns tokens or token hashes in responses or events", async () => {
    const { gm, player, roomId } = await roomWithPlayer();
    const secrets = [
      gm.cookies.get("wg_gm")?.value ?? "",
      ...[...player.cookies.values()].map((c) => c.value),
    ];
    const gmSocket = await gm.connect(roomId, "gm");
    const snap = await gmSocket.hello();
    const other = new TestClient();
    await other.join(roomId, "ボブ");
    const event = await gmSocket.next("EVENT");
    const bodies = [
      JSON.stringify(snap),
      JSON.stringify(event),
      await (await player.request(`/api/rooms/${roomId}`)).text(),
      await (await gm.request(`/api/rooms/${roomId}?as=gm`)).text(),
    ];
    for (const body of bodies) {
      for (const secret of secrets) expect(body).not.toContain(secret);
      expect(body).not.toMatch(/token/i);
    }
    gmSocket.close();
  });

  it("uses independent per-recipient sequences (no gaps leak other streams)", async () => {
    const { gm, roomId } = await roomWithPlayer();
    const bob = new TestClient();
    await bob.join(roomId, "ボブ");
    const gmSnap = await (await gm.connect(roomId, "gm")).hello();
    const bobSnap = await (await bob.connect(roomId)).hello();
    // GM はアリスとボブの参加の 2 件、ボブは自分の参加の 1 件だけ。
    expect(gmSnap.snapshot.lastSequence).toBe(2);
    expect(bobSnap.snapshot.lastSequence).toBe(1);
  });
});

describe("websocket abuse", () => {
  it("answers invalid messages with an error and keeps the connection", async () => {
    const { player, roomId } = await roomWithPlayer();
    const socket = await player.connect(roomId);
    socket.send("not json");
    expect((await socket.next("ERROR")).code).toBe("BAD_REQUEST");
    socket.send({ type: "GM_COMMAND", command: "KILL" });
    expect((await socket.next("ERROR")).code).toBe("VALIDATION_FAILED");
    socket.send("x".repeat(5000));
    expect((await socket.next("ERROR")).code).toBe("BAD_REQUEST");
    expect((await socket.hello()).type).toBe("SNAPSHOT");
    socket.close();
  });

  it("closes connections that flood messages", async () => {
    const { player, roomId } = await roomWithPlayer();
    const socket = await player.connect(roomId);
    for (let i = 0; i < 60; i++) socket.send({ type: "HELLO" });
    expect((await socket.waitClosed()).code).toBe(1008);
  });

  it("closes the socket of a player who left", async () => {
    const { player, roomId } = await roomWithPlayer();
    const socket = await player.connect(roomId);
    await socket.hello();
    await player.request(`/api/rooms/${roomId}/leave`, { method: "POST" });
    expect((await socket.waitClosed()).code).toBe(4001);
  });

  it("rate-limits join attempts per room", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    const { roomId } = await gm.createRoom();
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++)
      statuses.push((await new TestClient().join(roomId, `p${i}`)).status);
    expect(statuses.slice(0, 30).every((s) => s === 201)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 429]);
  });
});
