import type { GmMode } from "../constants/gm-modes";
import type { GamePhase } from "../constants/phases";
import type { RoomSettings } from "../schemas/settings";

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
  /** ルームの設定（参加者全員に公開する。P-38）。 */
  settings: RoomSettings;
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
  | {
      kind: "GM";
      gmId: string;
      /** GM がプレイヤーとしても参加しているときの、そのプレイヤー ID（AUTO_GM。P-39）。 */
      playerId: string | null;
    }
  | {
      kind: "PLAYER";
      playerId: string;
      displayName: string;
      /** ルームの GM 本人か（GM のロビー画面から参加した人。GM メニューを出す。P-39）。 */
      isGm: boolean;
    };

/**
 * ゲームの画面情報（受信者ごとの投影。P-35）。
 * 中身の型は game-engine の `ViewerGameView`。shared は game-engine に依存しない作りなので、
 * ここでは形だけを決める（受け取った側で game-engine の型として扱う）。
 */
export interface GameViewPayload {
  kind: "PLAYER" | "SPECTATOR" | "GM";
  view: object;
}

/** 接続時・再接続時に送る、受信者ごとに投影済みの状態。 */
export interface RoomSnapshot {
  you: ViewerSelfView;
  room: RoomPublicView;
  players: PlayerPublicView[];
  /** ゲーム中・終了後の画面情報。ロビーでは null。 */
  game: GameViewPayload | null;
  /** この受信者のイベントストリームの最新番号。 */
  lastSequence: number;
  serverTime: number;
}
