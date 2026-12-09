import {
  candidatesInSdp,
  describeCandidate,
  summarizeCandidates,
  summarizeRtt,
} from "./diagnostics";
import {
  acceptAnswerSdp,
  createAnswerSdp,
  createOfferSdp,
  newPeerConnection,
  selectedRoute,
} from "./peer";
import { parseTestMessage, serializeTestMessage, type TestMessage } from "./protocol";
import {
  peerLabel,
  type LogEntry,
  type PeerPhase,
  type PeerSnapshot,
  type TestRole,
  type TestSnapshot,
  type WakeLockStatus,
} from "./report";
import { decodeSignal, encodeSignal, newSignalSession, SignalCodeError } from "./signal-code";

/**
 * 接続テスト（Phase 3 の最初の工程）の進行。
 *
 * ホストはゲストごとに接続を作り、QR コードを読み合ってつなぐ。つながったら定期的に ping を送り、
 * 往復時間・応答の有無・画面ロックなどの出来事を記録する。結果は画面に出し、テキストで共有できる。
 * ゲームの情報は扱わない（届いたメッセージは形を確かめ、文字として表示するだけ）。
 */

export const PING_INTERVAL_MS = 2000;
export const PING_TIMEOUT_MS = 5000;
export const SILENT_AFTER_MS = 6000;
const ROUTE_REFRESH_MS = 2000;
const RTT_SAMPLES = 60;
const LOG_LIMIT = 300;

interface PeerRecord {
  slot: number;
  attempt: number;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  disposed: boolean;
  phase: PeerPhase;
  code: string | null;
  localCandidates: string;
  remoteCandidates: string;
  route: string | null;
  connectStartedAt: number | null;
  connectMs: number | null;
  rttSamples: number[];
  outstanding: Map<number, number>;
  lastPingAt: number;
  lastHeardAt: number | null;
  silent: boolean;
  pingsSent: number;
  pongsReceived: number;
  lost: number;
  messagesIn: number;
  messagesOut: number;
  lastMessage: string | null;
  remoteDevice: string | null;
  error: string | null;
}

export interface ConnectionTestDeps {
  now: () => number;
  random: () => number;
  /** 自分の端末の大まかな名前（相手に知らせる）。 */
  device: string;
}

function errorText(error: unknown): string {
  if (error instanceof SignalCodeError) return error.message;
  if (error instanceof DOMException) return `${error.name}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

export class ConnectionTest {
  private readonly startedAt: number;
  private readonly session: string;
  private role: TestRole | null = null;
  private readonly peers = new Map<number, PeerRecord>();
  private nextSlot = 1;
  private pingSequence = 0;
  private textSequence = 0;
  private log: LogEntry[] = [];
  private wakeLock: WakeLockStatus;
  private wakeLockWanted = false;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private readonly listeners = new Set<() => void>();
  private snapshot: TestSnapshot;
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastRouteRefresh = 0;
  private running = false;
  private readonly cleanups: (() => void)[] = [];

  /** 作るだけでは何も始めない（タイマーや監視は start で始める）。 */
  constructor(private readonly deps: ConnectionTestDeps) {
    this.startedAt = deps.now();
    this.session = newSignalSession(deps.random);
    this.wakeLock = "wakeLock" in navigator ? "OFF" : "UNSUPPORTED";
    this.log = [{ at: 0, text: `テスト開始（${deps.device}）` }];
    this.snapshot = this.buildSnapshot();
  }

  // ------------------------------------------------------------ 画面とのやり取り

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): TestSnapshot => this.snapshot;

  chooseRole(role: TestRole): void {
    if (this.role !== null) return;
    this.role = role;
    this.addLog(role === "HOST" ? "ホストになった" : "ゲストになった");
  }

  /** 画面側の出来事（カメラの開始・失敗など）を記録に残す。 */
  note(text: string): void {
    this.addLog(text);
  }

  /** 定期処理（ping・経路の確認）と、画面の出来事の記録を始める。 */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.tick(), 1000);
    this.watchPage();
  }

  /** すべての接続を閉じ、定期処理と監視を止める。 */
  dispose(): void {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    for (const record of this.peers.values()) this.closeRecord(record);
    this.peers.clear();
    const sentinel = this.wakeLockSentinel;
    this.wakeLockSentinel = null;
    this.wakeLockWanted = false;
    if (this.wakeLock === "ON") this.wakeLock = "OFF";
    void sentinel?.release().catch(() => undefined);
    this.emit();
  }

  // ------------------------------------------------------------ ホスト

  /** ゲストを 1 人追加し、そのゲスト用の QR を作る。 */
  async addGuest(): Promise<void> {
    if (this.role !== "HOST") return;
    const slot = this.nextSlot;
    this.nextSlot += 1;
    await this.prepareOffer(slot, 1);
  }

  /** つながらなかった・切れたゲストを、新しい QR でつなぎ直す。 */
  async retryGuest(slot: number): Promise<void> {
    const old = this.peers.get(slot);
    if (this.role !== "HOST" || old === undefined) return;
    this.closeRecord(old);
    await this.prepareOffer(slot, old.attempt + 1);
  }

  /** ゲストの画面の QR を読み取った。うまくいかなければ理由を返す。 */
  async acceptAnswer(text: string): Promise<string | null> {
    if (this.role !== "HOST") return "ホストの画面で読み取ってください。";
    let envelope;
    try {
      envelope = await decodeSignal(text);
    } catch (error) {
      return errorText(error);
    }
    if (envelope.kind !== "ANSWER") return "ゲストの画面に出ている QR を読んでください。";
    if (envelope.session !== this.session) return "別のホストあての QR です。";
    const record = this.peers.get(envelope.slot);
    if (record === undefined) return "この番号のゲストはいません。";
    if (record.phase !== "SHOWING_CODE")
      return `${peerLabel(this.role, record.slot)} はすでに読み取り済みです。`;
    record.remoteCandidates = summarizeCandidates(candidatesInSdp(envelope.sdp));
    record.phase = "CONNECTING";
    record.connectStartedAt = this.deps.now();
    this.addLog(`${this.label(record)}: 相手の QR を読んだ（候補: ${record.remoteCandidates}）`);
    try {
      await acceptAnswerSdp(record.pc, envelope.sdp);
    } catch (error) {
      this.fail(record, errorText(error));
      return errorText(error);
    }
    return null;
  }

  private async prepareOffer(slot: number, attempt: number): Promise<void> {
    const pc = newPeerConnection();
    const record = this.newRecord(slot, attempt, pc);
    this.peers.set(slot, record);
    const channel = pc.createDataChannel("wg-test", { ordered: true });
    this.bindChannel(record, channel);
    this.addLog(`${this.label(record)}: 接続情報を作成中（${attempt} 回目）`);
    try {
      const sdp = await createOfferSdp(pc);
      if (record.disposed) return;
      record.localCandidates = summarizeCandidates(candidatesInSdp(sdp));
      record.code = await encodeSignal({ kind: "OFFER", session: this.session, slot, sdp });
      record.phase = "SHOWING_CODE";
      this.addLog(
        `${this.label(record)}: QR を表示（${record.code.length} 文字、候補: ${record.localCandidates}）`,
      );
    } catch (error) {
      this.fail(record, errorText(error));
    }
  }

  // ------------------------------------------------------------ ゲスト

  /** ホストの画面の QR を読み取った。うまくいかなければ理由を返す。 */
  async acceptOffer(text: string): Promise<string | null> {
    if (this.role !== "GUEST") return "ゲストの画面で読み取ってください。";
    let envelope;
    try {
      envelope = await decodeSignal(text);
    } catch (error) {
      return errorText(error);
    }
    if (envelope.kind !== "OFFER") return "ホストの画面に出ている QR を読んでください。";
    const previous = [...this.peers.values()];
    const attempt = (previous[0]?.attempt ?? 0) + 1;
    for (const record of previous) {
      this.closeRecord(record);
      this.peers.delete(record.slot);
    }
    const pc = newPeerConnection();
    const record = this.newRecord(envelope.slot, attempt, pc);
    this.peers.set(envelope.slot, record);
    pc.addEventListener("datachannel", (event) => this.bindChannel(record, event.channel));
    record.remoteCandidates = summarizeCandidates(candidatesInSdp(envelope.sdp));
    this.addLog(`ホストの QR を読んだ（番号 ${envelope.slot}、候補: ${record.remoteCandidates}）`);
    try {
      const sdp = await createAnswerSdp(pc, envelope.sdp);
      if (record.disposed) return null;
      record.localCandidates = summarizeCandidates(candidatesInSdp(sdp));
      record.code = await encodeSignal({
        kind: "ANSWER",
        session: envelope.session,
        slot: envelope.slot,
        sdp,
      });
      record.phase = "SHOWING_CODE";
      this.addLog(`QR を表示（${record.code.length} 文字、候補: ${record.localCandidates}）`);
    } catch (error) {
      this.fail(record, errorText(error));
      return errorText(error);
    }
    return null;
  }

  // ------------------------------------------------------------ 共通

  /** つながっている相手全員（ゲストならホスト）にテスト用の文字を送る。 */
  sendText(): void {
    this.textSequence += 1;
    const body = `テスト ${this.textSequence}（${this.deps.device}）`;
    let sent = 0;
    for (const record of this.peers.values()) {
      if (record.phase === "OPEN" && this.send(record, { t: "text", body })) {
        record.messagesOut += 1;
        sent += 1;
      }
    }
    this.addLog(`テスト送信「${body}」→ ${sent} 台`);
  }

  async setWakeLock(wanted: boolean): Promise<void> {
    this.wakeLockWanted = wanted;
    if (this.wakeLock === "UNSUPPORTED") return;
    if (wanted) {
      await this.acquireWakeLock();
    } else {
      const sentinel = this.wakeLockSentinel;
      this.wakeLockSentinel = null;
      this.wakeLock = "OFF";
      await sentinel?.release().catch(() => undefined);
      this.addLog("画面を消さない設定を解除");
    }
  }

  private async acquireWakeLock(): Promise<void> {
    if (this.wakeLockSentinel !== null || !this.running) return;
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      this.wakeLockSentinel = sentinel;
      this.wakeLock = "ON";
      sentinel.addEventListener("release", () => {
        if (this.wakeLockSentinel !== sentinel) return;
        this.wakeLockSentinel = null;
        this.wakeLock = "OFF";
        this.addLog("画面を消さない設定が解除された（端末による）");
      });
      this.addLog("画面を消さない設定を開始");
    } catch (error) {
      this.wakeLock = "ERROR";
      this.addLog(`画面を消さない設定に失敗: ${errorText(error)}`);
    }
  }

  private newRecord(slot: number, attempt: number, pc: RTCPeerConnection): PeerRecord {
    const record: PeerRecord = {
      slot,
      attempt,
      pc,
      channel: null,
      disposed: false,
      phase: "PREPARING",
      code: null,
      localCandidates: "-",
      remoteCandidates: "-",
      route: null,
      connectStartedAt: null,
      connectMs: null,
      rttSamples: [],
      outstanding: new Map(),
      lastPingAt: 0,
      lastHeardAt: null,
      silent: false,
      pingsSent: 0,
      pongsReceived: 0,
      lost: 0,
      messagesIn: 0,
      messagesOut: 0,
      lastMessage: null,
      remoteDevice: null,
      error: null,
    };
    pc.addEventListener("connectionstatechange", () => {
      if (record.disposed) return;
      this.addLog(`${this.label(record)}: 接続状態 ${pc.connectionState}`);
      if (pc.connectionState === "failed" && record.phase !== "OPEN") {
        this.fail(record, "接続できませんでした（同じネットワークにいるか確認してください）");
      }
    });
    pc.addEventListener("iceconnectionstatechange", () => {
      if (record.disposed) return;
      this.addLog(`${this.label(record)}: ICE ${pc.iceConnectionState}`);
    });
    return record;
  }

  private bindChannel(record: PeerRecord, channel: RTCDataChannel): void {
    record.channel = channel;
    channel.addEventListener("open", () => {
      if (record.disposed) return;
      record.phase = "OPEN";
      record.lastHeardAt = this.deps.now();
      if (this.role === "HOST" && record.connectStartedAt !== null) {
        record.connectMs = this.deps.now() - record.connectStartedAt;
      }
      this.send(record, { t: "hello", device: this.deps.device });
      this.addLog(
        `${this.label(record)}: つながった${
          record.connectMs === null ? "" : `（${(record.connectMs / 1000).toFixed(1)} 秒）`
        }`,
      );
      void this.refreshRoute(record);
    });
    channel.addEventListener("close", () => {
      if (record.disposed) return;
      if (record.phase !== "FAILED") record.phase = "CLOSED";
      this.addLog(`${this.label(record)}: データチャネルが閉じた`);
    });
    channel.addEventListener("error", () => {
      if (record.disposed) return;
      this.addLog(`${this.label(record)}: データチャネルのエラー`);
    });
    channel.addEventListener("message", (event: MessageEvent) => {
      if (record.disposed) return;
      this.onMessage(record, parseTestMessage(event.data));
    });
  }

  private onMessage(record: PeerRecord, message: TestMessage | null): void {
    const now = this.deps.now();
    record.lastHeardAt = now;
    if (record.silent) {
      record.silent = false;
      this.addLog(`${this.label(record)}: 応答が戻った`);
    }
    if (message === null) {
      this.addLog(`${this.label(record)}: 読めないメッセージを受信（無視）`);
      return;
    }
    switch (message.t) {
      case "ping":
        this.send(record, { t: "pong", id: message.id });
        break;
      case "pong": {
        const sentAt = record.outstanding.get(message.id);
        if (sentAt === undefined) break;
        record.outstanding.delete(message.id);
        record.pongsReceived += 1;
        record.rttSamples.push(now - sentAt);
        if (record.rttSamples.length > RTT_SAMPLES) record.rttSamples.shift();
        this.emit();
        break;
      }
      case "hello":
        record.remoteDevice = message.device;
        this.addLog(`${this.label(record)}: 相手の端末は ${message.device}`);
        break;
      case "text":
        record.messagesIn += 1;
        record.lastMessage = message.body;
        this.addLog(`${this.label(record)}: 受信「${message.body}」`);
        break;
    }
  }

  private send(record: PeerRecord, message: TestMessage): boolean {
    const channel = record.channel;
    if (channel === null || channel.readyState !== "open") return false;
    try {
      channel.send(serializeTestMessage(message));
      return true;
    } catch (error) {
      this.addLog(`${this.label(record)}: 送信に失敗（${errorText(error)}）`);
      return false;
    }
  }

  private tick(): void {
    if (!this.running) return;
    const now = this.deps.now();
    let changed = false;
    for (const record of this.peers.values()) {
      if (record.phase !== "OPEN") continue;
      for (const [id, sentAt] of record.outstanding) {
        if (now - sentAt > PING_TIMEOUT_MS) {
          record.outstanding.delete(id);
          record.lost += 1;
          changed = true;
        }
      }
      if (now - record.lastPingAt >= PING_INTERVAL_MS) {
        this.pingSequence += 1;
        if (this.send(record, { t: "ping", id: this.pingSequence })) {
          record.outstanding.set(this.pingSequence, now);
          record.pingsSent += 1;
          record.lastPingAt = now;
          changed = true;
        }
      }
      if (
        !record.silent &&
        record.lastHeardAt !== null &&
        now - record.lastHeardAt > SILENT_AFTER_MS
      ) {
        record.silent = true;
        this.addLog(`${this.label(record)}: ${SILENT_AFTER_MS / 1000} 秒以上応答がない`);
      }
    }
    if (now - this.lastRouteRefresh >= ROUTE_REFRESH_MS) {
      this.lastRouteRefresh = now;
      for (const record of this.peers.values()) {
        if (record.phase === "OPEN") void this.refreshRoute(record);
      }
    }
    if (changed) this.emit();
  }

  private async refreshRoute(record: PeerRecord): Promise<void> {
    try {
      const route = await selectedRoute(record.pc);
      if (record.disposed || route === null) return;
      const text = `${route.local === null ? "?" : describeCandidate(route.local)} ↔ ${
        route.remote === null ? "?" : describeCandidate(route.remote)
      }`;
      if (text !== record.route) {
        record.route = text;
        this.addLog(`${this.label(record)}: 経路 ${text}`);
      }
    } catch {
      // 統計が取れないブラウザでは経路を出さない。
    }
  }

  private fail(record: PeerRecord, message: string): void {
    if (record.disposed) return;
    record.phase = "FAILED";
    record.error = message;
    this.addLog(`${this.label(record)}: 失敗（${message}）`);
  }

  private closeRecord(record: PeerRecord): void {
    record.disposed = true;
    try {
      record.channel?.close();
      record.pc.close();
    } catch {
      // すでに閉じている。
    }
  }

  private label(record: PeerRecord): string {
    return peerLabel(this.role, record.slot);
  }

  private watchPage(): void {
    const on = (target: EventTarget, type: string, handler: () => void) => {
      target.addEventListener(type, handler);
      this.cleanups.push(() => target.removeEventListener(type, handler));
    };
    on(document, "visibilitychange", () => {
      const visible = document.visibilityState === "visible";
      this.addLog(
        visible ? "画面が表示された" : "画面が隠れた（画面ロック・アプリの切り替えなど）",
      );
      if (visible && this.wakeLockWanted) void this.acquireWakeLock();
    });
    on(window, "online", () => this.addLog("端末がオンラインになった"));
    on(window, "offline", () => this.addLog("端末がオフラインになった"));
    on(window, "pagehide", () => this.addLog("ページが隠された（pagehide）"));
    on(window, "pageshow", () => this.addLog("ページが表示された（pageshow）"));
    on(document, "freeze", () => this.addLog("ページが凍結された（freeze）"));
    on(document, "resume", () => this.addLog("ページが再開した（resume）"));
  }

  private addLog(text: string): void {
    this.log.push({ at: this.deps.now() - this.startedAt, text });
    if (this.log.length > LOG_LIMIT) this.log = this.log.slice(-LOG_LIMIT);
    this.emit();
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private buildSnapshot(): TestSnapshot {
    const peers: PeerSnapshot[] = [...this.peers.values()]
      .sort((a, b) => a.slot - b.slot)
      .map((r) => ({
        slot: r.slot,
        attempt: r.attempt,
        phase: r.phase,
        code: r.code,
        connectionState: r.pc.connectionState,
        iceState: r.pc.iceConnectionState,
        localCandidates: r.localCandidates,
        remoteCandidates: r.remoteCandidates,
        route: r.route,
        connectMs: r.connectMs,
        rtt: summarizeRtt(r.rttSamples),
        pingsSent: r.pingsSent,
        pongsReceived: r.pongsReceived,
        lost: r.lost,
        silent: r.silent,
        messagesIn: r.messagesIn,
        messagesOut: r.messagesOut,
        lastMessage: r.lastMessage,
        remoteDevice: r.remoteDevice,
        error: r.error,
      }));
    return {
      role: this.role,
      session: this.session,
      peers,
      log: [...this.log],
      wakeLock: this.wakeLock,
    };
  }
}
