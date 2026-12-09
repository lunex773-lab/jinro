/**
 * Room DO の SQLite スキーマ。DO Storage がゲーム状態の正本（v1.0.0 15.2 / UNAS 8.4）。
 * 変更するときは SCHEMA_VERSION を上げ、migrateSchema に移行処理を追加する。
 */
const SCHEMA_VERSION = 1;

export function migrateSchema(storage: DurableObjectStorage): void {
  const current = storage.kv.get<number>("schema_version") ?? 0;
  if (current >= SCHEMA_VERSION) return;
  storage.transactionSync(() => {
    if (current < 1) {
      storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS players (
          player_id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          display_name_key TEXT NOT NULL UNIQUE,
          token_hash TEXT NOT NULL UNIQUE,
          joined_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS streams (
          stream_key TEXT NOT NULL,
          seq INTEGER NOT NULL,
          envelope TEXT NOT NULL,
          PRIMARY KEY (stream_key, seq)
        );
        CREATE TABLE IF NOT EXISTS outbox (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL,
          payload TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS timers (
          timer_key TEXT PRIMARY KEY,
          due_at INTEGER NOT NULL
        );
      `);
    }
    storage.kv.put("schema_version", SCHEMA_VERSION);
  });
}
