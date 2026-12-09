import type { PlayerPublicView, RoomPublicView, RoomSnapshot } from "./room";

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

/** サーバー → クライアントのイベント（Phase 1 時点）。 */
export type ServerEventPayloads = {
  PLAYER_JOINED: { player: PlayerPublicView };
  PLAYER_LEFT: { playerId: string };
  PLAYER_RECONNECTED: { playerId: string };
  /** v1.0.0 13.2 に追加。接続が切れたことを示す（役職とは無関係の公開情報）。 */
  PLAYER_DISCONNECTED: { playerId: string };
  ROOM_UPDATED: { room: RoomPublicView };
};

export type ServerEventType = keyof ServerEventPayloads;

export type ServerEvent = {
  [K in ServerEventType]: GameEventEnvelope<K, ServerEventPayloads[K]>;
}[ServerEventType];

/** WebSocket でサーバーが送るメッセージ。 */
export type ServerMessage =
  | { type: "SNAPSHOT"; snapshot: RoomSnapshot }
  | { type: "EVENT"; event: ServerEvent }
  | { type: "ERROR"; code: string; message: string };

/** WebSocket の死活確認（DO の自動応答で返す。DO を起こさない）。 */
export const WS_PING = "ping";
export const WS_PONG = "pong";
