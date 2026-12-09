import { describe, expect, it } from "vitest";
import {
  candidatesInSdp,
  classifyAddress,
  describeDevice,
  parseCandidate,
  summarizeCandidates,
  summarizeRtt,
} from "../../apps/web/src/features/p2p/diagnostics";
import { parseTestMessage, serializeTestMessage } from "../../apps/web/src/features/p2p/protocol";
import { buildReport, type TestSnapshot } from "../../apps/web/src/features/p2p/report";

describe("接続テストの診断情報", () => {
  it.each([
    ["66ea5bd0-f659-4ea8-b34d-46b8c121ecd8.local", "MDNS"],
    ["192.168.43.12", "IPV4_PRIVATE"],
    ["10.0.0.5", "IPV4_PRIVATE"],
    ["172.20.1.1", "IPV4_PRIVATE"],
    ["172.32.1.1", "IPV4_PUBLIC"],
    ["169.254.10.1", "IPV4_LINK_LOCAL"],
    ["100.100.1.1", "IPV4_SHARED"],
    ["127.0.0.1", "IPV4_LOOPBACK"],
    ["203.0.113.7", "IPV4_PUBLIC"],
    ["fe80::1c2b:3cff:fe4d:5e6f", "IPV6_LINK_LOCAL"],
    ["fd12:3456::1", "IPV6_UNIQUE_LOCAL"],
    ["[2001:db8::1]", "IPV6_GLOBAL"],
    ["::1", "IPV6_LOOPBACK"],
    ["", "HIDDEN"],
    [null, "HIDDEN"],
    ["example", "UNKNOWN"],
  ])("アドレス %s は %s", (address, kind) => {
    expect(classifyAddress(address)).toBe(kind);
  });

  it("候補の行から種類だけを取り出す", () => {
    expect(
      parseCandidate(
        "a=candidate:4 1 udp 1686052607 203.0.113.7 56143 typ srflx raddr 192.168.43.12 rport 56143",
      ),
    ).toEqual({ type: "srflx", protocol: "udp", address: "IPV4_PUBLIC" });
    expect(
      parseCandidate("candidate:0 1 TCP 2105524479 abc.local 9 typ host tcptype passive"),
    ).toEqual({
      type: "host",
      protocol: "tcp",
      address: "MDNS",
    });
    expect(parseCandidate("a=ice-ufrag:abcd")).toBeNull();
  });

  it("候補の一覧をまとめる（IP アドレスは出さない）", () => {
    const sdp = [
      "v=0",
      "a=candidate:1 1 udp 1 a.local 1 typ host",
      "a=candidate:2 1 udp 1 b.local 2 typ host",
      "a=candidate:3 1 udp 1 192.168.0.2 3 typ host",
    ].join("\r\n");
    const summary = summarizeCandidates(candidatesInSdp(sdp));
    expect(summary).toBe("host/udp/mDNS×2, host/udp/IPv4 私設×1");
    expect(summary).not.toContain("192.168");
    expect(summarizeCandidates([])).toBe("なし");
  });

  it.each([
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      0,
      "iPhone iOS 18.2 / Safari 18.2",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      0,
      "iPhone iOS 17.5 / Chrome 131",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      5,
      "iPad / Safari 18.1",
    ],
    [
      "Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      5,
      "Android 15 / Chrome 131",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      5,
      "Android 14 / Samsung Internet 26",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
      0,
      "Windows / Firefox 133",
    ],
  ])("端末名: %s", (ua, touch, expected) => {
    expect(describeDevice(ua, touch)).toBe(expected);
  });

  it("往復時間の集計", () => {
    expect(summarizeRtt([])).toBeNull();
    expect(summarizeRtt([10, 20, 60])).toEqual({ lastMs: 60, averageMs: 30, maxMs: 60 });
  });
});

describe("接続テストのメッセージ（相手から届くものは信用しない）", () => {
  it("正しい形のものだけを受け付ける", () => {
    const ping = serializeTestMessage({ t: "ping", id: 3 });
    expect(parseTestMessage(ping)).toEqual({ t: "ping", id: 3 });
    expect(parseTestMessage(JSON.stringify({ t: "pong", id: 4 }))).toEqual({ t: "pong", id: 4 });
    for (const bad of [
      42,
      "not json",
      "[]",
      "null",
      JSON.stringify({ t: "ping", id: -1 }),
      JSON.stringify({ t: "ping", id: 1.5 }),
      JSON.stringify({ t: "ping", id: "1" }),
      JSON.stringify({ t: "text" }),
      JSON.stringify({ t: "hello", device: 1 }),
      JSON.stringify({ t: "role", roleId: "WEREWOLF" }),
      JSON.stringify({ t: "text", body: "x".repeat(3000) }),
    ]) {
      expect(parseTestMessage(bad), String(bad)).toBeNull();
    }
  });

  it("文字は制御文字を除き、長さを切る", () => {
    const message = parseTestMessage(
      JSON.stringify({ t: "text", body: `a\u0000b\nc${"x".repeat(500)}` }),
    );
    expect(message?.t).toBe("text");
    if (message?.t !== "text") return;
    expect(message.body.startsWith("a b c")).toBe(true);
    expect(message.body.length).toBe(200);
  });
});

describe("接続テストの結果テキスト", () => {
  const snapshot: TestSnapshot = {
    role: "HOST",
    session: "AB12",
    wakeLock: "ON",
    peers: [
      {
        slot: 1,
        attempt: 2,
        phase: "OPEN",
        code: "WG1OAB121.Z" + "0".repeat(400),
        connectionState: "connected",
        iceState: "connected",
        localCandidates: "host/udp/mDNS×1",
        remoteCandidates: "host/udp/IPv4 私設×1",
        route: "host/udp/mDNS ↔ host/udp/IPv4 私設",
        connectMs: 1600,
        rtt: { lastMs: 12, averageMs: 15, maxMs: 40 },
        pingsSent: 30,
        pongsReceived: 29,
        lost: 1,
        silent: false,
        messagesIn: 2,
        messagesOut: 3,
        lastMessage: "テスト 1",
        remoteDevice: "Android 15 / Chrome 131",
        error: null,
      },
    ],
    log: Array.from({ length: 100 }, (_, i) => ({ at: i * 1000, text: `出来事 ${i}` })),
  };

  it("必要な項目を含み、記録は最後の数件だけ", () => {
    const report = buildReport(snapshot, {
      createdAt: "2026/12/9 20:00:00 JST",
      device: "iPhone iOS 18.2 / Safari 18.2",
      userAgent: "UA",
      standalone: true,
      online: false,
      appVersion: "abc1234",
    });
    expect(report).toContain("役割: ホスト");
    expect(report).toContain("起動: ホーム画面から");
    expect(report).toContain("インターネット: なし");
    expect(report).toContain("[ゲスト 1] 接続済み（2 回目）");
    expect(report).toContain("接続まで: 1.6 秒");
    expect(report).toContain("往復時間: 直近 12ms / 平均 15ms / 最大 40ms");
    expect(report).toContain("ping: 送信 30 / 応答 29 / 応答なし 1");
    expect(report).toContain("QR の文字数: 411");
    expect(report).toContain("+99.0s 出来事 99");
    expect(report).not.toContain("出来事 19\n");
    expect(report).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
  });
});
