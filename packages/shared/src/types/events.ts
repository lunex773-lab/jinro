import type { GameViewPayload, PlayerPublicView, RoomPublicView, RoomSnapshot } from "./room";

/**
 * イベント封筒（v1.0.0 13.2）。
 *
 * sequence は「受信者ごとのストリーム」内の連番とする。ルーム全体の通し番号にすると、
 * 自分に届かなかった番号の欠けから「誰かに秘密イベントが送られた」ことが分かってしまうため
 * （UNAS 第10章 10・12）。
 */
export interface GameEventEnvelope<TType extends string = string, TPayload = unknown> {
  eventId: string;
  roomId: string;
  eventType: TType;
  sequence: number;
  phaseVersion: number;
  /** ISO 8601（サーバー時刻）。 */
  timestamp: string;
  payload: TPayload;
}

/** サーバー → クライアントのイベント。 */
export type ServerEventPayloads = {
  PLAYER_JOINED: { player: PlayerPublicView };
  /** 退出・GM による削除（開始前のみ）。 */
  PLAYER_LEFT: { playerId: string };
  /** ルームの情報（設定・開始・終了・もう一度遊ぶ・ルームコード）が変わった。 */
  ROOM_UPDATED: { room: RoomPublicView };
  /**
   * 受信者の画面情報が変わった（P-35）。変わった人にだけ届く。もう一度遊ぶときは null。
   * pad は通信サイズをそろえるための詰め物（P-42）で、中身は使わない。
   */
  GAME_UPDATED: { game: GameViewPayload | null; pad?: string };
};

export type ServerEventType = keyof ServerEventPayloads;

export type ServerEvent = {
  [K in ServerEventType]: GameEventEnvelope<K, ServerEventPayloads[K]>;
}[ServerEventType];

/**
 * 接続状態の通知（v1.0.0 13.2 の PLAYER_RECONNECTED と、追加の PLAYER_DISCONNECTED）。
 * 役職とは無関係の公開情報で、再接続時はスナップショットの connected で復元できる。
 * そのためイベントストリームには保存せず、その場で送るだけにする
 * （Free プランの書き込み行数の節約。D-016）。
 */
export interface PresenceMessage {
  type: "PRESENCE";
  eventType: "PLAYER_RECONNECTED" | "PLAYER_DISCONNECTED";
  playerId: string;
}

/** WebSocket でサーバーが送るメッセージ。 */
export type ServerMessage =
  | { type: "SNAPSHOT"; snapshot: RoomSnapshot; missedEvents: ServerEvent[] }
  | { type: "EVENT"; event: ServerEvent }
  | PresenceMessage
  /** 操作を受け付けた（P-36）。 */
  | { type: "ACK"; commandId: string }
  /** commandId があれば、その操作が拒否されたことを表す。 */
  | { type: "ERROR"; code: string; message: string; commandId?: string };

/** WebSocket の死活確認（DO の自動応答で返す。DO を起こさない）。 */
export const WS_PING = "ping";
export const WS_PONG = "pong";
