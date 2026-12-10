import type { ServerMessage } from "@werewolf-gm/shared";
import { WS_PING, WS_PONG } from "@werewolf-gm/shared";

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "closed" | "unauthorized";

interface RoomSocketOptions {
  roomId: string;
  as: "gm" | "player";
  /** 受信済みの最後のイベント番号（再接続時の差分同期に使う。v1.0.0 15.1）。 */
  lastSequence: () => number;
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: ConnectionStatus) => void;
  /** 接続に繰り返し失敗したとき、まだ権限があるかを REST で確かめる。 */
  checkAccess: () => Promise<boolean>;
}

const PING_INTERVAL_MS = 25_000;
const MAX_BACKOFF_MS = 15_000;
const FAILURES_BEFORE_ACCESS_CHECK = 3;

/**
 * ルームの WebSocket。切断時は指数バックオフで再接続し、画面復帰・回線復帰時はすぐ再接続する
 * （v1.0.0 15.1 / UNAS 1.3-10）。タイマーの確定はサーバーが行い、ここでは表示用に受け取るだけ。
 */
export class RoomSocket {
  private ws: WebSocket | null = null;
  private failures = 0;
  private stopped = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: RoomSocketOptions) {}

  start(): void {
    this.stopped = false;
    window.addEventListener("online", this.reconnectNow);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.open("connecting");
  }

  stop(): void {
    this.stopped = true;
    window.removeEventListener("online", this.reconnectNow);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.clearTimers();
    this.ws?.close(1000, "client closed");
    this.ws = null;
  }

  /** 差分の取り直しを要求する（番号の飛びを検出したとき）。 */
  resync(): void {
    this.sendHello();
  }

  /** 操作を送る。接続していなければ false（再接続後に送り直すのは呼び出し側）。 */
  send(text: string): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(text);
    return true;
  }

  private open(status: ConnectionStatus): void {
    if (this.stopped) return;
    this.options.onStatus(status);
    const url = new URL(`/api/rooms/${this.options.roomId}/ws`, window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("as", this.options.as);
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.addEventListener("open", () => {
      if (ws !== this.ws) return;
      this.failures = 0;
      this.options.onStatus("open");
      this.sendHello();
      this.pingTimer = setInterval(() => ws.send(WS_PING), PING_INTERVAL_MS);
    });
    ws.addEventListener("message", (event) => {
      if (ws !== this.ws || typeof event.data !== "string" || event.data === WS_PONG) return;
      try {
        this.options.onMessage(JSON.parse(event.data) as ServerMessage);
      } catch {
        // 解釈できないメッセージは無視する。
      }
    });
    ws.addEventListener("close", (event) => {
      if (ws !== this.ws) return;
      this.clearTimers();
      this.ws = null;
      if (this.stopped) return;
      if (event.code === 4001) {
        this.options.onStatus("closed");
        return;
      }
      void this.scheduleReconnect();
    });
  }

  private async scheduleReconnect(): Promise<void> {
    this.failures += 1;
    if (this.failures >= FAILURES_BEFORE_ACCESS_CHECK && !(await this.options.checkAccess())) {
      this.options.onStatus("unauthorized");
      this.stopped = true;
      return;
    }
    const base = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.failures - 1, 4));
    const delay = base / 2 + Math.random() * (base / 2);
    this.options.onStatus("reconnecting");
    this.reconnectTimer = setTimeout(() => this.open("reconnecting"), delay);
  }

  private sendHello(): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: "HELLO", lastSequence: this.options.lastSequence() }));
    }
  }

  private readonly reconnectNow = (): void => {
    if (this.stopped || this.ws !== null) return;
    this.clearTimers();
    this.open("reconnecting");
  };

  private readonly onVisibility = (): void => {
    if (document.visibilityState === "visible") this.reconnectNow();
  };

  private clearTimers(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.pingTimer = null;
    this.reconnectTimer = null;
  }
}
