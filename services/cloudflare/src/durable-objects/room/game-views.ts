import type { GameState } from "@werewolf-gm/game-engine";
import { gmView, participantView } from "@werewolf-gm/game-engine";
import type { GameViewPayload, Viewer } from "@werewolf-gm/shared";
import { viewerStreamKey } from "@werewolf-gm/shared";

/**
 * 受信者ごとの画面情報（P-35）。ゲームの状態そのものは誰にも渡さず、
 * game-engine の投影を通したものだけを送る（P-19）。
 */
export interface RenderedView {
  value: GameViewPayload | null;
  /** 比較と長さの計算に使う JSON。 */
  json: string;
}

export function renderView(game: GameState | null, viewer: Viewer): RenderedView {
  let value: GameViewPayload | null = null;
  if (game !== null) {
    value =
      viewer.kind === "GM"
        ? { kind: "GM", view: gmView(game) }
        : participantView(game, viewer.playerId);
  }
  return { value, json: JSON.stringify(value) };
}

/** 全受信者の画面情報（ストリームキー → 画面情報）。 */
export function renderAll(game: GameState | null, viewers: readonly Viewer[]) {
  const views = new Map<string, RenderedView>();
  for (const viewer of viewers) views.set(viewerStreamKey(viewer), renderView(game, viewer));
  return views;
}

/** 画面情報が変わった受信者のストリームキー（処理前になかった受信者は変わったものとして扱う）。 */
export function changedStreams(
  before: ReadonlyMap<string, RenderedView>,
  after: ReadonlyMap<string, RenderedView>,
): string[] {
  const changed: string[] = [];
  for (const [streamKey, view] of after) {
    if (before.get(streamKey)?.json !== view.json) changed.push(streamKey);
  }
  return changed;
}

/** 詰め物の単位（バイト。P-42）。 */
export const PADDING_BLOCK_BYTES = 1024;
/** `,"pad":""` の長さ。 */
const PAD_FIELD_OVERHEAD = 9;

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** 夜と夜明けは、役職によって届くデータの大きさが違わないよう、全員分を同じ長さにそろえる（P-42）。 */
export function needsPadding(game: GameState | null): boolean {
  const phase = game?.phase.phase;
  return phase === "NIGHT" || phase === "NIGHT_RESOLUTION";
}

/**
 * そろえる長さ（バイト）。全受信者の `{"game":…}` のうち最も長いものに詰め物の項目を足し、
 * 1KB 単位に切り上げる。
 */
export function paddingTarget(views: ReadonlyMap<string, RenderedView>): number {
  let longest = 0;
  for (const view of views.values()) {
    longest = Math.max(longest, byteLength(`{"game":${view.json}}`) + PAD_FIELD_OVERHEAD);
  }
  return Math.ceil(longest / PADDING_BLOCK_BYTES) * PADDING_BLOCK_BYTES;
}

/** `{"game":…,"pad":"   "}` がちょうど target バイトになる詰め物。足りなければ空文字。 */
export function padFor(view: RenderedView, target: number): string {
  const base = byteLength(`{"game":${view.json}}`) + PAD_FIELD_OVERHEAD;
  return " ".repeat(Math.max(0, target - base));
}
