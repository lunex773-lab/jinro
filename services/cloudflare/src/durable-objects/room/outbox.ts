/**
 * DO → D1 の書き出し（アウトボックス方式。§2.2）。
 * 状態変更と同じ SQLite トランザクションで outbox に積み、後から D1 に書く。
 * D1 側は INSERT OR IGNORE / 冪等な UPDATE にして、再送されても結果が変わらないようにする。
 * payload に秘密情報（トークン・役職・能力対象）を入れてはならない。
 */
export type OutboxMessage =
  | {
      kind: "PLAYER_JOINED";
      playerId: string;
      roomId: string;
      displayName: string;
      joinedAt: number;
    }
  | { kind: "PLAYER_LEFT"; playerId: string; leftAt: number }
  /** ルームの状態（とルームコード）の更新。もう一度遊ぶときはコードが変わることがある（P-46）。 */
  | {
      kind: "ROOM_STATUS";
      roomId: string;
      status: "OPEN" | "IN_GAME" | "FINISHED" | "CANCELLED";
      code: string;
      updatedAt: number;
    }
  | {
      kind: "AUDIT";
      id: string;
      roomId: string;
      actorKind: "GM" | "PLAYER" | "SYSTEM";
      actorId: string | null;
      action: string;
      detail: Record<string, string | number | boolean | null> | null;
      createdAt: number;
    };

export function enqueue(storage: DurableObjectStorage, message: OutboxMessage, now: number): void {
  storage.sql.exec(
    `INSERT INTO outbox (kind, payload, created_at) VALUES (?, ?, ?)`,
    message.kind,
    JSON.stringify(message),
    now,
  );
}

export function toD1Statement(db: D1Database, message: OutboxMessage): D1PreparedStatement {
  switch (message.kind) {
    case "PLAYER_JOINED":
      return db
        .prepare(
          `INSERT OR IGNORE INTO players (id, room_id, display_name, joined_at) VALUES (?, ?, ?, ?)`,
        )
        .bind(message.playerId, message.roomId, message.displayName, message.joinedAt);
    case "PLAYER_LEFT":
      return db
        .prepare(`UPDATE players SET left_at = ? WHERE id = ? AND left_at IS NULL`)
        .bind(message.leftAt, message.playerId);
    case "ROOM_STATUS":
      return db
        .prepare(`UPDATE rooms SET status = ?, code = ?, updated_at = ? WHERE id = ?`)
        .bind(message.status, message.code, message.updatedAt, message.roomId);
    case "AUDIT":
      return db
        .prepare(
          `INSERT OR IGNORE INTO audit_logs (id, room_id, actor_kind, actor_id, action, detail, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          message.id,
          message.roomId,
          message.actorKind,
          message.actorId,
          message.action,
          message.detail === null ? null : JSON.stringify(message.detail),
          message.createdAt,
        );
  }
}

/** 何度送っても失敗する行は、この回数で諦めてログに残す。 */
export const MAX_OUTBOX_ATTEMPTS = 10;
export const OUTBOX_BATCH_SIZE = 50;
export const OUTBOX_RETRY_DELAY_MS = 30_000;
