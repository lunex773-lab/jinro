# データベース（database.md）

最終更新: 2026-12-09（Phase 1 完了時点）

データは 2 か所に置く。

| 置き場所               | 役割                                                      | 一貫性                                   |
| ---------------------- | --------------------------------------------------------- | ---------------------------------------- |
| Room DO の SQLite / KV | **ゲーム状態の正本**。参加トークンのハッシュ、イベント列  | ルーム内で強い一貫性（トランザクション） |
| D1                     | GM のルーム一覧、ルームコードの索引、参加者履歴、監査ログ | DO から Outbox 経由で結果整合            |

秘密情報（参加トークン、Phase 2 以降の役職・能力対象）はゲーム中は DO にだけ置き、D1 には書かない（P-14）。

---

## 1. D1（`services/cloudflare/migrations/`）

マイグレーションは `wrangler d1 migrations apply DB` で適用する（CI・デプロイでは自動）。

### 0001_init.sql

#### gm_identities（GM 識別子。D-019 で v1.0.0 12.1 の `users` を置き換え）

| 列         | 型      | 説明                                   |
| ---------- | ------- | -------------------------------------- |
| id         | TEXT PK | GM ID（UUID）                          |
| token_hash | TEXT    | GM トークンの SHA-256（16 進）。UNIQUE |
| created_at | INTEGER | 作成時刻（Unix ミリ秒）                |
| revoked_at | INTEGER | 無効化した時刻（未使用。将来用）       |

#### rooms（ルーム）

| 列         | 型      | 説明                                                      |
| ---------- | ------- | --------------------------------------------------------- |
| id         | TEXT PK | ルーム ID（UUID）。DO の名前にも使う                      |
| code       | TEXT    | ルームコード（6 文字）                                    |
| gm_id      | TEXT FK | `gm_identities.id`                                        |
| gm_mode    | TEXT    | `HUMAN_GM` / `AUTO_GM` / `HYBRID_GM`                      |
| status     | TEXT    | `OPEN` / `IN_GAME` / `FINISHED` / `CANCELLED` / `EXPIRED` |
| created_at | INTEGER |                                                           |
| updated_at | INTEGER |                                                           |

- `rooms_active_code`: `status IN ('OPEN','IN_GAME')` の行だけで `code` を一意にする部分インデックス。終わったルームのコードは再利用できる。
- `rooms_gm_created`: GM ごとのルーム一覧用。
- ルームコードの文字は `ABCDEFGHJKMNPQRSTUVWXYZ23456789`（31 文字。0/O・1/I/L など紛らわしい文字を除外）。組み合わせは 31^6 ≒ 8.9 億。

#### players（参加者の履歴）

| 列           | 型      | 説明                      |
| ------------ | ------- | ------------------------- |
| id           | TEXT PK | プレイヤー ID（UUID）     |
| room_id      | TEXT FK | `rooms.id`                |
| display_name | TEXT    | 表示名                    |
| joined_at    | INTEGER |                           |
| left_at      | INTEGER | 退出時刻（在室中は NULL） |

トークンのハッシュは D1 には保存しない（DO だけが持つ）。

#### audit_logs（監査ログ）

| 列         | 型      | 説明                                                 |
| ---------- | ------- | ---------------------------------------------------- |
| id         | TEXT PK |                                                      |
| room_id    | TEXT    |                                                      |
| actor_kind | TEXT    | `GM` / `PLAYER` / `SYSTEM`                           |
| actor_id   | TEXT    |                                                      |
| action     | TEXT    | 例: `ROOM_CREATED`                                   |
| detail     | TEXT    | JSON。秘密情報（トークン・役職・能力対象）は入れない |
| created_at | INTEGER |                                                      |

---

## 2. Room DO（`services/cloudflare/src/durable-objects/room/schema.ts`）

### KV

| キー             | 内容                                                         |
| ---------------- | ------------------------------------------------------------ |
| `schema_version` | SQLite スキーマのバージョン（現在 1）                        |
| `room`           | ルーム情報（ID・コード・GM・モード・作成時刻・フェーズ状態） |

### SQLite

#### players

| 列               | 説明                                                   |
| ---------------- | ------------------------------------------------------ |
| player_id        | PK                                                     |
| display_name     | 表示名（前後の空白を除去、1〜20 文字、制御文字は不可） |
| display_name_key | 重複判定用の正規化した名前（NFKC・小文字化）。UNIQUE   |
| token_hash       | 参加トークンの SHA-256。UNIQUE                         |
| joined_at        |                                                        |

#### streams（受信者ごとのイベント列）

| 列         | 説明                                   |
| ---------- | -------------------------------------- |
| stream_key | `gm` または `player:<ID>`              |
| seq        | 受信者ごとの連番                       |
| envelope   | 投影済みの `GameEventEnvelope`（JSON） |

PK は `(stream_key, seq)`。

#### outbox（D1 への反映待ち）

| 列         | 説明                                      |
| ---------- | ----------------------------------------- |
| id         | 自動採番                                  |
| kind       | `PLAYER_JOINED` / `PLAYER_LEFT` / `AUDIT` |
| payload    | JSON                                      |
| attempts   | 失敗回数（10 回で破棄）                   |
| created_at |                                           |

#### timers（内部スケジューラー）

| 列        | 説明                                    |
| --------- | --------------------------------------- |
| timer_key | タイマー名（Phase 1 は `outbox-retry`） |
| due_at    | 実行時刻                                |

---

## 3. 今後の追加（Phase 2 以降の予定）

- DO: ゲーム状態、役職、`night_action_sessions`、`player_night_actions`、`private_night_action_payloads`（D-014）、投票。
- D1: ゲーム履歴（終了後に AES-GCM で暗号化して保存。P-14）。
