import { formatElapsed, type RttSummary } from "./diagnostics";

/**
 * 接続テストの画面の状態と、共有用の結果テキスト（純粋な関数。ユニットテストする）。
 * DOM の型に依存しないよう、状態は文字列で持つ。
 */

export type TestRole = "HOST" | "GUEST";

/**
 * PREPARING: 接続情報を作っている / SHOWING_CODE: QR を表示して相手が読むのを待っている /
 * CONNECTING: 相手の接続情報を受け取り、つながるのを待っている / OPEN: つながった /
 * CLOSED: 切れた / FAILED: つながらなかった
 */
export type PeerPhase = "PREPARING" | "SHOWING_CODE" | "CONNECTING" | "OPEN" | "CLOSED" | "FAILED";

export interface PeerSnapshot {
  slot: number;
  attempt: number;
  phase: PeerPhase;
  /** 相手に読んでもらう接続情報（QR コードの中身）。 */
  code: string | null;
  connectionState: string;
  iceState: string;
  localCandidates: string;
  remoteCandidates: string;
  /** 使われている経路（例: `host/udp/mDNS ↔ host/udp/IPv4 私設`）。 */
  route: string | null;
  /** ホストが相手の QR を読んでから、つながるまで（ミリ秒）。 */
  connectMs: number | null;
  rtt: RttSummary | null;
  pingsSent: number;
  pongsReceived: number;
  lost: number;
  /** 6 秒以上、相手から何も届いていない。 */
  silent: boolean;
  messagesIn: number;
  messagesOut: number;
  lastMessage: string | null;
  remoteDevice: string | null;
  error: string | null;
}

export type WakeLockStatus = "UNSUPPORTED" | "OFF" | "ON" | "ERROR";

export interface LogEntry {
  /** テスト開始からのミリ秒。 */
  at: number;
  text: string;
}

export interface TestSnapshot {
  role: TestRole | null;
  session: string;
  peers: readonly PeerSnapshot[];
  log: readonly LogEntry[];
  wakeLock: WakeLockStatus;
}

export interface ReportEnvironment {
  /** 結果を作った日時（表示用の文字列）。 */
  createdAt: string;
  device: string;
  userAgent: string;
  standalone: boolean;
  online: boolean;
  appVersion: string;
}

export const PHASE_LABELS: Record<PeerPhase, string> = {
  PREPARING: "準備中",
  SHOWING_CODE: "QR の読み取り待ち",
  CONNECTING: "接続中",
  OPEN: "接続済み",
  CLOSED: "切断",
  FAILED: "失敗",
};

const WAKE_LOCK_LABELS: Record<WakeLockStatus, string> = {
  UNSUPPORTED: "非対応",
  OFF: "使っていない",
  ON: "使用中",
  ERROR: "失敗",
};

export function peerLabel(role: TestRole | null, slot: number): string {
  return role === "GUEST" ? "ホスト" : `ゲスト ${slot}`;
}

function peerLines(role: TestRole | null, peer: PeerSnapshot): string[] {
  const rtt =
    peer.rtt === null
      ? "なし"
      : `直近 ${peer.rtt.lastMs}ms / 平均 ${peer.rtt.averageMs}ms / 最大 ${peer.rtt.maxMs}ms`;
  return [
    `[${peerLabel(role, peer.slot)}] ${PHASE_LABELS[peer.phase]}（${peer.attempt} 回目）`,
    `  相手の端末: ${peer.remoteDevice ?? "不明"}`,
    `  接続まで: ${peer.connectMs === null ? "-" : `${(peer.connectMs / 1000).toFixed(1)} 秒`}`,
    `  状態: connection=${peer.connectionState} ice=${peer.iceState}`,
    `  経路: ${peer.route ?? "未確定"}`,
    `  自分の候補: ${peer.localCandidates}`,
    `  相手の候補: ${peer.remoteCandidates}`,
    `  往復時間: ${rtt}`,
    `  ping: 送信 ${peer.pingsSent} / 応答 ${peer.pongsReceived} / 応答なし ${peer.lost}`,
    `  テスト送信: 送信 ${peer.messagesOut} / 受信 ${peer.messagesIn}`,
    `  QR の文字数: ${peer.code?.length ?? "-"}`,
    ...(peer.error === null ? [] : [`  エラー: ${peer.error}`]),
  ];
}

/** 共有用の結果テキスト。IP アドレスは含めない（候補は種類だけ）。 */
export function buildReport(
  snapshot: TestSnapshot,
  env: ReportEnvironment,
  maxLogLines = 80,
): string {
  const log = snapshot.log.slice(-maxLogLines);
  return [
    "WEREWOLF GM 接続テスト結果",
    `日時: ${env.createdAt}`,
    `アプリ: ${env.appVersion}`,
    `端末: ${env.device}`,
    `UA: ${env.userAgent}`,
    `起動: ${env.standalone ? "ホーム画面から" : "ブラウザ"}`,
    `インターネット: ${env.online ? "あり" : "なし"}（端末の判定）`,
    `役割: ${snapshot.role === "HOST" ? "ホスト" : snapshot.role === "GUEST" ? "ゲスト" : "未選択"}`,
    `画面を消さない: ${WAKE_LOCK_LABELS[snapshot.wakeLock]}`,
    "",
    ...(snapshot.peers.length === 0
      ? ["接続相手: なし"]
      : snapshot.peers.flatMap((peer) => peerLines(snapshot.role, peer))),
    "",
    `記録（最後の ${log.length} 件）:`,
    ...log.map((entry) => `${formatElapsed(entry.at)} ${entry.text}`),
  ].join("\n");
}
