import type { ClientCommandMessage, ServerMessage } from "@werewolf-gm/shared";
import { NIGHT_MESSAGE_PADDED_LENGTH } from "@werewolf-gm/shared";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** 送る操作（commandId と phaseVersion は送るときに付ける）。 */
export type CommandBody = DistributiveOmit<
  ClientCommandMessage,
  "commandId" | "phaseVersion" | "pad"
>;

export type CommandReply = { ok: true } | { ok: false; code: string };

/** 返事を待つ時間。過ぎたら通信エラーとして画面に伝える（状態は届いたイベントで直る）。 */
const REPLY_TIMEOUT_MS = 10_000;

/** `,"pad":""` の長さ。 */
const PAD_FIELD_OVERHEAD = 9;

/** 操作の ID（UUID v4）。安全な接続でなくても作れるようにする（LAN の http で開いた場合など）。 */
export function newCommandId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 送る文字列。夜の操作（能力・ダミー操作・取り消し）は、能力の有無や内容で長さが変わらないよう、
 * 空白の詰め物で同じ長さにそろえる（P-42）。
 */
export function encodeCommand(body: CommandBody, commandId: string, phaseVersion: number): string {
  const message = { ...body, commandId, phaseVersion };
  const text = JSON.stringify(message);
  if (body.type !== "PLAYER_ACTION" && body.type !== "PLAYER_CANCEL_ACTION") return text;
  const padLength = NIGHT_MESSAGE_PADDED_LENGTH - text.length - PAD_FIELD_OVERHEAD;
  return JSON.stringify({ ...message, pad: " ".repeat(Math.max(0, padLength)) });
}

interface Pending {
  text: string;
  resolve: (reply: CommandReply) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * 操作の送信と返事（ACK / ERROR）の対応付け（P-36）。
 * 切断中に送れなかった操作や返事のない操作は、再接続したら同じ ID で送り直す。
 * サーバーは同じ ID の操作を 1 回だけ処理し、2 回目以降は前回の結果を返す。
 */
export class CommandClient {
  private readonly pending = new Map<string, Pending>();
  private sender: ((text: string) => boolean) | null = null;

  /** 送信先（今の接続）を付け替える。切断中は null。 */
  attach(sender: ((text: string) => boolean) | null): void {
    this.sender = sender;
  }

  private send(text: string): boolean {
    return this.sender?.(text) ?? false;
  }

  run(body: CommandBody, phaseVersion: number): Promise<CommandReply> {
    const commandId = newCommandId();
    const text = encodeCommand(body, commandId, phaseVersion);
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => this.settle(commandId, { ok: false, code: "NETWORK_ERROR" }),
        REPLY_TIMEOUT_MS,
      );
      this.pending.set(commandId, { text, resolve, timer });
      this.send(text);
    });
  }

  /** 再接続したとき、返事のない操作を送り直す。 */
  resendPending(): void {
    for (const p of this.pending.values()) this.send(p.text);
  }

  /** 操作への返事なら処理して true。 */
  handle(message: ServerMessage): boolean {
    if (message.type === "ACK") {
      this.settle(message.commandId, { ok: true });
      return true;
    }
    if (message.type === "ERROR" && message.commandId !== undefined) {
      this.settle(message.commandId, { ok: false, code: message.code });
      return true;
    }
    return false;
  }

  /** 画面を離れるとき、返事を待っている操作を終わらせる。 */
  dispose(): void {
    for (const id of [...this.pending.keys()]) {
      this.settle(id, { ok: false, code: "NETWORK_ERROR" });
    }
  }

  private settle(commandId: string, reply: CommandReply): void {
    const p = this.pending.get(commandId);
    if (p === undefined) return;
    clearTimeout(p.timer);
    this.pending.delete(commandId);
    p.resolve(reply);
  }
}
