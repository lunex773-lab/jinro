/**
 * 接続テストの診断情報（純粋な関数。ユニットテストする）。
 *
 * 結果はユーザーがチャットなどに貼り付けて共有するので、IP アドレスそのものは出さず、
 * 種類（mDNS・私設 IPv4 など）だけを出す。
 */

export type AddressKind =
  | "MDNS"
  | "IPV4_PRIVATE"
  | "IPV4_LINK_LOCAL"
  | "IPV4_SHARED"
  | "IPV4_LOOPBACK"
  | "IPV4_PUBLIC"
  | "IPV6_LINK_LOCAL"
  | "IPV6_UNIQUE_LOCAL"
  | "IPV6_LOOPBACK"
  | "IPV6_GLOBAL"
  | "HIDDEN"
  | "UNKNOWN";

export const ADDRESS_LABELS: Record<AddressKind, string> = {
  MDNS: "mDNS",
  IPV4_PRIVATE: "IPv4 私設",
  IPV4_LINK_LOCAL: "IPv4 リンクローカル",
  IPV4_SHARED: "IPv4 共有(CGNAT)",
  IPV4_LOOPBACK: "IPv4 ループバック",
  IPV4_PUBLIC: "IPv4 公開",
  IPV6_LINK_LOCAL: "IPv6 リンクローカル",
  IPV6_UNIQUE_LOCAL: "IPv6 ULA",
  IPV6_LOOPBACK: "IPv6 ループバック",
  IPV6_GLOBAL: "IPv6",
  HIDDEN: "非公開",
  UNKNOWN: "不明",
};

export interface CandidateInfo {
  /** host / srflx / prflx / relay */
  type: string;
  /** udp / tcp */
  protocol: string;
  address: AddressKind;
}

function ipv4Kind(address: string): AddressKind | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (match === null) return null;
  const [a, b] = [Number(match[1]), Number(match[2])];
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))
    return "IPV4_PRIVATE";
  if (a === 169 && b === 254) return "IPV4_LINK_LOCAL";
  if (a === 100 && b >= 64 && b <= 127) return "IPV4_SHARED";
  if (a === 127) return "IPV4_LOOPBACK";
  return "IPV4_PUBLIC";
}

/** アドレスの種類だけを返す（アドレスそのものは捨てる）。 */
export function classifyAddress(address: string | null | undefined): AddressKind {
  if (address === null || address === undefined || address === "") return "HIDDEN";
  const value = address
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (value.endsWith(".local")) return "MDNS";
  const v4 = ipv4Kind(value);
  if (v4 !== null) return v4;
  if (value.includes(":")) {
    if (value === "::1") return "IPV6_LOOPBACK";
    if (/^fe[89ab]/.test(value)) return "IPV6_LINK_LOCAL";
    if (/^f[cd]/.test(value)) return "IPV6_UNIQUE_LOCAL";
    return "IPV6_GLOBAL";
  }
  return "UNKNOWN";
}

/** `a=candidate:...` または `candidate:...` の 1 行を読む。 */
export function parseCandidate(line: string): CandidateInfo | null {
  const match = /^(?:a=)?candidate:\S+ \d+ (\S+) \d+ (\S+) \d+ typ (\S+)/i.exec(line.trim());
  if (match === null) return null;
  return {
    protocol: match[1]!.toLowerCase(),
    address: classifyAddress(match[2]),
    type: match[3]!.toLowerCase(),
  };
}

export function candidatesInSdp(sdp: string): CandidateInfo[] {
  return sdp
    .split(/\r?\n/)
    .map(parseCandidate)
    .filter((c): c is CandidateInfo => c !== null);
}

export function describeCandidate(candidate: CandidateInfo): string {
  return `${candidate.type}/${candidate.protocol}/${ADDRESS_LABELS[candidate.address]}`;
}

/** 例: `host/udp/mDNS×2, srflx/udp/IPv4 公開×1`。候補がなければ「なし」。 */
export function summarizeCandidates(candidates: readonly CandidateInfo[]): string {
  if (candidates.length === 0) return "なし";
  const counts = new Map<string, number>();
  for (const c of candidates) {
    const key = describeCandidate(c);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([key, n]) => `${key}×${n}`).join(", ");
}

/** 端末とブラウザの大まかな名前（例: `iPhone iOS 18.2 / Safari`）。 */
export function describeDevice(userAgent: string, maxTouchPoints = 0): string {
  const ua = userAgent;
  const iosVersion = /(?:iPhone|CPU) OS (\d+)[_.](\d+)/.exec(ua);
  let device: string;
  if (/iPhone/.test(ua)) {
    device = `iPhone${iosVersion ? ` iOS ${iosVersion[1]}.${iosVersion[2]}` : ""}`;
  } else if (/iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) {
    device = `iPad${iosVersion ? ` iPadOS ${iosVersion[1]}.${iosVersion[2]}` : ""}`;
  } else if (/Android/.test(ua)) {
    const version = /Android (\d+(?:\.\d+)?)/.exec(ua);
    device = `Android${version ? ` ${version[1]}` : ""}`;
  } else if (/Windows/.test(ua)) {
    device = "Windows";
  } else if (/Macintosh/.test(ua)) {
    device = "Mac";
  } else if (/Linux|CrOS/.test(ua)) {
    device = "Linux";
  } else {
    device = "不明な端末";
  }
  const browsers: [RegExp, string][] = [
    [/CriOS\/(\d+)/, "Chrome"],
    [/FxiOS\/(\d+)/, "Firefox"],
    [/EdgiOS\/(\d+)|EdgA\/(\d+)|Edg\/(\d+)/, "Edge"],
    [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
    [/Firefox\/(\d+)/, "Firefox"],
    [/Chrome\/(\d+)/, "Chrome"],
    [/Version\/(\d+(?:\.\d+)?).*Safari/, "Safari"],
  ];
  for (const [pattern, name] of browsers) {
    const match = pattern.exec(ua);
    if (match !== null) {
      const version = match.slice(1).find((v) => v !== undefined);
      return `${device} / ${name}${version ? ` ${version}` : ""}`;
    }
  }
  return `${device} / 不明なブラウザ`;
}

export interface RttSummary {
  lastMs: number;
  averageMs: number;
  maxMs: number;
}

export function summarizeRtt(samples: readonly number[]): RttSummary | null {
  if (samples.length === 0) return null;
  const total = samples.reduce((sum, v) => sum + v, 0);
  return {
    lastMs: Math.round(samples[samples.length - 1]!),
    averageMs: Math.round(total / samples.length),
    maxMs: Math.round(Math.max(...samples)),
  };
}

/** 経過時間の表示（例: `+12.3s`）。 */
export function formatElapsed(ms: number): string {
  return `+${(Math.max(0, ms) / 1000).toFixed(1)}s`;
}
