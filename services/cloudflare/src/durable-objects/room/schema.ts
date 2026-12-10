/**
 * Room DO の SQLite スキーマ。DO Storage がゲーム状態の正本（v1.0.0 15.2 / UNAS 8.4）。
 * 変更するときは SCHEMA_VERSION を上げ、migrateSchema に移行処理を追加する。
 */
const SCHEMA_VERSION = 2;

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
    if (current < 2) {
      // Phase 4: GM 本人の参加（P-39）、画面情報イベントの整理（P-35）、操作の再送判定（P-36）。
      storage.sql.exec(`
        ALTER TABLE players ADD COLUMN is_gm INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE streams ADD COLUMN event_type TEXT NOT NULL DEFAULT '';
        CREATE TABLE IF NOT EXISTS commands (
          command_id TEXT PRIMARY KEY,
          stream_key TEXT NOT NULL,
          response TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
      `);
    }
    storage.kv.put("schema_version", SCHEMA_VERSION);
  });
}
