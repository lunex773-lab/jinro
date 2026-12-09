/**
 * 端末同士の接続情報（WebRTC の SDP）を、QR コードに載せる文字列にする（Phase 3 ホスト方式）。
 *
 * 形式: `WG1` + 種類（O: オファー / A: アンサー）+ セッション（4 文字）+ 番号（10 進）+ `.`
 *       + 方式（Z: 圧縮 / R: 無圧縮）+ 本体（base45）
 *
 * - すべて QR コードの英数字モードで使える文字なので、バイトモードより小さい QR コードになる。
 * - 本体は SDP を「よく出る文字列の置き換え」→（使えれば）deflate-raw で圧縮 → base45 にしたもの。
 * - 置き換えは可逆で、復元した SDP は元と 1 文字も変わらない（SDP 自体は書き換えない）。
 * - 置き換え表は形式の版（WG1）ごとに固定。表を変えるときは版を上げる（古い版の端末と混ざると読めないため）。
 *
 * 画面とサーバーのどちらからも使えるよう、DOM に依存しない API（CompressionStream など）だけを使う。
 */

export type SignalKind = "OFFER" | "ANSWER";

export interface SignalEnvelope {
  kind: SignalKind;
  /** ホストが接続テスト（またはゲーム）ごとに決める 4 文字の識別子。別のホストの QR を取り違えないため。 */
  session: string;
  /** ホストがゲストごとに振る番号（1 以上）。アンサーを正しい相手に結び付けるため。 */
  slot: number;
  sdp: string;
}

export class SignalCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignalCodeError";
  }
}

/** 読み取る文字列の上限（QR コード 1 枚の英数字モードの上限 4,296 文字より少し小さく）。 */
export const SIGNAL_CODE_MAX_LENGTH = 4096;
/** SDP の上限（展開後）。圧縮爆弾で端末が固まらないようにする。 */
export const SIGNAL_SDP_MAX_BYTES = 16 * 1024;

const VERSION = "WG1";
const SESSION_ALPHABET = "0123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const HEADER = /^WG1([OA])([0-9A-Z]{4})([1-9][0-9]{0,5})\.([ZR])/;

// ---------------------------------------------------------------- 置き換え表（WG1 で固定）

/** よく出る文字列。0x80 + 添え字の 1 バイトに置き換える（最大 64 個）。 */
const PHRASES: readonly string[] = [
  "v=0\no=- ",
  " 2 IN IP4 127.0.0.1\ns=-\nt=0 0\n",
  "a=group:BUNDLE 0\n",
  "a=extmap-allow-mixed\n",
  "a=msid-semantic: WMS\n",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\n",
  "c=IN IP4 0.0.0.0\n",
  "a=candidate:",
  " 1 udp ",
  " 1 UDP ",
  " 1 tcp ",
  " 1 TCP ",
  " typ host",
  " typ srflx",
  " typ prflx",
  " typ relay",
  " raddr ",
  " rport ",
  " tcptype active",
  " tcptype passive",
  " generation 0",
  " network-id ",
  " network-cost ",
  ".local ",
  "a=ice-ufrag:",
  "a=ice-pwd:",
  "a=ice-options:trickle\n",
  "a=fingerprint:sha-256 ",
  "a=setup:actpass\n",
  "a=setup:active\n",
  "a=setup:passive\n",
  "a=mid:0\n",
  "a=sctp-port:5000\n",
  "a=max-message-size:262144\n",
  "a=max-message-size:",
  "a=end-of-candidates\n",
  "a=sendrecv\n",
  "a=msid-semantic:WMS *\n",
  " IN IP4 ",
  " IN IP6 ",
];
const PHRASE_BASE = 0x80;
/** `a=fingerprint:sha-256 ` + 大文字 16 進 32 バイト（コロン区切り）→ 1 + 32 バイト。 */
const TOKEN_FINGERPRINT = 0xc0;
/** 小文字の UUID（mDNS の名前など）→ 1 + 16 バイト。 */
const TOKEN_UUID_LOWER = 0xc1;
/** 大文字の UUID → 1 + 16 バイト。 */
const TOKEN_UUID_UPPER = 0xc2;

/** 先頭バイト: 0 = そのまま、1 = 改行を CRLF に戻す、2 = ASCII 以外を含む（置き換えなしの UTF-8）。 */
const FLAG_AS_IS = 0;
const FLAG_CRLF = 1;
const FLAG_UTF8 = 2;

const FINGERPRINT_PREFIX = "a=fingerprint:sha-256 ";
const FINGERPRINT_HEX = /[0-9A-F]{2}(?::[0-9A-F]{2}){31}/y;
const UUID_LOWER = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/y;
const UUID_UPPER = /[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/y;

/** 長いものから試す（同じ位置で最も長く一致するものを使う）。 */
const PHRASES_BY_LENGTH = PHRASES.map((phrase, index) => ({
  phrase,
  token: PHRASE_BASE + index,
})).sort((a, b) => b.phrase.length - a.phrase.length);

function isPrintableAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || code === 0x0d) continue;
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

/** 改行がすべて CRLF か（それなら LF にして 1 バイト節約し、戻すときに CRLF に戻す）。 */
function usesOnlyCrlf(text: string): boolean {
  return !text.split("\r\n").some((part) => part.includes("\r") || part.includes("\n"));
}

function hexToBytes(hex: string, out: number[]): void {
  for (let i = 0; i < hex.length; i += 2) out.push(Number.parseInt(hex.slice(i, i + 2), 16));
}

function bytesToHex(bytes: Uint8Array, start: number, length: number, upper: boolean): string {
  let hex = "";
  for (let i = start; i < start + length; i += 1)
    hex += (bytes[i] ?? 0).toString(16).padStart(2, "0");
  return upper ? hex.toUpperCase() : hex;
}

function matchAt(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index;
  const match = pattern.exec(text);
  return match === null ? null : match[0];
}

/** SDP を置き換え表で詰めたバイト列にする。 */
export function packSdp(sdp: string): Uint8Array {
  if (!isPrintableAscii(sdp)) {
    const utf8 = new TextEncoder().encode(sdp);
    const out = new Uint8Array(utf8.length + 1);
    out[0] = FLAG_UTF8;
    out.set(utf8, 1);
    return out;
  }
  const crlf = usesOnlyCrlf(sdp);
  const text = crlf ? sdp.replaceAll("\r\n", "\n") : sdp;
  const out: number[] = [crlf ? FLAG_CRLF : FLAG_AS_IS];
  let i = 0;
  while (i < text.length) {
    if (text.startsWith(FINGERPRINT_PREFIX, i)) {
      const hex = matchAt(FINGERPRINT_HEX, text, i + FINGERPRINT_PREFIX.length);
      if (hex !== null) {
        out.push(TOKEN_FINGERPRINT);
        hexToBytes(hex.replaceAll(":", ""), out);
        i += FINGERPRINT_PREFIX.length + hex.length;
        continue;
      }
    }
    const lower = matchAt(UUID_LOWER, text, i);
    const upper = lower === null ? matchAt(UUID_UPPER, text, i) : null;
    const uuid = lower ?? upper;
    if (uuid !== null) {
      out.push(lower !== null ? TOKEN_UUID_LOWER : TOKEN_UUID_UPPER);
      hexToBytes(uuid.replaceAll("-", ""), out);
      i += uuid.length;
      continue;
    }
    const phrase = PHRASES_BY_LENGTH.find((p) => text.startsWith(p.phrase, i));
    if (phrase !== undefined) {
      out.push(phrase.token);
      i += phrase.phrase.length;
      continue;
    }
    out.push(text.charCodeAt(i));
    i += 1;
  }
  return Uint8Array.from(out);
}

function formatUuid(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** packSdp の逆。形がおかしければ SignalCodeError。 */
export function unpackSdp(bytes: Uint8Array): string {
  const flag = bytes[0];
  if (flag === FLAG_UTF8) {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(1));
    } catch {
      throw new SignalCodeError("接続情報の文字が壊れています。");
    }
  }
  if (flag !== FLAG_AS_IS && flag !== FLAG_CRLF)
    throw new SignalCodeError("接続情報の形式が違います。");
  let text = "";
  let i = 1;
  while (i < bytes.length) {
    const b = bytes[i] ?? 0;
    if (b < 0x80) {
      text += String.fromCharCode(b);
      i += 1;
    } else if (b < PHRASE_BASE + PHRASES.length) {
      text += PHRASES[b - PHRASE_BASE] ?? "";
      i += 1;
    } else if (b === TOKEN_FINGERPRINT) {
      if (i + 33 > bytes.length) throw new SignalCodeError("接続情報が途中で切れています。");
      const hex = bytesToHex(bytes, i + 1, 32, true);
      text += FINGERPRINT_PREFIX + (hex.match(/../g) ?? []).join(":");
      i += 33;
    } else if (b === TOKEN_UUID_LOWER || b === TOKEN_UUID_UPPER) {
      if (i + 17 > bytes.length) throw new SignalCodeError("接続情報が途中で切れています。");
      text += formatUuid(bytesToHex(bytes, i + 1, 16, b === TOKEN_UUID_UPPER));
      i += 17;
    } else {
      throw new SignalCodeError("接続情報の形式が違います。");
    }
  }
  return flag === FLAG_CRLF ? text.replaceAll("\n", "\r\n") : text;
}

// ---------------------------------------------------------------- base45（RFC 9285 の文字表）

const BASE45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

export function base45Encode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      const n = (bytes[i] ?? 0) * 256 + (bytes[i + 1] ?? 0);
      out += BASE45[n % 45]! + BASE45[Math.floor(n / 45) % 45]! + BASE45[Math.floor(n / 2025)]!;
    } else {
      const n = bytes[i] ?? 0;
      out += BASE45[n % 45]! + BASE45[Math.floor(n / 45)]!;
    }
  }
  return out;
}

export function base45Decode(text: string): Uint8Array {
  if (text.length % 3 === 1) throw new SignalCodeError("接続情報の長さが合いません。");
  const values: number[] = [];
  for (const char of text) {
    const value = BASE45.indexOf(char);
    if (value < 0) throw new SignalCodeError("接続情報に使えない文字が含まれています。");
    values.push(value);
  }
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 3) {
    if (i + 2 < values.length) {
      const n = values[i]! + values[i + 1]! * 45 + values[i + 2]! * 2025;
      if (n > 0xffff) throw new SignalCodeError("接続情報が壊れています。");
      out.push(n >> 8, n & 0xff);
    } else {
      const n = values[i]! + values[i + 1]! * 45;
      if (n > 0xff) throw new SignalCodeError("接続情報が壊れています。");
      out.push(n);
    }
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- 圧縮

/** この環境で deflate-raw の圧縮・展開が使えるか。 */
export function canCompress(): boolean {
  try {
    new CompressionStream("deflate-raw");
    new DecompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

async function runStream(
  stream: CompressionStream | DecompressionStream,
  input: Uint8Array<ArrayBuffer>,
  maxBytes: number,
): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // 書き込み側の失敗は読み取り側にも伝わるので、ここでは握りつぶす（未処理の Promise にしない）。
  writer
    .write(input)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SignalCodeError("接続情報が大きすぎます。");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

// ---------------------------------------------------------------- 公開 API

/** セッションの識別子（4 文字）を作る。 */
export function newSignalSession(random: () => number): string {
  let out = "";
  for (let i = 0; i < 4; i += 1) {
    out += SESSION_ALPHABET[Math.floor(random() * SESSION_ALPHABET.length)] ?? "0";
  }
  return out;
}

/** 文字列の頭だけを見て、接続情報かどうかと種類を返す（QR を読み取った直後のふるい分け用）。 */
export function peekSignal(text: string): Omit<SignalEnvelope, "sdp"> | null {
  const match = HEADER.exec(text);
  if (match === null) return null;
  return {
    kind: match[1] === "O" ? "OFFER" : "ANSWER",
    session: match[2]!,
    slot: Number(match[3]),
  };
}

export async function encodeSignal(envelope: SignalEnvelope): Promise<string> {
  if (!/^[0-9A-Z]{4}$/.test(envelope.session))
    throw new SignalCodeError("セッションの形式が違います。");
  if (!Number.isInteger(envelope.slot) || envelope.slot < 1 || envelope.slot > 999_999) {
    throw new SignalCodeError("番号の形式が違います。");
  }
  if (new TextEncoder().encode(envelope.sdp).length > SIGNAL_SDP_MAX_BYTES) {
    throw new SignalCodeError("接続情報が大きすぎます。");
  }
  const packed = packSdp(envelope.sdp);
  const compressed = canCompress()
    ? await runStream(
        new CompressionStream("deflate-raw"),
        new Uint8Array(packed),
        SIGNAL_SDP_MAX_BYTES * 2,
      )
    : null;
  const kind = envelope.kind === "OFFER" ? "O" : "A";
  const body = compressed === null ? `R${base45Encode(packed)}` : `Z${base45Encode(compressed)}`;
  const code = `${VERSION}${kind}${envelope.session}${envelope.slot}.${body}`;
  if (code.length > SIGNAL_CODE_MAX_LENGTH) throw new SignalCodeError("接続情報が大きすぎます。");
  return code;
}

/** 接続情報を読み取る。形がおかしいもの・大きすぎるものは SignalCodeError。 */
export async function decodeSignal(input: string): Promise<SignalEnvelope> {
  // 貼り付けで入った改行・タブだけを除く（base45 には空白が含まれるので、空白は除かない）。
  const text = input.replace(/[\r\n\t]/g, "");
  if (text.length > SIGNAL_CODE_MAX_LENGTH) throw new SignalCodeError("接続情報が大きすぎます。");
  const header = HEADER.exec(text);
  const peeked = peekSignal(text);
  if (header === null || peeked === null) {
    throw new SignalCodeError("このアプリの接続情報ではありません。");
  }
  const body = base45Decode(text.slice(header[0].length));
  let packed: Uint8Array;
  if (header[4] === "Z") {
    if (!canCompress()) throw new SignalCodeError("この端末では読み取れない形式です。");
    try {
      packed = await runStream(
        new DecompressionStream("deflate-raw"),
        new Uint8Array(body),
        SIGNAL_SDP_MAX_BYTES * 2,
      );
    } catch (error) {
      if (error instanceof SignalCodeError) throw error;
      throw new SignalCodeError("接続情報が壊れています。");
    }
  } else {
    packed = body;
  }
  if (packed.length === 0) throw new SignalCodeError("接続情報が空です。");
  const sdp = unpackSdp(packed);
  if (new TextEncoder().encode(sdp).length > SIGNAL_SDP_MAX_BYTES) {
    throw new SignalCodeError("接続情報が大きすぎます。");
  }
  if (!sdp.startsWith("v=0")) throw new SignalCodeError("接続情報の中身が正しくありません。");
  return { ...peeked, sdp };
}
