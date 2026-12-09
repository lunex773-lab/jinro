import { describe, expect, it } from "vitest";
import {
  base45Decode,
  base45Encode,
  decodeSignal,
  encodeSignal,
  newSignalSession,
  packSdp,
  peekSignal,
  SIGNAL_CODE_MAX_LENGTH,
  SignalCodeError,
  unpackSdp,
  type SignalEnvelope,
} from "../../apps/web/src/features/p2p/signal-code";
import { seededRandom } from "@werewolf-gm/game-engine";

const crlf = (lines: string[]) => lines.join("\r\n") + "\r\n";

/** テスト用の deflate-raw（node:zlib の型はテストの設定に含めていないので、標準の API を使う）。 */
async function deflateRaw(input: Uint8Array | string): Promise<Uint8Array> {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Chromium で実際に作られたデータチャネル用のオファー（mDNS の候補 1 つ）。 */
const CHROME_OFFER = crlf([
  "v=0",
  "o=- 5865410573788630984 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0",
  "a=extmap-allow-mixed",
  "a=msid-semantic: WMS",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 0.0.0.0",
  "a=candidate:2020572945 1 udp 2113937151 66ea5bd0-f659-4ea8-b34d-46b8c121ecd8.local 49611 typ host generation 0 network-cost 999",
  "a=ice-ufrag:Rml0",
  "a=ice-pwd:2GhQOsb/XBiwNR4iAKkCr47p",
  "a=ice-options:trickle",
  "a=fingerprint:sha-256 87:DF:79:8A:40:A0:26:BF:7D:3D:24:E6:15:8B:A9:C2:0F:B5:38:7F:8E:D8:43:37:41:4D:4E:EF:82:E3:D9:AD",
  "a=setup:actpass",
  "a=mid:0",
  "a=sctp-port:5000",
  "a=max-message-size:262144",
]);

/** 候補が多い場合（IPv4・IPv6・TCP・srflx）を想定したアンサー。 */
const MANY_CANDIDATES_ANSWER = crlf([
  "v=0",
  "o=- 1234567890123456789 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0",
  "a=extmap-allow-mixed",
  "a=msid-semantic: WMS",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 0.0.0.0",
  "a=candidate:1 1 udp 2122260223 192.168.43.12 56143 typ host generation 0 network-id 1 network-cost 10",
  "a=candidate:2 1 udp 2122194687 fe80::1c2b:3cff:fe4d:5e6f 60231 typ host generation 0 network-id 2 network-cost 10",
  "a=candidate:3 1 tcp 1518280447 192.168.43.12 9 typ host tcptype active generation 0 network-id 1 network-cost 10",
  "a=candidate:4 1 udp 1686052607 203.0.113.7 56143 typ srflx raddr 192.168.43.12 rport 56143 generation 0 network-id 1 network-cost 10",
  "a=candidate:5 1 udp 2122129151 0A1B2C3D-4E5F-6071-8293-A4B5C6D7E8F9.local 50000 typ host generation 0",
  "a=ice-ufrag:abCD",
  "a=ice-pwd:0123456789abcdefABCDEF+/",
  "a=ice-options:trickle",
  "a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF",
  "a=setup:active",
  "a=mid:0",
  "a=sctp-port:5000",
  "a=max-message-size:262144",
]);

/** 別のブラウザ風（o= 行・候補の書き方・大文字小文字が違う）。置き換え表に合わない部分もそのまま戻ること。 */
const OTHER_BROWSER_OFFER = crlf([
  "v=0",
  "o=mozilla...THIS_IS_SDPARTA-99.0 4294967295 0 IN IP4 0.0.0.0",
  "s=-",
  "t=0 0",
  "a=fingerprint:sha-256 aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99:aa:bb:cc:dd:ee:ff:00:11:22:33:44:55:66:77:88:99",
  "a=group:BUNDLE 0",
  "a=ice-options:trickle",
  "a=msid-semantic:WMS *",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 0.0.0.0",
  "a=candidate:0 1 UDP 2122252543 9f0e8d7c-6b5a-4938-2716-05f4e3d2c1b0.local 61234 typ host",
  "a=candidate:1 1 TCP 2105524479 9f0e8d7c-6b5a-4938-2716-05f4e3d2c1b0.local 9 typ host tcptype passive",
  "a=sendrecv",
  "a=end-of-candidates",
  "a=ice-pwd:4f9e0b3a2c1d5e6f7a8b9c0d1e2f3a4b",
  "a=ice-ufrag:5c6d7e8f",
  "a=mid:0",
  "a=setup:actpass",
  "a=sctp-port:5000",
  "a=max-message-size:1073741823",
]);

const QR_ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]+$/;

function envelope(sdp: string, overrides: Partial<SignalEnvelope> = {}): SignalEnvelope {
  return { kind: "OFFER", session: "AB12", slot: 1, sdp, ...overrides };
}

/** テスト用に、ヘッダー + 任意のバイト列（deflate 済み）から接続情報を作る。 */
function rawCode(bytes: Uint8Array, mode: "Z" | "R" = "Z"): string {
  return `WG1OAB121.${mode}${base45Encode(bytes)}`;
}

describe("接続情報の符号化（Phase 3 接続テスト）", () => {
  it.each([
    ["Chromium のオファー", CHROME_OFFER],
    ["候補が多いアンサー", MANY_CANDIDATES_ANSWER],
    ["別のブラウザ風のオファー", OTHER_BROWSER_OFFER],
    ["改行が LF だけ", CHROME_OFFER.replaceAll("\r\n", "\n")],
    ["改行が混在", "v=0\r\no=- 1 2 IN IP4 127.0.0.1\ns=-\r\rt=0 0\n"],
  ])("%s を 1 文字も変えずに戻せる", async (_name, sdp) => {
    const code = await encodeSignal(envelope(sdp, { kind: "ANSWER", session: "Z9Y8", slot: 12 }));
    expect(code).toMatch(QR_ALPHANUMERIC);
    expect(code.startsWith("WG1AZ9Y812.")).toBe(true);
    const decoded = await decodeSignal(code);
    expect(decoded).toEqual({ kind: "ANSWER", session: "Z9Y8", slot: 12, sdp });
  });

  it("圧縮だけの場合より小さくなる（QR コードを小さくするため）", async () => {
    const code = await encodeSignal(envelope(CHROME_OFFER));
    const plainBase64Length = Math.ceil(((await deflateRaw(CHROME_OFFER)).length * 4) / 3);
    // 英数字モードは 1 文字 5.5 ビット、バイトモードは 8 ビット。
    expect(code.length * 5.5).toBeLessThan(plainBase64Length * 8 * 0.75);
    expect(code.length).toBeLessThan(500);
  });

  it("ランダムな文字列でも可逆（置き換え表の断片・UUID・16 進を混ぜる）", () => {
    const random = seededRandom(20261209);
    const pieces = [
      "a=candidate:",
      " typ host",
      "\r\n",
      "\n",
      "\r",
      " ",
      "12345678-1234-1234-1234-123456789abc",
      "ABCDEF12-3456-7890-ABCD-EF1234567890",
      "a=fingerprint:sha-256 ",
      "00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF",
      "Ab:cD",
      "v=0\no=- ",
      ".local ",
      "~",
      "x",
    ];
    for (let n = 0; n < 500; n += 1) {
      let text = "";
      const length = Math.floor(random() * 30);
      for (let i = 0; i < length; i += 1) {
        if (random() < 0.3) {
          text += String.fromCharCode(0x20 + Math.floor(random() * 95));
        } else {
          text += pieces[Math.floor(random() * pieces.length)];
        }
      }
      expect(unpackSdp(packSdp(text))).toBe(text);
    }
  });

  it("ASCII 以外を含んでも可逆", async () => {
    const sdp = "v=0\r\ns=人狼 🐺\r\n";
    expect(unpackSdp(packSdp(sdp))).toBe(sdp);
    expect((await decodeSignal(await encodeSignal(envelope(sdp)))).sdp).toBe(sdp);
  });

  it("無圧縮（R）の形式も読める", async () => {
    const code = rawCode(packSdp(CHROME_OFFER), "R");
    expect((await decodeSignal(code)).sdp).toBe(CHROME_OFFER);
  });

  it("貼り付けで入った改行は無視する", async () => {
    const code = await encodeSignal(envelope(CHROME_OFFER));
    const wrapped = (code.match(/.{1,40}/g) ?? []).join("\r\n");
    expect((await decodeSignal(wrapped)).sdp).toBe(CHROME_OFFER);
  });

  it("頭だけを見て種類を判定できる", async () => {
    const code = await encodeSignal(envelope(CHROME_OFFER, { slot: 345 }));
    expect(peekSignal(code)).toEqual({ kind: "OFFER", session: "AB12", slot: 345 });
    expect(peekSignal("https://example.com/")).toBeNull();
    expect(peekSignal("WG1XAB121.Z")).toBeNull();
    expect(peekSignal("WG1OAB120.Z")).toBeNull();
  });

  it("おかしな入力は SignalCodeError にする", async () => {
    const good = await encodeSignal(envelope(CHROME_OFFER));
    const bad = [
      "",
      "https://example.com/",
      "WG2" + good.slice(3),
      good.slice(0, -1),
      good.slice(0, 20),
      good.slice(0, 11) + "a" + good.slice(12),
      good.slice(0, 11) + "::::::" + good.slice(17),
      "WG1OAB121.Z" + "A".repeat(SIGNAL_CODE_MAX_LENGTH),
      rawCode(await deflateRaw("not an sdp")),
      rawCode(Uint8Array.from([7, 1, 2, 3]), "R"),
      rawCode(Uint8Array.from([0, 0xc0, 1, 2]), "R"),
      rawCode(Uint8Array.from([0, 0xbf]), "R"),
    ];
    for (const input of bad) {
      await expect(decodeSignal(input), JSON.stringify(input.slice(0, 30))).rejects.toBeInstanceOf(
        SignalCodeError,
      );
    }
  });

  it("展開すると巨大になるもの（圧縮爆弾）は途中で止める", async () => {
    const bomb = new Uint8Array(1 + 2_000_000);
    bomb[0] = 0;
    bomb.fill(0x61, 1);
    const code = rawCode(await deflateRaw(bomb));
    expect(code.length).toBeLessThan(SIGNAL_CODE_MAX_LENGTH);
    await expect(decodeSignal(code)).rejects.toThrow(/大きすぎ/);
  });

  it("作る側も大きすぎる SDP・おかしな番号を拒否する", async () => {
    await expect(encodeSignal(envelope("v=0\r\n" + "a".repeat(20_000)))).rejects.toBeInstanceOf(
      SignalCodeError,
    );
    await expect(encodeSignal(envelope(CHROME_OFFER, { slot: 0 }))).rejects.toBeInstanceOf(
      SignalCodeError,
    );
    await expect(encodeSignal(envelope(CHROME_OFFER, { session: "ab12" }))).rejects.toBeInstanceOf(
      SignalCodeError,
    );
  });

  it("base45 は RFC 9285 の例と一致する", () => {
    expect(base45Encode(new TextEncoder().encode("AB"))).toBe("BB8");
    expect(base45Encode(new TextEncoder().encode("Hello!!"))).toBe("%69 VD92EX0");
    expect(new TextDecoder().decode(base45Decode("QED8WEX0"))).toBe("ietf!");
    expect(() => base45Decode("GGW")).toThrow(SignalCodeError);
  });

  it("セッションの識別子は 4 文字の英大文字・数字", () => {
    const random = seededRandom(1);
    for (let i = 0; i < 50; i += 1) expect(newSignalSession(random)).toMatch(/^[0-9A-Z]{4}$/);
  });
});
