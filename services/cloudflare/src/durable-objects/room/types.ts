import type { PhaseState } from "@werewolf-gm/game-engine";
import type { GmMode, RoomSettings } from "@werewolf-gm/shared";

/** ルームの正本（DO Storage の "room" キー）。 */
export interface RoomRecord {
  roomId: string;
  code: string;
  gmId: string;
  gmMode: GmMode;
  createdAt: number;
  /** ロビーのフェーズ（ゲーム中・終了後はゲームの状態のフェーズを使う）。 */
  phase: PhaseState;
  /** ルームの設定（P-38）。Phase 1 で作ったルームにはないので、読み込み時に初期値を入れる。 */
  settings: RoomSettings;
}

/**
 * Worker が検証済み、または DO が検証すべき認証情報。
 * - GM: Worker が D1 で GM トークンを検証済み。DO はルームの所有者かを確認する
 * - PLAYER: 参加トークン（平文）。DO がハッシュを照合する
 */
export type ViewerAuth = { kind: "GM"; gmId: string } | { kind: "PLAYER"; token: string };

export interface InitRoomParams {
  roomId: string;
  code: string;
  gmId: string;
  gmMode: GmMode;
  now: number;
}

export interface JoinResult {
  playerId: string;
  displayName: string;
  token: string;
}

/** Worker → DO の WebSocket 接続要求で認証情報を渡す内部ヘッダー。 */
export const INTERNAL_AUTH_HEADER = "X-WG-Internal-Auth";
