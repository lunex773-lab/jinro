import type { GmMode } from "@werewolf-gm/shared";

export interface RoomRow {
  id: string;
  code: string;
  gm_id: string;
  gm_mode: GmMode;
  status: "OPEN" | "IN_GAME" | "FINISHED" | "CANCELLED" | "EXPIRED";
  created_at: number;
}

/** コードが進行中のルームと重複したら false（UNIQUE 制約違反）。 */
export async function tryInsertRoom(
  db: D1Database,
  params: { id: string; code: string; gmId: string; gmMode: GmMode; now: number },
): Promise<boolean> {
  try {
    await db
      .prepare(
        `INSERT INTO rooms (id, code, gm_id, gm_mode, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'OPEN', ?, ?)`,
      )
      .bind(params.id, params.code, params.gmId, params.gmMode, params.now, params.now)
      .run();
    return true;
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) return false;
    throw error;
  }
}

export async function deleteRoom(db: D1Database, id: string): Promise<void> {
  await db.prepare(`DELETE FROM rooms WHERE id = ?`).bind(id).run();
}

export async function findActiveRoomByCode(db: D1Database, code: string): Promise<RoomRow | null> {
  return db
    .prepare(
      `SELECT id, code, gm_id, gm_mode, status, created_at FROM rooms
       WHERE code = ? AND status IN ('OPEN', 'IN_GAME')`,
    )
    .bind(code)
    .first<RoomRow>();
}

export async function findRoomById(db: D1Database, id: string): Promise<RoomRow | null> {
  return db
    .prepare(`SELECT id, code, gm_id, gm_mode, status, created_at FROM rooms WHERE id = ?`)
    .bind(id)
    .first<RoomRow>();
}

export async function listRoomsByGm(
  db: D1Database,
  gmId: string,
  limit: number,
): Promise<RoomRow[]> {
  const result = await db
    .prepare(
      `SELECT id, code, gm_id, gm_mode, status, created_at FROM rooms
       WHERE gm_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(gmId, limit)
    .all<RoomRow>();
  return result.results;
}
