-- WEREWOLF GM D1 初期スキーマ（Phase 1）
-- D1 は検索・履歴・監査用。ゲーム状態の正本は Room Durable Object（v1.0.0 15.2）。
-- v1.0.0 12.1 の users は D-019 により gm_identities に置き換えた。

CREATE TABLE gm_identities (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  gm_id TEXT NOT NULL REFERENCES gm_identities(id),
  gm_mode TEXT NOT NULL CHECK (gm_mode IN ('HUMAN_GM', 'AUTO_GM', 'HYBRID_GM')),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'IN_GAME', 'FINISHED', 'CANCELLED', 'EXPIRED')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 進行中のルームの間でだけコードを一意にする（終了したルームのコードは再利用できる）。
CREATE UNIQUE INDEX rooms_active_code ON rooms (code) WHERE status IN ('OPEN', 'IN_GAME');
CREATE INDEX rooms_gm_created ON rooms (gm_id, created_at DESC);

CREATE TABLE players (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id),
  display_name TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  left_at INTEGER
);

CREATE INDEX players_room ON players (room_id);

-- 操作監査ログ。detail に秘密情報（トークン・役職・能力対象）を入れない。
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  room_id TEXT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('GM', 'PLAYER', 'SYSTEM')),
  actor_id TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX audit_logs_room_created ON audit_logs (room_id, created_at);
