/**
 * 接続テストで端末同士がやり取りするメッセージ（データチャネル上の JSON）。
 * 相手の端末から届くものは信用せず、形と大きさを確かめてから使う。
 */

export type TestMessage =
  | { t: "hello"; device: string }
  | { t: "ping"; id: number }
  | { t: "pong"; id: number }
  | { t: "text"; body: string };

/** 1 通の上限（文字数）。 */
export const TEST_MESSAGE_MAX_LENGTH = 2048;
const DEVICE_MAX_LENGTH = 80;
const TEXT_MAX_LENGTH = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSequence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** 制御文字を除き、長さを切る（画面と結果にそのまま出すため）。 */
export function cleanText(value: string, maxLength: number): string {
  return Array.from(value, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f ? " " : char;
  })
    .slice(0, maxLength)
    .join("");
}

export function parseTestMessage(raw: unknown): TestMessage | null {
  if (typeof raw !== "string" || raw.length > TEST_MESSAGE_MAX_LENGTH) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  switch (data.t) {
    case "hello":
      return typeof data.device === "string"
        ? { t: "hello", device: cleanText(data.device, DEVICE_MAX_LENGTH) }
        : null;
    case "ping":
    case "pong":
      return isSequence(data.id) ? { t: data.t, id: data.id } : null;
    case "text":
      return typeof data.body === "string"
        ? { t: "text", body: cleanText(data.body, TEXT_MAX_LENGTH) }
        : null;
    default:
      return null;
  }
}

export function serializeTestMessage(message: TestMessage): string {
  return JSON.stringify(message);
}
