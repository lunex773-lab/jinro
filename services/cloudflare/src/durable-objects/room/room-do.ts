import { DurableObject } from "cloudflare:workers";
import { initialPhaseState } from "@werewolf-gm/game-engine";
import type {
  DomainError,
  PlayerPublicView,
  PresenceMessage,
  Result,
  RoomPublicView,
  RoomSnapshot,
  ServerEventPayloads,
  ServerEventType,
  ServerMessage,
  Viewer,
} from "@werewolf-gm/shared";
import {
  MAX_CLIENT_MESSAGE_LENGTH,
  WS_PING,
  WS_PONG,
  clientMessageSchema,
  err,
  ok,
  viewerStreamKey,
} from "@werewolf-gm/shared";
import { generateToken, hashToken, isWellFormedToken } from "../../security/crypto";
import type { OutboxMessage } from "./outbox";
import {
  MAX_OUTBOX_ATTEMPTS,
  OUTBOX_BATCH_SIZE,
  OUTBOX_RETRY_DELAY_MS,
  enqueue,
  toD1Statement,
} from "./outbox";
import { TIMER_KEYS, deleteTimer, dueTimers, putTimer, syncAlarm } from "./scheduler";
import { migrateSchema } from "./schema";
import type { Delivery } from "./streams";
import { appendEvent, eventsAfter, lastSequence } from "./streams";
import type { InitRoomParams, JoinResult, RoomRecord, ViewerAuth } from "./types";
import { INTERNAL_AUTH_HEADER } from "./types";

interface SocketAttachment {
  viewer: Viewer;
  streamKey: string;
}

interface PlayerRow extends Record<string, string | number> {
  player_id: string;
  display_name: string;
  joined_at: number;
}

/** 再接続時に返す差分イベントの上限。 */
const MAX_MISSED_EVENTS = 500;
/** 1 ルームあたりの参加試行の上限（1 分間）。 */
const JOIN_ATTEMPTS_PER_MINUTE = 30;
/** 1 接続あたりのメッセージ上限（10 秒間）。超えたら切断する。 */
const MESSAGES_PER_WINDOW = 40;
const MESSAGE_WINDOW_MS = 10_000;

/**
 * 1 ルーム = 1 Durable Object（v1.0.0 3.2）。
 * ルームの状態変更はすべてここで直列化し、DO Storage（SQLite）を正本とする。
 * WebSocket は Hibernation API で受け付け、接続中でもアイドル時は課金されないようにする（D-016）。
 */
export class RoomDurableObject extends DurableObject<Env> {
  private room: RoomRecord | null;
  private flushing = false;
  private readonly joinAttempts: number[] = [];
  private readonly messageWindows = new WeakMap<WebSocket, { start: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    migrateSchema(ctx.storage);
    this.room = ctx.storage.kv.get<RoomRecord>("room") ?? null;
    // 死活確認には DO を起こさずに自動応答する。
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(WS_PING, WS_PONG));
  }

  // ------------------------------------------------------------------ RPC（Worker から呼ぶ）

  init(params: InitRoomParams): Result<{ roomId: string }> {
    if (this.room !== null) {
      return this.room.roomId === params.roomId
        ? ok({ roomId: this.room.roomId })
        : err({ code: "CONFLICT", message: "room already initialized" });
    }
    const room: RoomRecord = {
      roomId: params.roomId,
      code: params.code,
      gmId: params.gmId,
      gmMode: params.gmMode,
      createdAt: params.now,
      phase: initialPhaseState({ now: params.now, eventId: crypto.randomUUID() }),
    };
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put("room", room);
      this.enqueueOutbox(
        {
          kind: "AUDIT",
          id: crypto.randomUUID(),
          roomId: room.roomId,
          actorKind: "GM",
          actorId: room.gmId,
          action: "ROOM_CREATED",
          detail: { gmMode: room.gmMode },
          createdAt: params.now,
        },
        params.now,
      );
    });
    this.room = room;
    this.afterCommit([]);
    return ok({ roomId: room.roomId });
  }

  async join(displayName: string, now: number): Promise<Result<JoinResult>> {
    const room = this.room;
    if (room === null) return err({ code: "NOT_FOUND", message: "room not found" });
    if (room.phase.phase !== "LOBBY") {
      return err({ code: "ROOM_NOT_JOINABLE", message: "game already started" });
    }
    if (!this.takeJoinAttempt(now)) {
      return err({ code: "RATE_LIMITED", message: "too many join attempts" });
    }

    const token = generateToken();
    const tokenHash = await hashToken(token);
    const playerId = crypto.randomUUID();
    const nameKey = displayName.normalize("NFKC").toLowerCase();

    // ハッシュ計算の await の間に別の参加が割り込みうるので、重複確認は同期トランザクション内で行う。
    let deliveries: Delivery[] = [];
    let taken = false;
    this.ctx.storage.transactionSync(() => {
      const exists = this.ctx.storage.sql
        .exec(`SELECT 1 FROM players WHERE display_name_key = ?`, nameKey)
        .toArray().length;
      if (exists > 0) {
        taken = true;
        return;
      }
      this.ctx.storage.sql.exec(
        `INSERT INTO players (player_id, display_name, display_name_key, token_hash, joined_at)
         VALUES (?, ?, ?, ?, ?)`,
        playerId,
        displayName,
        nameKey,
        tokenHash,
        now,
      );
      const player: PlayerPublicView = {
        playerId,
        displayName,
        joinedAt: now,
        connected: false,
      };
      deliveries = this.publish("PLAYER_JOINED", now, { player });
      this.enqueueOutbox(
        { kind: "PLAYER_JOINED", playerId, roomId: room.roomId, displayName, joinedAt: now },
        now,
      );
      this.enqueueOutbox(
        {
          kind: "AUDIT",
          id: crypto.randomUUID(),
          roomId: room.roomId,
          actorKind: "PLAYER",
          actorId: playerId,
          action: "PLAYER_JOINED",
          detail: null,
          createdAt: now,
        },
        now,
      );
    });
    if (taken) {
      return err({ code: "DISPLAY_NAME_TAKEN", message: "display name already used in this room" });
    }
    this.afterCommit(deliveries);
    return ok({ playerId, displayName, token });
  }

  /** 参加トークンで本人確認だけを行う（重複参加の判定用）。 */
  async whoAmI(token: string): Promise<Result<{ playerId: string; displayName: string }>> {
    const viewer = await this.resolveViewer({ kind: "PLAYER", token });
    if (!viewer.ok) return viewer;
    if (viewer.value.kind !== "PLAYER") return err({ code: "FORBIDDEN", message: "not a player" });
    const row = this.findPlayer(viewer.value.playerId);
    if (row === null) return err({ code: "UNAUTHORIZED", message: "unknown player" });
    return ok({ playerId: row.player_id, displayName: row.display_name });
  }

  async getSnapshot(auth: ViewerAuth, now: number): Promise<Result<RoomSnapshot>> {
    const viewer = await this.resolveViewer(auth);
    if (!viewer.ok) return viewer;
    return ok(this.snapshotFor(viewer.value, now));
  }

  async leave(token: string, now: number): Promise<Result<{ playerId: string }>> {
    const room = this.room;
    if (room === null) return err({ code: "NOT_FOUND", message: "room not found" });
    const viewer = await this.resolveViewer({ kind: "PLAYER", token });
    if (!viewer.ok) return viewer;
    if (viewer.value.kind !== "PLAYER") return err({ code: "FORBIDDEN", message: "not a player" });
    // ゲーム開始後の離脱は Phase 2 以降で扱う（切断として扱い、参加者からは外さない）。
    if (room.phase.phase !== "LOBBY") {
      return err({ code: "CONFLICT", message: "cannot leave after the game started" });
    }
    const playerId = viewer.value.playerId;
    let deliveries: Delivery[] = [];
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.sql.exec(`DELETE FROM players WHERE player_id = ?`, playerId);
      deliveries = this.publish("PLAYER_LEFT", now, { playerId });
      this.enqueueOutbox({ kind: "PLAYER_LEFT", playerId, leftAt: now }, now);
      this.enqueueOutbox(
        {
          kind: "AUDIT",
          id: crypto.randomUUID(),
          roomId: room.roomId,
          actorKind: "PLAYER",
          actorId: playerId,
          action: "PLAYER_LEFT",
          detail: null,
          createdAt: now,
        },
        now,
      );
    });
    this.afterCommit(deliveries);
    // 離脱した本人の接続は閉じる（トークンはもう使えない）。
    for (const ws of this.ctx.getWebSockets(viewerStreamKey(viewer.value))) {
      ws.close(4001, "left");
    }
    return ok({ playerId });
  }

  // ------------------------------------------------------------------ WebSocket

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/ws") return new Response("Not Found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    const auth = parseInternalAuth(request.headers.get(INTERNAL_AUTH_HEADER));
    if (auth === null) return errorResponse({ code: "UNAUTHORIZED", message: "no credentials" });
    const viewer = await this.resolveViewer(auth);
    if (!viewer.ok) return errorResponse(viewer.error);

    const streamKey = viewerStreamKey(viewer.value);
    const wasConnected = this.openSockets(streamKey).length > 0;
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server, [streamKey]);
    const attachment: SocketAttachment = { viewer: viewer.value, streamKey };
    server.serializeAttachment(attachment);
    if (!wasConnected && viewer.value.kind === "PLAYER") {
      this.broadcastPresence({
        type: "PRESENCE",
        eventType: "PLAYER_RECONNECTED",
        playerId: viewer.value.playerId,
      });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment === null) {
      ws.close(1011, "missing attachment");
      return;
    }
    if (!this.takeMessage(ws)) {
      ws.close(1008, "rate limited");
      return;
    }
    if (typeof message !== "string" || message.length > MAX_CLIENT_MESSAGE_LENGTH) {
      send(ws, { type: "ERROR", code: "BAD_REQUEST", message: "unsupported message" });
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(message);
    } catch {
      send(ws, { type: "ERROR", code: "BAD_REQUEST", message: "invalid JSON" });
      return;
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) {
      send(ws, { type: "ERROR", code: "VALIDATION_FAILED", message: "invalid message" });
      return;
    }
    // 参加者が離脱済みなら接続を閉じる。
    if (
      attachment.viewer.kind === "PLAYER" &&
      this.findPlayer(attachment.viewer.playerId) === null
    ) {
      ws.close(4001, "left");
      return;
    }
    switch (parsed.data.type) {
      case "HELLO": {
        const now = Date.now();
        send(ws, {
          type: "SNAPSHOT",
          snapshot: this.snapshotFor(attachment.viewer, now),
          missedEvents: eventsAfter(
            this.ctx.storage,
            attachment.streamKey,
            parsed.data.lastSequence,
            MAX_MISSED_EVENTS,
          ),
        });
        return;
      }
    }
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    this.handleSocketGone(ws, code, reason);
  }

  override webSocketError(ws: WebSocket): void {
    this.handleSocketGone(ws, 1011, "error");
  }

  // ------------------------------------------------------------------ Alarm

  override async alarm(): Promise<void> {
    const now = Date.now();
    for (const key of dueTimers(this.ctx.storage, now)) {
      if (key === TIMER_KEYS.outboxRetry) {
        await this.flushOutbox();
      } else {
        // 未知のタイマーは消して無限に鳴らないようにする。
        console.warn(JSON.stringify({ msg: "unknown timer", key }));
        deleteTimer(this.ctx.storage, key);
      }
    }
    await syncAlarm(this.ctx.storage);
  }

  // ------------------------------------------------------------------ 内部処理

  private async resolveViewer(auth: ViewerAuth): Promise<Result<Viewer>> {
    const room = this.room;
    if (room === null) return err({ code: "NOT_FOUND", message: "room not found" });
    if (auth.kind === "GM") {
      return auth.gmId === room.gmId
        ? ok({ kind: "GM", gmId: auth.gmId })
        : err({ code: "FORBIDDEN", message: "not the GM of this room" });
    }
    if (!isWellFormedToken(auth.token)) {
      return err({ code: "UNAUTHORIZED", message: "invalid token" });
    }
    const tokenHash = await hashToken(auth.token);
    const row = this.ctx.storage.sql
      .exec<{ player_id: string }>(`SELECT player_id FROM players WHERE token_hash = ?`, tokenHash)
      .toArray()[0];
    return row === undefined
      ? err({ code: "UNAUTHORIZED", message: "invalid token" })
      : ok({ kind: "PLAYER", playerId: row.player_id });
  }

  private findPlayer(playerId: string): PlayerRow | null {
    return (
      this.ctx.storage.sql
        .exec<PlayerRow>(
          `SELECT player_id, display_name, joined_at FROM players WHERE player_id = ?`,
          playerId,
        )
        .toArray()[0] ?? null
    );
  }

  private listPlayers(): PlayerRow[] {
    return this.ctx.storage.sql
      .exec<PlayerRow>(
        `SELECT player_id, display_name, joined_at FROM players ORDER BY joined_at, player_id`,
      )
      .toArray();
  }

  /** 受信者全員のストリームキー（GM と、参加中の全プレイヤー）。 */
  private allRecipients(): string[] {
    const room = this.requireRoom();
    return [
      viewerStreamKey({ kind: "GM", gmId: room.gmId }),
      ...this.listPlayers().map((p) => viewerStreamKey({ kind: "PLAYER", playerId: p.player_id })),
    ];
  }

  /**
   * 公開イベントを全員に配信する。秘密情報を含むイベントは、受信者ごとの projection を
   * 渡せる appendEvent を直接使う（Phase 2）。
   */
  private publish<K extends ServerEventType>(
    eventType: K,
    now: number,
    payload: ServerEventPayloads[K],
  ): Delivery[] {
    const room = this.requireRoom();
    return appendEvent(this.ctx.storage, {
      roomId: room.roomId,
      phaseVersion: room.phase.phaseVersion,
      now,
      eventType,
      recipients: this.allRecipients(),
      project: () => payload,
    });
  }

  private snapshotFor(viewer: Viewer, now: number): RoomSnapshot {
    const room = this.requireRoom();
    const roomView: RoomPublicView = {
      roomId: room.roomId,
      code: room.code,
      phase: room.phase.phase,
      phaseVersion: room.phase.phaseVersion,
      gmMode: room.gmMode,
      createdAt: room.createdAt,
      deadlineAt: room.phase.deadlineAt,
      paused: room.phase.pausedAt !== null,
    };
    const players: PlayerPublicView[] = this.listPlayers().map((p) => ({
      playerId: p.player_id,
      displayName: p.display_name,
      joinedAt: p.joined_at,
      connected:
        this.openSockets(viewerStreamKey({ kind: "PLAYER", playerId: p.player_id })).length > 0,
    }));
    let you: RoomSnapshot["you"];
    if (viewer.kind === "GM") {
      you = { kind: "GM", gmId: viewer.gmId };
    } else {
      const self = players.find((p) => p.playerId === viewer.playerId);
      you = { kind: "PLAYER", playerId: viewer.playerId, displayName: self?.displayName ?? "" };
    }
    return {
      you,
      room: roomView,
      players,
      lastSequence: lastSequence(this.ctx.storage, viewerStreamKey(viewer)),
      serverTime: now,
    };
  }

  private requireRoom(): RoomRecord {
    if (this.room === null) throw new Error("room not initialized");
    return this.room;
  }

  /** コミット後に配信し、D1 への書き出しを始める。 */
  private afterCommit(deliveries: Delivery[]): void {
    for (const d of deliveries) {
      for (const ws of this.openSockets(d.streamKey)) send(ws, { type: "EVENT", event: d.event });
    }
    void this.flushOutbox();
  }

  private enqueueOutbox(message: OutboxMessage, now: number): void {
    enqueue(this.ctx.storage, message, now);
    // 書き出しに失敗したときの再試行タイマー。成功したら flushOutbox が消す。
    putTimer(this.ctx.storage, TIMER_KEYS.outboxRetry, now + OUTBOX_RETRY_DELAY_MS);
  }

  private async flushOutbox(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      for (;;) {
        const rows = this.ctx.storage.sql
          .exec<{ id: number; payload: string; attempts: number }>(
            `SELECT id, payload, attempts FROM outbox ORDER BY id LIMIT ?`,
            OUTBOX_BATCH_SIZE,
          )
          .toArray();
        if (rows.length === 0) {
          deleteTimer(this.ctx.storage, TIMER_KEYS.outboxRetry);
          break;
        }
        const ids = rows.map((r) => r.id);
        try {
          await this.env.DB.batch(
            rows.map((r) => toD1Statement(this.env.DB, JSON.parse(r.payload) as OutboxMessage)),
          );
          this.ctx.storage.sql.exec(
            `DELETE FROM outbox WHERE id IN (${ids.map(() => "?").join(",")})`,
            ...ids,
          );
        } catch (error) {
          this.recordOutboxFailure(rows, error);
          putTimer(this.ctx.storage, TIMER_KEYS.outboxRetry, Date.now() + OUTBOX_RETRY_DELAY_MS);
          break;
        }
      }
    } finally {
      this.flushing = false;
      await syncAlarm(this.ctx.storage);
    }
  }

  private recordOutboxFailure(rows: { id: number; attempts: number }[], error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    for (const row of rows) {
      if (row.attempts + 1 >= MAX_OUTBOX_ATTEMPTS) {
        // payload は秘密情報を含まない設計だが、念のためログには id と種類だけを出す。
        console.error(
          JSON.stringify({ msg: "outbox message dropped", outboxId: row.id, error: message }),
        );
        this.ctx.storage.sql.exec(`DELETE FROM outbox WHERE id = ?`, row.id);
      } else {
        this.ctx.storage.sql.exec(`UPDATE outbox SET attempts = attempts + 1 WHERE id = ?`, row.id);
      }
    }
    console.warn(
      JSON.stringify({ msg: "outbox flush failed", count: rows.length, error: message }),
    );
  }

  private openSockets(streamKey: string): WebSocket[] {
    return this.ctx
      .getWebSockets(streamKey)
      .filter((ws) => ws.readyState === WebSocket.READY_STATE_OPEN);
  }

  private broadcastPresence(message: PresenceMessage, except?: WebSocket): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== except && ws.readyState === WebSocket.READY_STATE_OPEN) send(ws, message);
    }
  }

  private handleSocketGone(ws: WebSocket, code: number, reason: string): void {
    try {
      // 1005 / 1006 は送信できないコードなので通常終了で応答する。
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // すでに閉じている。
    }
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment === null || attachment.viewer.kind !== "PLAYER") return;
    const remaining = this.openSockets(attachment.streamKey).filter((s) => s !== ws);
    if (remaining.length === 0 && this.findPlayer(attachment.viewer.playerId) !== null) {
      this.broadcastPresence(
        {
          type: "PRESENCE",
          eventType: "PLAYER_DISCONNECTED",
          playerId: attachment.viewer.playerId,
        },
        ws,
      );
    }
  }

  private takeJoinAttempt(now: number): boolean {
    while (this.joinAttempts.length > 0 && (this.joinAttempts[0] ?? 0) <= now - 60_000) {
      this.joinAttempts.shift();
    }
    if (this.joinAttempts.length >= JOIN_ATTEMPTS_PER_MINUTE) return false;
    this.joinAttempts.push(now);
    return true;
  }

  private takeMessage(ws: WebSocket): boolean {
    const now = Date.now();
    const w = this.messageWindows.get(ws);
    if (w === undefined || now - w.start >= MESSAGE_WINDOW_MS) {
      this.messageWindows.set(ws, { start: now, count: 1 });
      return true;
    }
    w.count += 1;
    return w.count <= MESSAGES_PER_WINDOW;
  }
}

function send(ws: WebSocket, message: ServerMessage): void {
  try {
    ws.send(JSON.stringify(message));
  } catch {
    // 送信中に切断された。再接続時にスナップショットと差分で復元される。
  }
}

function parseInternalAuth(header: string | null): ViewerAuth | null {
  if (header === null) return null;
  try {
    const value = JSON.parse(header) as Partial<{ kind: string; gmId: string; token: string }>;
    if (value.kind === "GM" && typeof value.gmId === "string") {
      return { kind: "GM", gmId: value.gmId };
    }
    if (value.kind === "PLAYER" && typeof value.token === "string") {
      return { kind: "PLAYER", token: value.token };
    }
  } catch {
    // 不正な値。
  }
  return null;
}

function errorResponse(error: DomainError): Response {
  const status = error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : 401;
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
