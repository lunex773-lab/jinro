import { DurableObject } from "cloudflare:workers";
import type { EngineContext, GameCommand, GameState, PhaseState } from "@werewolf-gm/game-engine";
import {
  PRESET_RULESET,
  applyCommand,
  createGame,
  cryptoRandom,
  initialPhaseState,
  nextAutomaticStep,
  onlineGameSettings,
  resolveComposition,
  validateComposition,
} from "@werewolf-gm/game-engine";
import type {
  ClientCommandMessage,
  DomainError,
  PlayerPublicView,
  PresenceMessage,
  Result,
  RoomPublicView,
  RoomSettings,
  RoomSnapshot,
  ServerEventPayloads,
  ServerEventType,
  ServerMessage,
  Viewer,
} from "@werewolf-gm/shared";
import {
  DEFAULT_ROOM_SETTINGS,
  MAX_CLIENT_MESSAGE_LENGTH,
  WS_PING,
  WS_PONG,
  clientMessageSchema,
  err,
  isAvailableGmMode,
  isTerminalPhase,
  ok,
  viewerStreamKey,
} from "@werewolf-gm/shared";
import {
  generateRoomCode,
  generateToken,
  hashToken,
  isWellFormedToken,
} from "../../security/crypto";
import type { Actor, Operation } from "./game-commands";
import { toOperation } from "./game-commands";
import type { RenderedView } from "./game-views";
import {
  changedStreams,
  needsPadding,
  padFor,
  paddingTarget,
  renderAll,
  renderView,
} from "./game-views";
import type { OutboxMessage } from "./outbox";
import {
  MAX_OUTBOX_ATTEMPTS,
  OUTBOX_BATCH_SIZE,
  OUTBOX_RETRY_DELAY_MS,
  enqueue,
  toD1Statement,
} from "./outbox";
import { TIMER_KEYS, deleteTimer, dueTimers, putTimer, syncAlarm, timerDue } from "./scheduler";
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
  is_gm: number;
}

/** D1 の rooms.status（ゲームの状態から決める）。 */
type RoomStatus = "OPEN" | "IN_GAME" | "FINISHED" | "CANCELLED";

/** 1 回の処理（操作・Alarm）で変える内容。トランザクションの中で組み立てる。 */
interface Draft {
  room: RoomRecord;
  game: GameState | null;
  /** 監査ログ（秘密は入れない。P-44）。 */
  audits: {
    actorKind: "GM" | "PLAYER" | "SYSTEM";
    actorId: string | null;
    action: string;
    detail: Record<string, string | number | boolean | null> | null;
  }[];
  /** 画面情報以外のイベント（参加者の削除など）。 */
  deliveries: Delivery[];
  /** コミット後に接続を閉じるストリーム（削除された参加者）。 */
  closeStreams: string[];
}

/** 再接続時に返す差分イベントの上限。 */
const MAX_MISSED_EVENTS = 500;
/** 1 ルームあたりの参加試行の上限（1 分間）。 */
const JOIN_ATTEMPTS_PER_MINUTE = 30;
/** 1 接続あたりのメッセージ上限（10 秒間）。超えたら切断する。 */
const MESSAGES_PER_WINDOW = 40;
const MESSAGE_WINDOW_MS = 10_000;
/** 操作の再送判定のために結果を覚えておく時間。 */
const COMMAND_RETENTION_MS = 60 * 60 * 1000;
/** 1 回の処理で続けて行う自動進行の上限（無限に進まないための安全装置）。 */
const MAX_AUTOMATIC_STEPS = 20;
/** もう一度遊ぶときにルームコードを付け直す試行回数。 */
const MAX_CODE_ATTEMPTS = 5;

/**
 * 1 ルーム = 1 Durable Object（v1.0.0 3.2）。
 * ルームの状態変更はすべてここで直列化し、DO Storage（SQLite）を正本とする。
 * WebSocket は Hibernation API で受け付け、接続中でもアイドル時は課金されないようにする（D-016）。
 */
export class RoomDurableObject extends DurableObject<Env> {
  private room: RoomRecord | null;
  private game: GameState | null;
  private flushing = false;
  private readonly joinAttempts: number[] = [];
  private readonly messageWindows = new WeakMap<WebSocket, { start: number; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    migrateSchema(ctx.storage);
    const stored = ctx.storage.kv.get<RoomRecord>("room") ?? null;
    // Phase 1 で作ったルームには設定がないので初期値を入れる。
    this.room =
      stored === null ? null : { ...stored, settings: stored.settings ?? DEFAULT_ROOM_SETTINGS };
    this.game = ctx.storage.kv.get<GameState>("game") ?? null;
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
      settings: DEFAULT_ROOM_SETTINGS,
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

  /**
   * 参加。gmId は Worker が検証した GM トークンの持ち主（なければ null）。
   * ルームの GM 本人なら GM として参加した印を付ける（AUTO_GM のときだけ。D-002 / P-39）。
   */
  async join(
    displayName: string,
    now: number,
    gmId: string | null = null,
  ): Promise<Result<JoinResult>> {
    const room = this.room;
    if (room === null) return err({ code: "NOT_FOUND", message: "room not found" });
    if (this.currentPhase().phase !== "LOBBY") {
      return err({ code: "ROOM_NOT_JOINABLE", message: "game already started" });
    }
    const isGm = gmId !== null && gmId === room.gmId;
    if (isGm && room.gmMode !== "AUTO_GM") {
      return err({ code: "FORBIDDEN", message: "the GM cannot play in this mode" });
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
    // トランザクションの中で決まる失敗の理由（クロージャ内の代入なので入れ物に入れる）。
    const outcome: { failure: DomainError | null } = { failure: null };
    this.ctx.storage.transactionSync(() => {
      if (this.currentPhase().phase !== "LOBBY") {
        outcome.failure = { code: "ROOM_NOT_JOINABLE", message: "game already started" };
        return;
      }
      const exists = this.ctx.storage.sql
        .exec(`SELECT 1 FROM players WHERE display_name_key = ?`, nameKey)
        .toArray().length;
      if (exists > 0) {
        outcome.failure = {
          code: "DISPLAY_NAME_TAKEN",
          message: "display name already used in this room",
        };
        return;
      }
      if (isGm && this.gmPlayerId() !== null) {
        outcome.failure = { code: "CONFLICT", message: "the GM has already joined" };
        return;
      }
      this.ctx.storage.sql.exec(
        `INSERT INTO players (player_id, display_name, display_name_key, token_hash, joined_at, is_gm)
         VALUES (?, ?, ?, ?, ?, ?)`,
        playerId,
        displayName,
        nameKey,
        tokenHash,
        now,
        isGm ? 1 : 0,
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
          detail: isGm ? { asGm: true } : null,
          createdAt: now,
        },
        now,
      );
    });
    if (outcome.failure !== null) return err(outcome.failure);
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
    // ゲーム中の離脱はできない（切断として扱い、参加者からは外さない）。
    if (this.currentPhase().phase !== "LOBBY") {
      return err({ code: "CONFLICT", message: "cannot leave after the game started" });
    }
    const playerId = viewer.value.playerId;
    let deliveries: Delivery[] = [];
    this.ctx.storage.transactionSync(() => {
      deliveries = this.removePlayer(playerId, now, "PLAYER_LEFT", {
        kind: "PLAYER",
        id: playerId,
      });
    });
    this.afterCommit(deliveries);
    // 離脱した本人の接続は閉じる（トークンはもう使えない）。
    this.closeStream(viewerStreamKey(viewer.value), "left");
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

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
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
    // 参加者が離脱済み（削除済み）なら接続を閉じる。
    if (
      attachment.viewer.kind === "PLAYER" &&
      this.findPlayer(attachment.viewer.playerId) === null
    ) {
      ws.close(4001, "left");
      return;
    }
    const data = parsed.data;
    if (data.type === "HELLO") {
      const now = Date.now();
      send(ws, {
        type: "SNAPSHOT",
        snapshot: this.snapshotFor(attachment.viewer, now),
        missedEvents: eventsAfter(
          this.ctx.storage,
          attachment.streamKey,
          data.lastSequence,
          MAX_MISSED_EVENTS,
        ),
      });
      return;
    }
    await this.handleCommand(ws, attachment, data);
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
      } else if (key === TIMER_KEYS.gameProgress) {
        // 締切・発表の表示時間が来た。状態から次の操作を決め直して進める（P-37）。
        const outcome = this.transact(now, null, () => ok(undefined));
        this.afterCommit(outcome.deliveries);
      } else {
        // 未知のタイマーは消して無限に鳴らないようにする。
        console.warn(JSON.stringify({ msg: "unknown timer", key }));
        deleteTimer(this.ctx.storage, key);
      }
    }
    await syncAlarm(this.ctx.storage);
  }

  // ------------------------------------------------------------------ 操作（P-36）

  private async handleCommand(
    ws: WebSocket,
    attachment: SocketAttachment,
    message: ClientCommandMessage,
  ): Promise<void> {
    const { commandId } = message;
    // 同じ操作の再送なら、処理し直さずに前回の結果を返す。
    const prior = this.ctx.storage.sql
      .exec<{ stream_key: string; response: string }>(
        `SELECT stream_key, response FROM commands WHERE command_id = ?`,
        commandId,
      )
      .toArray()[0];
    if (prior !== undefined) {
      if (prior.stream_key === attachment.streamKey) {
        sendRaw(ws, prior.response);
      } else {
        send(ws, { type: "ERROR", code: "BAD_REQUEST", message: "duplicate commandId", commandId });
      }
      return;
    }

    const actor = this.actorFor(attachment.viewer);
    if (actor === null) {
      ws.close(4001, "left");
      return;
    }
    const operation = toOperation(actor, message);
    // もう一度遊ぶ: ルームコードが別のルームに使われていないかを先に D1 で確かめる（P-46）。
    const rematchCode =
      operation.ok && operation.value.kind === "REMATCH" ? await this.codeForRematch() : null;

    const now = Date.now();
    const outcome = this.transact(now, { commandId, streamKey: attachment.streamKey }, (draft) => {
      if (!operation.ok) return operation;
      if (message.phaseVersion !== this.phaseOf(draft).phaseVersion) {
        return err({
          code: "STALE_PHASE_VERSION",
          message: `expected phaseVersion ${message.phaseVersion}, current ${this.phaseOf(draft).phaseVersion}`,
        });
      }
      return this.runOperation(draft, actor, operation.value, now, rematchCode);
    });
    this.afterCommit(outcome.deliveries);
    if (outcome.response !== null) sendRaw(ws, outcome.response);
    for (const streamKey of outcome.closeStreams) this.closeStream(streamKey, "removed");
  }

  private runOperation(
    draft: Draft,
    actor: Actor,
    operation: Operation,
    now: number,
    rematchCode: string | null,
  ): Result<void> {
    const actorAudit = auditActor(actor, draft.room.gmId);
    switch (operation.kind) {
      case "ENGINE": {
        if (draft.game === null) return err({ code: "CONFLICT", message: "no game in progress" });
        const applied = this.applyEngine(draft, operation.command, now);
        if (!applied.ok) return applied;
        if (operation.audit !== null) {
          draft.audits.push({ ...actorAudit, action: operation.audit, detail: null });
        }
        return ok(undefined);
      }
      case "UPDATE_SETTINGS": {
        if (draft.game !== null) {
          return err({ code: "CONFLICT", message: "settings can be changed only in the lobby" });
        }
        const problem = settingsProblem(operation.settings);
        if (problem !== null) return err({ code: "VALIDATION_FAILED", message: problem });
        draft.room = { ...draft.room, settings: operation.settings };
        return ok(undefined);
      }
      case "REMOVE_PLAYER": {
        if (draft.game !== null) {
          return err({ code: "CONFLICT", message: "players can be removed only in the lobby" });
        }
        if (this.findPlayer(operation.playerId) === null) {
          return err({ code: "NOT_FOUND", message: "unknown player" });
        }
        draft.deliveries.push(
          ...this.removePlayer(operation.playerId, now, "PLAYER_REMOVED", {
            kind: actorAudit.actorKind === "GM" ? "GM" : "PLAYER",
            id: actorAudit.actorId,
          }),
        );
        draft.closeStreams.push(viewerStreamKey({ kind: "PLAYER", playerId: operation.playerId }));
        return ok(undefined);
      }
      case "START":
        return this.startGame(draft, actorAudit, now);
      case "REMATCH": {
        const game = draft.game;
        if (game === null || !isTerminalPhase(game.phase.phase)) {
          return err({ code: "CONFLICT", message: "the game is not over" });
        }
        // 版の番号は前のゲームの続きにする（前のゲームへの古い操作を確実に拒否する）。
        draft.room = {
          ...draft.room,
          code: rematchCode ?? draft.room.code,
          phase: {
            ...initialPhaseState({ now, eventId: crypto.randomUUID() }),
            phaseVersion: game.phase.phaseVersion + 1,
            transitionReason: "REMATCH",
          },
        };
        draft.game = null;
        draft.audits.push({ ...actorAudit, action: "GAME_REMATCH", detail: null });
        return ok(undefined);
      }
    }
  }

  private startGame(
    draft: Draft,
    actorAudit: Pick<Draft["audits"][number], "actorKind" | "actorId">,
    now: number,
  ): Result<void> {
    if (draft.game !== null)
      return err({ code: "CONFLICT", message: "the game has already started" });
    if (!isAvailableGmMode(draft.room.gmMode)) {
      return err({ code: "CONFLICT", message: "this GM mode is not available yet" });
    }
    const players = this.listPlayers();
    const counts = resolveComposition(draft.room.settings, players.length);
    if (counts === null) return err({ code: "VALIDATION_FAILED", message: "too few players" });
    const created = createGame(
      {
        players: players.map((p) => ({ id: p.player_id, name: p.display_name })),
        counts,
        settings: onlineGameSettings(draft.room.settings),
        lobbyPhaseVersion: draft.room.phase.phaseVersion,
      },
      engineContext(now),
    );
    if (!created.ok) return created;
    draft.game = created.value;
    draft.audits.push({
      ...actorAudit,
      action: "GAME_STARTED",
      detail: { playerCount: players.length },
    });
    return ok(undefined);
  }

  /** エンジンの操作を適用し、フェーズが変わったら監査ログに残す。 */
  private applyEngine(draft: Draft, command: GameCommand, now: number): Result<void> {
    const before = draft.game;
    if (before === null) return err({ code: "CONFLICT", message: "no game in progress" });
    const result = applyCommand(before, command, engineContext(now));
    if (!result.ok) return result;
    const after = result.value;
    if (after.phase.phaseVersion !== before.phase.phaseVersion) {
      draft.audits.push({
        actorKind: "SYSTEM",
        actorId: null,
        action: "PHASE_CHANGED",
        detail: {
          phase: after.phase.phase,
          phaseVersion: after.phase.phaseVersion,
          reason: after.phase.transitionReason,
        },
      });
      if (after.phase.phase === "FINISHED") {
        draft.audits.push({
          actorKind: "SYSTEM",
          actorId: null,
          action: "GAME_FINISHED",
          detail: { winnerFactionId: after.result?.winnerFactionId ?? null },
        });
      }
    }
    draft.game = after;
    return ok(undefined);
  }

  /** 締切を過ぎた自動進行を済ませる（AUTO_GM。P-37）。操作の前後と Alarm で呼ぶ。 */
  private catchUp(draft: Draft, now: number): void {
    if (draft.room.gmMode !== "AUTO_GM") return;
    for (let i = 0; i < MAX_AUTOMATIC_STEPS; i++) {
      const game = draft.game;
      if (game === null) return;
      const step = nextAutomaticStep(game);
      if (step === null || step.dueAt > now) return;
      const applied = this.applyEngine(draft, step.command, now);
      if (!applied.ok) {
        console.error(
          JSON.stringify({
            msg: "automatic step failed",
            command: step.command.type,
            code: applied.error.code,
          }),
        );
        return;
      }
    }
  }

  /**
   * 状態を変える処理を 1 つのトランザクションで行う。
   * 自動進行の追いつき → 処理 → 自動進行の追いつき → 保存 → 配信イベント・監査ログ・タイマー。
   * 処理が失敗しても、追いつきの分（締切の処理）は保存する。
   */
  private transact(
    now: number,
    command: { commandId: string; streamKey: string } | null,
    body: (draft: Draft) => Result<void>,
  ): {
    result: Result<void>;
    deliveries: Delivery[];
    closeStreams: string[];
    response: string | null;
  } {
    let outcome: {
      result: Result<void>;
      deliveries: Delivery[];
      closeStreams: string[];
      response: string | null;
    } = {
      result: ok(undefined),
      deliveries: [],
      closeStreams: [],
      response: null,
    };
    this.ctx.storage.transactionSync(() => {
      const room = this.requireRoom();
      const beforeGame = this.game;
      const beforeViews = renderAll(beforeGame, this.allViewers(room));
      const beforeStatus = statusOf(beforeGame);
      const draft: Draft = { room, game: beforeGame, audits: [], deliveries: [], closeStreams: [] };

      this.catchUp(draft, now);
      const result = body(draft);
      this.catchUp(draft, now);

      // 保存。
      if (draft.game !== beforeGame) {
        if (draft.game === null) this.ctx.storage.kv.delete("game");
        else this.ctx.storage.kv.put("game", draft.game);
      }
      const roomChanged = draft.room !== room;
      if (roomChanged) this.ctx.storage.kv.put("room", draft.room);
      this.room = draft.room;
      this.game = draft.game;

      // 配信。画面情報は変わった人にだけ送る（P-35）。夜と夜明けは長さをそろえる（P-42）。
      const deliveries = [...draft.deliveries];
      const afterStatus = statusOf(draft.game);
      if (roomChanged || afterStatus !== beforeStatus) {
        deliveries.push(...this.publish("ROOM_UPDATED", now, { room: this.roomView() }));
      }
      const afterViews = renderAll(draft.game, this.allViewers(draft.room));
      deliveries.push(...this.publishViews(beforeViews, afterViews, now));

      // 監査ログと D1 のルームの状態（P-44）。
      for (const audit of draft.audits) {
        this.enqueueOutbox(
          {
            kind: "AUDIT",
            id: crypto.randomUUID(),
            roomId: draft.room.roomId,
            ...audit,
            createdAt: now,
          },
          now,
        );
      }
      if (afterStatus !== beforeStatus || draft.room.code !== room.code) {
        this.enqueueOutbox(
          {
            kind: "ROOM_STATUS",
            roomId: draft.room.roomId,
            status: afterStatus,
            code: draft.room.code,
            updatedAt: now,
          },
          now,
        );
      }

      // 次の自動進行のタイマー。
      const next =
        draft.game !== null && draft.room.gmMode === "AUTO_GM"
          ? nextAutomaticStep(draft.game)
          : null;
      const scheduled = timerDue(this.ctx.storage, TIMER_KEYS.gameProgress);
      if (next === null) {
        if (scheduled !== null) deleteTimer(this.ctx.storage, TIMER_KEYS.gameProgress);
      } else if (scheduled !== next.dueAt) {
        putTimer(this.ctx.storage, TIMER_KEYS.gameProgress, next.dueAt);
      }

      // 操作の結果（再送のために覚えておく）。
      let response: string | null = null;
      if (command !== null) {
        const message: ServerMessage = result.ok
          ? { type: "ACK", commandId: command.commandId }
          : {
              type: "ERROR",
              code: result.error.code,
              message: result.error.message,
              commandId: command.commandId,
            };
        response = JSON.stringify(message);
        this.ctx.storage.sql.exec(
          `DELETE FROM commands WHERE created_at < ?`,
          now - COMMAND_RETENTION_MS,
        );
        this.ctx.storage.sql.exec(
          `INSERT INTO commands (command_id, stream_key, response, created_at) VALUES (?, ?, ?, ?)`,
          command.commandId,
          command.streamKey,
          response,
          now,
        );
      }
      outcome = { result, deliveries, closeStreams: draft.closeStreams, response };
    });
    return outcome;
  }

  private publishViews(
    before: ReadonlyMap<string, RenderedView>,
    after: ReadonlyMap<string, RenderedView>,
    now: number,
  ): Delivery[] {
    const changed = changedStreams(before, after);
    if (changed.length === 0) return [];
    const target = needsPadding(this.game) ? paddingTarget(after) : null;
    return appendEvent(this.ctx.storage, {
      roomId: this.requireRoom().roomId,
      phaseVersion: this.currentPhase().phaseVersion,
      now,
      eventType: "GAME_UPDATED",
      recipients: changed,
      keepLatestOnly: true,
      project: (streamKey) => {
        const view = after.get(streamKey);
        if (view === undefined) return null;
        return target === null
          ? { game: view.value }
          : { game: view.value, pad: padFor(view, target) };
      },
    });
  }

  /** 参加者を消す（退出・GM による削除）。トランザクションの中で呼ぶ。 */
  private removePlayer(
    playerId: string,
    now: number,
    action: "PLAYER_LEFT" | "PLAYER_REMOVED",
    actor: { kind: "GM" | "PLAYER"; id: string | null },
  ): Delivery[] {
    const room = this.requireRoom();
    this.ctx.storage.sql.exec(`DELETE FROM players WHERE player_id = ?`, playerId);
    const deliveries = this.publish("PLAYER_LEFT", now, { playerId });
    this.enqueueOutbox({ kind: "PLAYER_LEFT", playerId, leftAt: now }, now);
    this.enqueueOutbox(
      {
        kind: "AUDIT",
        id: crypto.randomUUID(),
        roomId: room.roomId,
        actorKind: actor.kind,
        actorId: actor.id,
        action,
        detail: action === "PLAYER_REMOVED" ? { playerId } : null,
        createdAt: now,
      },
      now,
    );
    return deliveries;
  }

  /** もう一度遊ぶときのルームコード。別のルームに使われていたら付け直す（P-46）。 */
  private async codeForRematch(): Promise<string | null> {
    const room = this.requireRoom();
    const inUse = async (code: string) =>
      (await this.env.DB.prepare(
        `SELECT 1 AS one FROM rooms WHERE code = ? AND status IN ('OPEN', 'IN_GAME') AND id <> ?`,
      )
        .bind(code, room.roomId)
        .first()) !== null;
    try {
      if (!(await inUse(room.code))) return room.code;
      for (let i = 0; i < MAX_CODE_ATTEMPTS; i++) {
        const candidate = generateRoomCode();
        if (!(await inUse(candidate))) return candidate;
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          msg: "room code check failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    // 確かめられなかったときは今のコードのまま（D1 の更新は書き出しの再試行に任せる）。
    return room.code;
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

  private actorFor(viewer: Viewer): Actor | null {
    if (viewer.kind === "GM") return { kind: "GM" };
    const row = this.findPlayer(viewer.playerId);
    return row === null ? null : { kind: "PLAYER", playerId: row.player_id, isGm: row.is_gm === 1 };
  }

  private findPlayer(playerId: string): PlayerRow | null {
    return (
      this.ctx.storage.sql
        .exec<PlayerRow>(
          `SELECT player_id, display_name, joined_at, is_gm FROM players WHERE player_id = ?`,
          playerId,
        )
        .toArray()[0] ?? null
    );
  }

  private listPlayers(): PlayerRow[] {
    return this.ctx.storage.sql
      .exec<PlayerRow>(
        `SELECT player_id, display_name, joined_at, is_gm FROM players ORDER BY joined_at, player_id`,
      )
      .toArray();
  }

  private gmPlayerId(): string | null {
    return (
      this.ctx.storage.sql
        .exec<{ player_id: string }>(`SELECT player_id FROM players WHERE is_gm = 1`)
        .toArray()[0]?.player_id ?? null
    );
  }

  /** 受信者全員（GM と、参加中の全プレイヤー）。 */
  private allViewers(room: RoomRecord): Viewer[] {
    return [
      { kind: "GM", gmId: room.gmId },
      ...this.listPlayers().map((p): Viewer => ({ kind: "PLAYER", playerId: p.player_id })),
    ];
  }

  /** 今のフェーズ（ゲーム中・終了後はゲームのフェーズ、ロビーではルームのフェーズ）。 */
  private currentPhase(): PhaseState {
    return this.game?.phase ?? this.requireRoom().phase;
  }

  private phaseOf(draft: Draft): PhaseState {
    return draft.game?.phase ?? draft.room.phase;
  }

  /**
   * 公開イベントを全員に配信する。画面情報（秘密を含みうるもの）は publishViews で
   * 受信者ごとに投影して送る。
   */
  private publish<K extends ServerEventType>(
    eventType: K,
    now: number,
    payload: ServerEventPayloads[K],
  ): Delivery[] {
    const room = this.requireRoom();
    return appendEvent(this.ctx.storage, {
      roomId: room.roomId,
      phaseVersion: this.currentPhase().phaseVersion,
      now,
      eventType,
      recipients: this.allViewers(room).map(viewerStreamKey),
      project: () => payload,
    });
  }

  private roomView(): RoomPublicView {
    const room = this.requireRoom();
    const phase = this.currentPhase();
    return {
      roomId: room.roomId,
      code: room.code,
      phase: phase.phase,
      phaseVersion: phase.phaseVersion,
      gmMode: room.gmMode,
      createdAt: room.createdAt,
      deadlineAt: phase.deadlineAt,
      paused: phase.pausedAt !== null,
      settings: room.settings,
    };
  }

  private snapshotFor(viewer: Viewer, now: number): RoomSnapshot {
    const rows = this.listPlayers();
    const players: PlayerPublicView[] = rows.map((p) => ({
      playerId: p.player_id,
      displayName: p.display_name,
      joinedAt: p.joined_at,
      connected:
        this.openSockets(viewerStreamKey({ kind: "PLAYER", playerId: p.player_id })).length > 0,
    }));
    let you: RoomSnapshot["you"];
    if (viewer.kind === "GM") {
      you = {
        kind: "GM",
        gmId: viewer.gmId,
        playerId: rows.find((p) => p.is_gm === 1)?.player_id ?? null,
      };
    } else {
      const self = rows.find((p) => p.player_id === viewer.playerId);
      you = {
        kind: "PLAYER",
        playerId: viewer.playerId,
        displayName: self?.display_name ?? "",
        isGm: self?.is_gm === 1,
      };
    }
    return {
      you,
      room: this.roomView(),
      players,
      game: renderView(this.game, viewer).value,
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

  private closeStream(streamKey: string, reason: string): void {
    for (const ws of this.ctx.getWebSockets(streamKey)) ws.close(4001, reason);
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

function engineContext(now: number): EngineContext {
  return { now, random: cryptoRandom(), newId: () => crypto.randomUUID() };
}

function statusOf(game: GameState | null): RoomStatus {
  if (game === null) return "OPEN";
  if (game.phase.phase === "FINISHED") return "FINISHED";
  if (game.phase.phase === "CANCELLED") return "CANCELLED";
  return "IN_GAME";
}

function auditActor(actor: Actor, gmId: string): { actorKind: "GM" | "PLAYER"; actorId: string } {
  return actor.kind === "GM"
    ? { actorKind: "GM", actorId: gmId }
    : { actorKind: "PLAYER", actorId: actor.playerId };
}

/** 設定の中身の確認（形は Zod で確認済み）。配役の役職がルールセットにあること。 */
function settingsProblem(settings: RoomSettings): string | null {
  if (settings.composition === null) return null;
  const known = new Set(PRESET_RULESET.roles.map((r) => r.id));
  const unknown = Object.keys(settings.composition).filter((id) => !known.has(id));
  if (unknown.length > 0) return "unknown role";
  const total = Object.values(settings.composition).reduce((a, b) => a + b, 0);
  // 人数との一致は開始時に確かめる（参加者が増減するため）。ここでは配役単体で組めるかだけを見る。
  const issues = validateComposition(PRESET_RULESET, total, settings.composition);
  return issues.length > 0 ? `invalid composition: ${issues.map((i) => i.code).join(", ")}` : null;
}

function send(ws: WebSocket, message: ServerMessage): void {
  sendRaw(ws, JSON.stringify(message));
}

function sendRaw(ws: WebSocket, text: string): void {
  try {
    ws.send(text);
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
