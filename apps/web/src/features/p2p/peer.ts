import { classifyAddress, type CandidateInfo } from "./diagnostics";

/**
 * WebRTC の接続（ホスト方式。phase2-plan §7）。
 *
 * - 中継サーバー（STUN / TURN）は使わない。インターネットのない Wi-Fi やテザリングで、
 *   同じネットワークにいる端末同士を直接つなぐ。
 * - 接続情報は QR コードで 1 回ずつ渡すので、候補（ICE candidate）を集め終えてから渡す。
 *   「集め終わった」の通知が来ない環境があるため、最初の候補から少し待って打ち切る。
 */
export const ICE_CONFIGURATION: RTCConfiguration = { iceServers: [] };
export const GATHER_SETTLE_MS = 1500;
export const GATHER_MAX_MS = 5000;

export function newPeerConnection(): RTCPeerConnection {
  return new RTCPeerConnection(ICE_CONFIGURATION);
}

/** 候補が集まるのを待って、ローカルの SDP を返す。setLocalDescription の前に呼ぶ。 */
function waitForCandidates(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(settleTimer);
      clearTimeout(maxTimer);
      pc.removeEventListener("icecandidate", onCandidate);
      pc.removeEventListener("icegatheringstatechange", onState);
      resolve();
    };
    const onCandidate = (event: RTCPeerConnectionIceEvent) => {
      if (event.candidate === null) finish();
      else settleTimer ??= setTimeout(finish, GATHER_SETTLE_MS);
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const maxTimer = setTimeout(finish, GATHER_MAX_MS);
    pc.addEventListener("icecandidate", onCandidate);
    pc.addEventListener("icegatheringstatechange", onState);
  });
}

function localSdp(pc: RTCPeerConnection): string {
  const sdp = pc.localDescription?.sdp;
  if (sdp === undefined || sdp === "") throw new Error("接続情報を作れませんでした。");
  return sdp;
}

/** ホスト側: オファーを作る（データチャネルは呼び出し側で先に作っておく）。 */
export async function createOfferSdp(pc: RTCPeerConnection): Promise<string> {
  const gathered = waitForCandidates(pc);
  await pc.setLocalDescription(await pc.createOffer());
  await gathered;
  return localSdp(pc);
}

/** ゲスト側: オファーを受け取り、アンサーを作る。 */
export async function createAnswerSdp(pc: RTCPeerConnection, offerSdp: string): Promise<string> {
  await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
  const gathered = waitForCandidates(pc);
  await pc.setLocalDescription(await pc.createAnswer());
  await gathered;
  return localSdp(pc);
}

/** ホスト側: アンサーを受け取る。 */
export async function acceptAnswerSdp(pc: RTCPeerConnection, answerSdp: string): Promise<void> {
  await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
}

export interface RouteInfo {
  local: CandidateInfo | null;
  remote: CandidateInfo | null;
  /** ICE が測った往復時間（ミリ秒）。ブラウザによっては出ない。 */
  rttMs: number | null;
}

type Stats = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function candidateFromStats(stats: Stats | undefined): CandidateInfo | null {
  if (stats === undefined) return null;
  return {
    type: text(stats.candidateType) ?? "?",
    protocol: text(stats.protocol) ?? "?",
    address: classifyAddress(text(stats.address) ?? text(stats.ip)),
  };
}

/** 実際に使われている経路（候補の組）。まだ決まっていなければ null。 */
export async function selectedRoute(pc: RTCPeerConnection): Promise<RouteInfo | null> {
  const report = await pc.getStats();
  const all = new Map<string, Stats>();
  report.forEach((value: Stats, key: string) => all.set(key, value));
  let pair: Stats | undefined;
  for (const stats of all.values()) {
    const pairId = text(stats.selectedCandidatePairId);
    if (stats.type === "transport" && pairId !== null) pair = all.get(pairId);
  }
  // transport に選ばれた組が出ないブラウザ向け。
  pair ??= [...all.values()].find(
    (s) =>
      s.type === "candidate-pair" &&
      (s.selected === true || (s.nominated === true && s.state === "succeeded")),
  );
  if (pair === undefined) return null;
  const rtt = pair.currentRoundTripTime;
  return {
    local: candidateFromStats(all.get(text(pair.localCandidateId) ?? "")),
    remote: candidateFromStats(all.get(text(pair.remoteCandidateId) ?? "")),
    rttMs: typeof rtt === "number" ? Math.round(rtt * 1000) : null,
  };
}
