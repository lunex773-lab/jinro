import type { ServerMessage } from "@werewolf-gm/shared";
import { exports } from "cloudflare:workers";

export const ORIGIN = "http://example.com";

interface StoredCookie {
  value: string;
  path: string;
}

/**
 * ブラウザを模したテスト用クライアント。Set-Cookie を Path 付きで保存し、
 * Path に一致する Cookie だけを送る。
 */
export class TestClient {
  readonly cookies = new Map<string, StoredCookie>();

  constructor(private readonly origin: string | null = ORIGIN) {}

  async request(
    path: string,
    init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.origin !== null) headers.set("Origin", this.origin);
    const cookie = this.cookieHeader(path);
    if (cookie !== "") headers.set("Cookie", cookie);
    let body: string | undefined;
    if (init.body !== undefined) {
      body = typeof init.body === "string" ? init.body : JSON.stringify(init.body);
      headers.set("Content-Type", "application/json");
    }
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}${path}`, { method: init.method ?? "GET", headers, body }),
    );
    this.storeCookies(response);
    return response;
  }

  async json<T>(
    path: string,
    init: { method?: string; body?: unknown } = {},
  ): Promise<{ status: number; body: T }> {
    const response = await this.request(path, init);
    return { status: response.status, body: (await response.json()) as T };
  }

  async becomeGm(): Promise<string> {
    const r = await this.json<{ gmId: string }>("/api/gm/identity", { method: "POST" });
    return r.body.gmId;
  }

  async createRoom(gmMode = "HUMAN_GM"): Promise<{ roomId: string; code: string }> {
    const r = await this.json<{ roomId: string; code: string }>("/api/rooms", {
      method: "POST",
      body: { gmMode },
    });
    if (r.status !== 201) throw new Error(`createRoom failed: ${r.status}`);
    return r.body;
  }

  async join(
    roomId: string,
    displayName: string,
  ): Promise<{ status: number; body: { playerId: string } }> {
    return this.json(`/api/rooms/${roomId}/join`, { method: "POST", body: { displayName } });
  }

  async connect(roomId: string, as: "gm" | "player" = "player"): Promise<TestSocket> {
    const response = await this.request(`/api/rooms/${roomId}/ws?as=${as}`, {
      headers: { Upgrade: "websocket" },
    });
    const ws = response.webSocket;
    if (ws === null) throw new Error(`websocket upgrade failed: ${response.status}`);
    ws.accept();
    return new TestSocket(ws);
  }

  private cookieHeader(path: string): string {
    return [...this.cookies.entries()]
      .filter(
        ([, c]) => path === c.path || path.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`),
      )
      .map(([name, c]) => `${name}=${c.value}`)
      .join("; ");
  }

  private storeCookies(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const [pair = "", ...attrs] = header.split(";").map((s) => s.trim());
      const eq = pair.indexOf("=");
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const pathAttr = attrs.find((a) => a.toLowerCase().startsWith("path="));
      const path = pathAttr === undefined ? "/" : pathAttr.slice(5);
      const expired = attrs.some((a) => /^max-age=0$/i.test(a)) || value === "";
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, { value, path });
    }
  }
}

export class TestSocket {
  readonly messages: (ServerMessage | string)[] = [];
  private waiters: (() => void)[] = [];
  closed: { code: number; reason: string } | null = null;

  constructor(readonly ws: WebSocket) {
    ws.addEventListener("message", (e) => {
      const data = typeof e.data === "string" ? e.data : "";
      try {
        this.messages.push(JSON.parse(data) as ServerMessage);
      } catch {
        this.messages.push(data);
      }
      this.notify();
    });
    ws.addEventListener("close", (e) => {
      this.closed = { code: e.code, reason: e.reason };
      this.notify();
    });
  }

  send(value: unknown): void {
    this.ws.send(typeof value === "string" ? value : JSON.stringify(value));
  }

  async next<T extends ServerMessage["type"]>(
    type: T,
    predicate: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true,
    timeoutMs = 2000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.messages.findIndex(
        (m) =>
          typeof m !== "string" &&
          m.type === type &&
          predicate(m as Extract<ServerMessage, { type: T }>),
      );
      if (index >= 0) {
        return this.messages.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${type}`);
      await this.wait(deadline - Date.now());
    }
  }

  async nextRaw(timeoutMs = 2000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.messages.findIndex((m) => typeof m === "string");
      if (index >= 0) return this.messages.splice(index, 1)[0] as string;
      if (Date.now() > deadline) throw new Error("timed out waiting for raw message");
      await this.wait(deadline - Date.now());
    }
  }

  async waitClosed(timeoutMs = 2000): Promise<{ code: number; reason: string }> {
    const deadline = Date.now() + timeoutMs;
    while (this.closed === null) {
      if (Date.now() > deadline) throw new Error("timed out waiting for close");
      await this.wait(deadline - Date.now());
    }
    return this.closed;
  }

  async hello(lastSequence = 0) {
    this.send({ type: "HELLO", lastSequence });
    return this.next("SNAPSHOT");
  }

  close(): void {
    this.ws.close(1000, "done");
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(0, Math.min(ms, 100)));
      this.waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private notify(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const w of waiters) w();
  }
}

/** D1 への書き出し（アウトボックス）は非同期なので、条件を満たすまで待つ。 */
export async function eventually<T>(
  fn: () => Promise<T | null | undefined>,
  timeoutMs = 3000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 50));
  }
}
