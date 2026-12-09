/**
 * 権限（v1.0.0 4.3）。
 * - GM: ルーム作成者。全体管理・秘密情報閲覧（D-002 のロック中を除く）
 * - PLAYER: 参加者。生存中は自分に許可された操作のみ。死亡後は Spectator（UNAS 第6章）
 * - OBSERVER: 参加していない観戦者（将来機能）
 * - SYSTEM: ゲームエンジン内部の処理
 */
export const AUTHORITIES = ["GM", "PLAYER", "OBSERVER", "SYSTEM"] as const;
export type Authority = (typeof AUTHORITIES)[number];

/** WebSocket・REST の受信者。サーバーはこの単位で情報を投影（projection）して返す。 */
export type Viewer = { kind: "GM"; gmId: string } | { kind: "PLAYER"; playerId: string };

/** 受信者ごとのイベントストリームを識別するキー。 */
export function viewerStreamKey(viewer: Viewer): string {
  return viewer.kind === "GM" ? "gm" : `player:${viewer.playerId}`;
}
