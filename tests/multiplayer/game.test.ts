import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { TestClient, eventually } from "../support/client";
import {
  FAST_SETTINGS,
  Seat,
  allIn,
  closeAll,
  expireDeadline,
  playNight,
  setUpTable,
  storedGame,
} from "../support/game";

const FIVE = ["アリス", "ボブ", "キャロル", "デイブ", "エレン"];
const FIXED_FIVE = {
  ...FAST_SETTINGS,
  composition: { werewolf: 1, seer: 1, knight: 1, villager: 2 },
};

async function startAndConfirm(gm: Seat, players: Seat[]): Promise<void> {
  await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
  await allIn([gm, ...players], "ROLE_ASSIGNMENT");
  for (const p of players) await p.ok({ type: "PLAYER_READY" });
}

describe("an AUTO_GM game from start to finish (Phase 4)", () => {
  it("plays a full game, records only public facts, and can be played again", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { roomId, gm, players } = table;
    const all = [gm, ...players];

    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn(all, "ROLE_ASSIGNMENT");
    // 役職は本人にだけ届く。GM には届かない（D-033: Phase 4 の GM は公開情報だけ）。
    for (const p of players) expect(p.game?.kind).toBe("PLAYER");
    expect(gm.game?.kind).toBe("GM");
    expect(JSON.stringify(gm.game)).not.toContain('"roleId"');
    const roles = new Map(players.map((p) => [p.name, p.roleId()]));
    expect([...roles.values()].sort()).toEqual([
      "knight",
      "seer",
      "villager",
      "villager",
      "werewolf",
    ]);

    for (const p of players) await p.ok({ type: "PLAYER_READY" });
    await gm.until((s) => s.publicView().rolesConfirmed?.confirmed === 5);
    // 全員そろったら 3 秒後に夜（P-37）。
    expect(gm.publicView().deadlineAt).not.toBeNull();
    await expireDeadline(roomId);
    await allIn(all, "NIGHT");

    // 初日の夜は全員ダミー（D-009 / D-013）。
    for (const p of players) expect(p.player().night?.task.kind).toBe("DUMMY");
    await playNight(players);
    await expireDeadline(roomId);
    await allIn(all, "NIGHT_RESOLUTION");
    expect(gm.publicView().dawn?.deaths).toEqual([]);
    const seer = players.find((p) => p.roleId() === "seer")!;
    expect(seer.player().privateResults).toHaveLength(1);
    for (const p of players.filter((q) => q !== seer))
      expect(p.player().privateResults).toEqual([]);

    await expireDeadline(roomId);
    await allIn(all, "DAY");
    expect(gm.publicView().dayEnd).toEqual({ agreed: 0, required: 3 });
    // 生存者の過半数（3 人）が賛成したら投票へ（D-033）。
    await players[0]!.ok({ type: "PLAYER_END_DAY", agree: true });
    await players[1]!.ok({ type: "PLAYER_END_DAY", agree: true });
    await gm.until((s) => s.publicView().dayEnd?.agreed === 2);
    await players[2]!.ok({ type: "PLAYER_END_DAY", agree: true });
    await allIn(all, "VOTING");

    const wolf = players.find((p) => p.roleId() === "werewolf")!;
    for (const p of players) {
      if (p === wolf) continue;
      await p.ok({ type: "PLAYER_VOTE", targetId: wolf.playerId });
    }
    // 投票中は誰が誰に投票したかを誰にも見せない（P-05 / P-41）。本人の投票と本人の結果だけが入る。
    for (const seat of all) {
      const view = { ...seat.game?.view } as Record<string, unknown>;
      delete view.ownVote;
      delete view.privateResults;
      expect(JSON.stringify(view)).not.toMatch(/"targetId":"[^"]+"/);
    }
    // 配役は毎回ランダムなので、投票した人（人狼以外）で確かめる。
    const voter = players.find((p) => p !== wolf)!;
    expect(voter.player().ownVote).toEqual({ targetId: wolf.playerId });
    expect(wolf.player().ownVote).toBeNull();

    await expireDeadline(roomId);
    await allIn(all, "VOTE_RESOLUTION");
    const outcome = gm.publicView().voteHistory.at(-1);
    expect(outcome?.result).toEqual({ type: "EXECUTED", playerId: wolf.playerId, byRandom: false });
    expect(outcome?.votes).toHaveLength(5);

    await expireDeadline(roomId);
    await allIn(all, "FINISHED");
    expect(gm.publicView().result?.winnerFactionId).toBe("village");
    expect(gm.publicView().revealedRoles?.[wolf.playerId!]).toBe("werewolf");
    expect(wolf.game?.kind).toBe("SPECTATOR");

    // D1: ルームの状態と、秘密を含まない監査ログ（P-44）。
    await eventually(async () => {
      const row = await env.DB.prepare(`SELECT status FROM rooms WHERE id = ?`)
        .bind(roomId)
        .first<{ status: string }>();
      return row?.status === "FINISHED" ? row : null;
    });
    const audits = await env.DB.prepare(
      `SELECT action, detail FROM audit_logs WHERE room_id = ? ORDER BY created_at`,
    )
      .bind(roomId)
      .all<{ action: string; detail: string | null }>();
    const actions = audits.results.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining(["GAME_STARTED", "PHASE_CHANGED", "GAME_FINISHED"]),
    );
    const auditText = JSON.stringify(audits.results);
    for (const role of ["seer", "knight", "werewolf", "villager"]) {
      expect(auditText).not.toContain(role);
    }

    // もう一度遊ぶ（D-033 / P-46）。
    const finishedVersion = gm.phaseVersion();
    await gm.ok({ type: "GM_COMMAND", command: { type: "REMATCH" } });
    for (const seat of all) {
      await seat.until((s) => s.game === null && s.snapshot?.room.phase === "LOBBY");
    }
    expect(gm.snapshot?.room.phaseVersion).toBe(finishedVersion + 1);
    expect(await storedGame(roomId)).toBeNull();
    await eventually(async () => {
      const row = await env.DB.prepare(`SELECT status FROM rooms WHERE id = ?`)
        .bind(roomId)
        .first<{ status: string }>();
      return row?.status === "OPEN" ? row : null;
    });
    // 前のゲームの版での操作は拒否される。
    const stale = await players[0]!.command(
      { type: "PLAYER_READY" },
      { phaseVersion: finishedVersion },
    );
    expect(stale).toMatchObject({ type: "ERROR", code: "STALE_PHASE_VERSION" });

    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn(all, "ROLE_ASSIGNMENT");
    expect(gm.phaseVersion()).toBe(finishedVersion + 2);
    closeAll(table);
  });
});

describe("commands (P-36)", () => {
  it("answers a resent command with the same result without applying it twice", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { gm, players } = table;
    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn([gm, ...players], "ROLE_ASSIGNMENT");
    const commandId = crypto.randomUUID();
    const first = await players[0]!.command({ type: "PLAYER_READY" }, { commandId });
    expect(first.type).toBe("ACK");
    const events = players[0]!.received.length;
    const again = await players[0]!.command({ type: "PLAYER_READY" }, { commandId });
    expect(again).toEqual(first);
    // 再送では何も起きない（新しいイベントが届かない）。
    await new Promise((r) => setTimeout(r, 100));
    players[0]!.drain();
    expect(players[0]!.received.length).toBe(events + 1);

    // 他人の commandId を使っても、その人の結果は見えない。
    const stolen = await players[1]!.command({ type: "PLAYER_READY" }, { commandId });
    expect(stolen).toMatchObject({ type: "ERROR", code: "BAD_REQUEST" });
    closeAll(table);
  });

  it("rejects commands with an old phase version and after the deadline", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { roomId, gm, players } = table;
    await startAndConfirm(gm, players);
    await expireDeadline(roomId);
    await allIn(players, "NIGHT");
    const nightVersion = players[0]!.phaseVersion();
    const old = await players[0]!.command(
      { type: "PLAYER_READY" },
      { phaseVersion: nightVersion - 1 },
    );
    expect(old).toMatchObject({ type: "ERROR", code: "STALE_PHASE_VERSION" });

    // 締切を過ぎてから届いた操作: 先に締切の処理が行われるので受け付けない（UNAS 第11章）。
    await expireDeadline(roomId, false);
    const late = await players[1]!.command(
      { type: "PLAYER_ACTION", action: { type: "DUMMY", answer: { type: "CONFIRM" } } },
      { phaseVersion: nightVersion },
    );
    expect(late).toMatchObject({ type: "ERROR", code: "STALE_PHASE_VERSION" });
    await allIn(players, "NIGHT_RESOLUTION");
    closeAll(table);
  });

  it("lets only the GM send GM commands, and only players send player commands", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { gm, players } = table;
    const byPlayer = await players[0]!.command({ type: "GM_COMMAND", command: { type: "START" } });
    expect(byPlayer).toMatchObject({ type: "ERROR", code: "FORBIDDEN" });
    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn([gm], "ROLE_ASSIGNMENT");
    const byGm = await gm.command({ type: "PLAYER_READY" });
    expect(byGm).toMatchObject({ type: "ERROR", code: "FORBIDDEN" });
    closeAll(table);
  });
});

describe("GM operations", () => {
  it("pauses and resumes, extending the deadline (P-03 / P-43)", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { roomId, gm, players } = table;
    await startAndConfirm(gm, players);
    await expireDeadline(roomId);
    await allIn(players, "NIGHT");
    await gm.ok({ type: "GM_COMMAND", command: { type: "PAUSE" } });
    await players[0]!.until((s) => s.publicView().paused);
    const paused = await players[0]!.command({
      type: "PLAYER_ACTION",
      action: { type: "DUMMY", answer: { type: "CONFIRM" } },
    });
    expect(paused).toMatchObject({ type: "ERROR", code: "GAME_PAUSED" });
    const deadline = players[0]!.publicView().deadlineAt!;
    await new Promise((r) => setTimeout(r, 30));
    await gm.ok({ type: "GM_COMMAND", command: { type: "RESUME" } });
    await players[0]!.until((s) => !s.publicView().paused);
    expect(players[0]!.publicView().deadlineAt!).toBeGreaterThan(deadline);
    closeAll(table);
  });

  it("moves to the night without waiting for everyone (P-40)", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { gm, players } = table;
    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn(players, "ROLE_ASSIGNMENT");
    await players[0]!.ok({ type: "PLAYER_READY" });
    await gm.ok({ type: "GM_COMMAND", command: { type: "FORCE_ADVANCE" } });
    await allIn([gm, ...players], "NIGHT");
    closeAll(table);
  });

  it("cancels the game and reveals the roles (P-13 / P-43)", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { roomId, gm, players } = table;
    await startAndConfirm(gm, players);
    await gm.ok({ type: "GM_COMMAND", command: { type: "CANCEL" } });
    await allIn([gm, ...players], "CANCELLED");
    expect(Object.keys(gm.publicView().revealedRoles ?? {})).toHaveLength(5);
    await eventually(async () => {
      const row = await env.DB.prepare(`SELECT status FROM rooms WHERE id = ?`)
        .bind(roomId)
        .first<{ status: string }>();
      return row?.status === "CANCELLED" ? row : null;
    });
    closeAll(table);
  });

  it("removes a player in the lobby and closes their connection (P-40)", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { roomId, gm, players } = table;
    const target = players[4]!;
    await gm.ok({
      type: "GM_COMMAND",
      command: { type: "REMOVE_PLAYER", playerId: target.playerId! },
    });
    const closed = await target.socket.waitClosed();
    expect(closed.code).toBe(4001);
    const me = await target.client.request(`/api/rooms/${roomId}/me`);
    expect(me.status).toBe(401);
    await players[0]!.until((s) =>
      s.received.some((m) => m.type === "EVENT" && m.event.eventType === "PLAYER_LEFT"),
    );
    // 4 人では FIXED_FIVE の配役（5 人）にならないので開始できない。
    const start = await gm.command({ type: "GM_COMMAND", command: { type: "START" } });
    expect(start).toMatchObject({ type: "ERROR", code: "VALIDATION_FAILED" });
    // 設定をおすすめ配役に戻せば開始できる。
    await gm.ok({
      type: "GM_COMMAND",
      command: { type: "UPDATE_SETTINGS", settings: FAST_SETTINGS },
    });
    await gm.ok({ type: "GM_COMMAND", command: { type: "START" } });
    await allIn(players.slice(0, 4), "ROLE_ASSIGNMENT");
    closeAll(table);
  });

  it("rejects unknown roles, keeps compositions being edited, and checks them at the start", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { gm } = table;
    const update = (composition: Record<string, number>) =>
      gm.command({
        type: "GM_COMMAND",
        command: { type: "UPDATE_SETTINGS", settings: { ...FAST_SETTINGS, composition } },
      });
    expect(await update({ wizard: 1, villager: 4 })).toMatchObject({
      type: "ERROR",
      code: "VALIDATION_FAILED",
    });
    // 1 人ずつ増減して作る途中の配役（恋人 1 人など）も保存できる。開始はできない。
    for (const composition of <Record<string, number>[]>[
      { werewolf: 1, lover: 1, villager: 3 },
      { villager: 5 },
      { werewolf: 3, villager: 2 },
    ]) {
      expect(await update(composition)).toMatchObject({ type: "ACK" });
      gm.drain();
      expect(gm.snapshot?.room.settings.composition).toEqual(composition);
      expect(await gm.command({ type: "GM_COMMAND", command: { type: "START" } })).toMatchObject({
        type: "ERROR",
        code: "VALIDATION_FAILED",
      });
    }
    expect(gm.phase()).toBe("LOBBY");
    closeAll(table);
  });
});

describe("the GM as a player (AUTO_GM / D-002 / P-39)", () => {
  it("joins from the GM device, sees the GM menu flag, and runs the game from the player socket", async () => {
    const gmClient = new TestClient();
    await gmClient.becomeGm();
    const { roomId } = await gmClient.createRoom();
    const joined = await gmClient.join(roomId, "ジーエム");
    expect(joined.status).toBe(201);
    const asPlayer = await gmClient.connect(roomId, "player");
    const snap = await asPlayer.hello();
    expect(snap.snapshot.you).toMatchObject({ kind: "PLAYER", isGm: true });
    const asGm = await gmClient.connect(roomId, "gm");
    const gmSnap = await asGm.hello();
    expect(gmSnap.snapshot.you).toMatchObject({ kind: "GM", playerId: joined.body.playerId });

    const others: TestClient[] = [];
    for (const name of ["ボブ", "キャロル", "デイブ"]) {
      const c = new TestClient();
      const r = await c.join(roomId, name);
      expect(r.status).toBe(201);
      others.push(c);
      const s = await c.connect(roomId);
      const os = await s.hello();
      expect(os.snapshot.you).toMatchObject({ kind: "PLAYER", isGm: false });
      s.close();
    }
    const phaseVersion = snap.snapshot.room.phaseVersion;
    const commandId = crypto.randomUUID();
    asPlayer.send({ type: "GM_COMMAND", commandId, phaseVersion, command: { type: "START" } });
    const reply = await asPlayer.next("ACK", (m) => m.commandId === commandId);
    expect(reply.commandId).toBe(commandId);
    const stored = await storedGame(roomId);
    expect(stored?.players).toHaveLength(4);
    asPlayer.close();
    asGm.close();
  });
});

describe("reconnecting during a game", () => {
  it("restores the game from the snapshot, with only the reconnecting player's secrets", async () => {
    const table = await setUpTable(FIVE, FIXED_FIVE);
    const { roomId, gm, players } = table;
    await startAndConfirm(gm, players);
    await expireDeadline(roomId);
    await allIn([gm, ...players], "NIGHT");

    // 通信が切れて、新しい接続でつながり直す（スナップショットから続きを表示する）。
    const lost = players[2]!;
    lost.socket.close();
    const back = new Seat(lost.name, lost.client, await lost.client.connect(roomId), lost.playerId);
    await back.hello();
    expect(back.phase()).toBe("NIGHT");
    expect(back.game?.kind).toBe("PLAYER");
    expect(back.player().self.roleId).toBe(lost.roleId());
    expect(back.player().night?.nightNumber).toBe(1);
    expect(JSON.stringify(back.game)).toBe(JSON.stringify(lost.game));

    // つながり直した接続で操作を続けられる。
    await expireDeadline(roomId);
    await back.until((s) => s.phase() === "NIGHT_RESOLUTION");
    await expireDeadline(roomId);
    await back.until((s) => s.phase() === "DAY");
    await back.ok({ type: "PLAYER_END_DAY", agree: true });
    await gm.until((s) => s.publicView().dayEnd?.agreed === 1);
    expect(back.player().ownDayEndRequest).toBe(true);
    back.socket.close();
    closeAll(table);
  });
});

describe("room creation (D-033 / P-47)", () => {
  it("does not start a room made with a GM mode that is not available yet", async () => {
    const table = await setUpTable(FIVE.slice(0, 3));
    // Phase 1 で作られた人間 GM のルームを再現する（今は API では作れない）。
    const stub = env.ROOM.getByName(table.roomId);
    await runInDurableObject(stub, (_instance, state) => {
      const room = state.storage.kv.get<Record<string, unknown>>("room");
      state.storage.kv.put("room", { ...room, gmMode: "HUMAN_GM" });
    });
    await evictDurableObject(stub);
    const reply = await table.gm.command({ type: "GM_COMMAND", command: { type: "START" } });
    expect(reply).toMatchObject({ type: "ERROR", code: "CONFLICT" });
    expect(await storedGame(table.roomId)).toBeNull();
    closeAll(table);
  });

  it("rejects GM modes that are not available yet", async () => {
    const gm = new TestClient();
    await gm.becomeGm();
    for (const gmMode of ["HUMAN_GM", "HYBRID_GM"]) {
      const r = await gm.request("/api/rooms", { method: "POST", body: { gmMode } });
      expect(r.status).toBe(400);
    }
    const created = await gm.json<{ roomId: string }>("/api/rooms", { method: "POST", body: {} });
    expect(created.status).toBe(201);
    const row = await env.DB.prepare(`SELECT gm_mode FROM rooms WHERE id = ?`)
      .bind(created.body.roomId)
      .first<{ gm_mode: string }>();
    expect(row?.gm_mode).toBe("AUTO_GM");
  });
});
