import type { GmMode } from "../constants/gm-modes";
import type { GamePhase } from "../constants/phases";

/** 全参加者に公開してよいルーム情報。 */
export interface RoomPublicView {
  roomId: string;
  code: string;
  phase: GamePhase;
  phaseVersion: number;
  gmMode: GmMode;
  createdAt: number;
  /** サーバー時刻（epoch ms）。クライアントの時計は信用しない（v1.0.0 6.3）。 */
  deadlineAt: number | null;
  paused: boolean;
}

/** 全参加者に公開してよいプレイヤー情報。役職などの秘密情報は含めない。 */
export interface PlayerPublicView {
  playerId: string;
  displayName: string;
  joinedAt: number;
  connected: boolean;
}

/** 受信者本人の情報。 */
export type ViewerSelfView =
  | { kind: "GM"; gmId: string }
  | { kind: "PLAYER"; playerId: string; displayName: string };

/** 接続時・再接続時に送る、受信者ごとに投影済みの状態。 */
export interface RoomSnapshot {
  you: ViewerSelfView;
  room: RoomPublicView;
  players: PlayerPublicView[];
  /** この受信者のイベントストリームの最新番号。 */
  lastSequence: number;
  serverTime: number;
}
