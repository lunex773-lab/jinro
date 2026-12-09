# アーキテクチャ（architecture.md）

最終更新: 2026-12-09（Phase 1 完了時点）。決定の経緯は `decisions.md` を参照。

## 1. 全体構成

```
スマホ / PC のブラウザ（React SPA）
        │  HTTPS（REST: /api/*）・WSS（/api/rooms/:id/ws）  ※同一オリジン（D-020）
        ▼
Cloudflare Worker「werewolf-gm」
  ├─ Static Assets … apps/web のビルド成果物（/api/* 以外。Worker を通らない）
  └─ Hono（/api/*）… 入力検証・認証・Origin 検証・ルーティング
        │                         │
        │ RPC / WebSocket 転送     │ SQL
        ▼                         ▼
Room Durable Object（ルームごと）   D1（索引・履歴・監査）
  SQLite Storage = ゲーム状態の正本  ◀── Outbox で非同期に反映
  WebSocket Hibernation
  内部スケジューラー（Alarm 1 本）
```

- **正本は Room DO**（v1.0.0 15.2 / UNAS 8.4）。D1 は検索・一覧・監査用で、DO から Outbox 経由で結果整合的に反映する。
- **クライアントは表示だけ**を行う。勝敗・役職・タイマー・能力の判定はすべてサーバー（DO）で行う。

## 2. リポジトリ構成

| パス                   | 内容                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `packages/shared`      | 画面とサーバーで共有する型・定数・Zod スキーマ（フェーズ、エラーコード、イベント封筒） |
| `packages/game-engine` | ゲームエンジン（純粋関数）。Phase 1 は State Machine のみ                              |
| `services/cloudflare`  | Worker（Hono）・Room DO・D1 マイグレーション・`wrangler.toml`                          |
| `apps/web`             | React + Vite の SPA（D-017）                                                           |
| `tests/`               | `unit`（Node）、`integration`・`security`（workerd）、`e2e`（Playwright）              |
| `.github/workflows`    | `ci.yml`・`deploy.yml`（`deployment.md`）                                              |
| `docs/`                | 設計書原文（`spec/`）と開発記録                                                        |

ゲームエンジンは Cloudflare にも React にも依存しない。将来ネイティブアプリを作るときも、サーバー・エンジン・共有型はそのまま使える（D-017）。

## 3. 認証と権限（D-019 / D-020）

| 主体   | 識別方法                                                                                | Cookie                                            |
| ------ | --------------------------------------------------------------------------------------- | ------------------------------------------------- |
| GM     | 初回利用時に発行する GM トークン（256bit 乱数）。D1 の `gm_identities` にハッシュを保存 | `wg_gm`（Path=`/api`）                            |
| 参加者 | ルーム参加時に発行する参加トークン（256bit 乱数）。DO の `players` にハッシュを保存     | `wg_p_<ルームID>`（Path=`/api/rooms/<ルームID>`） |

- Cookie は **HttpOnly・SameSite=Strict**、HTTPS では Secure。JavaScript からトークンは読めない。
- サーバーには **SHA-256 ハッシュだけ**を保存する。トークンはログにも出さない。
- 参加者の Cookie はルームごとに Path を分けているので、1 台で複数ルームに参加できる。
- **CSRF 対策**: SameSite=Strict に加え、GET 以外のリクエストと WebSocket 接続で Origin ヘッダーを検証する（同一オリジンまたは `TRUSTED_ORIGINS` のみ許可）。
- **WebSocket**: Worker が Cookie で認証し、DO には Worker が組み立てた内部ヘッダー（`X-WG-Internal-Auth`）だけを渡す。クライアントのヘッダーは DO に素通しさせない。
- 存在しないルーム ID では DO を作らない（先に D1 で存在を確認する）。

## 4. Room Durable Object

`services/cloudflare/src/durable-objects/room/`

### 4.1 状態

- DO の SQLite に `players`・`streams`・`outbox`・`timers` を持つ（`database.md`）。ルーム情報とフェーズは KV ストレージに持つ。
- スキーマは `schema_version` で管理し、起動時に移行する。
- フェーズ遷移は `packages/game-engine` の State Machine（`transitionPhase`）だけを通す。`phaseVersion` で古い操作を拒否する。

### 4.2 イベント配信（受信者ごとの投影）

- 変更は `publish()` で「受信者ごとの投影関数」を通してイベントにする。投影結果が `null` の受信者には、そのイベントは存在しない。
- **イベント番号（sequence）は受信者ごとに振る**。共通の連番にすると、番号の飛びから「自分に見えないイベントがあった」ことが漏れるため。
- 受信者ごとのイベントは `streams` に保存し、再接続時に `HELLO{lastSequence}` を受けて **スナップショット＋取りこぼしたイベント**を返す（最大 500 件）。
- 送信は DB のトランザクション確定後（`afterCommit`）に行う。
- 接続・切断（PRESENCE）は保存しない一時メッセージとして送る（Free プランの書き込み量を節約。D-016）。

### 4.3 WebSocket

- WebSocket Hibernation API を使う。接続にはタグ（`gm` / `player:<id>`）と添付情報を付け、休止から復帰しても受信者を特定できる。
- `ping` には `setWebSocketAutoResponse` で `pong` を返す（DO を起こさない）。
- 1 接続あたり 10 秒で 40 通を超えたら 1008 で切断する。4096 文字を超えるメッセージや不正な JSON には `ERROR` を返して処理しない。
- 退出したプレイヤーの接続は 4001 で閉じる（クライアントは再接続しない）。

### 4.4 タイマー（内部スケジューラー）

- DO の Alarm は 1 本しか設定できないため、`timers` テーブルに複数のタイマーを持ち、最も早い時刻を Alarm に設定する（P-02）。
- Phase 1 で使っているのは Outbox の再送タイマーだけ。夜・投票の締切は Phase 2 でここに載せる。

### 4.5 Outbox（DO → D1）

- D1 に反映すべき変更（参加・退出・監査ログ）は、ゲーム状態と同じトランザクションで `outbox` に積む。
- 確定後に D1 へバッチで書き込む。失敗したら 30 秒後に再送し、10 回失敗したら破棄してエラーログを出す。
- D1 への書き込みは冪等（`INSERT OR IGNORE`・条件付き `UPDATE`）。

### 4.6 レート制限

- 参加: 1 ルームあたり 1 分 30 回（DO のメモリ上で数える）。
- WebSocket: 上記 4.3。

## 5. Web アプリ（apps/web）

- React 19 + Vite + react-router + Zustand。文言は `src/i18n/ja.ts` に集約（D-005）。
- `services/api.ts`: REST クライアント。エラーコードを日本語の文言に変換する。
- `services/room-socket.ts`: WebSocket。指数バックオフで再接続し、画面復帰・回線復帰時はすぐ再接続する。25 秒ごとに `ping`。3 回続けて失敗したら REST で権限を確認し、権限がなければ再接続をやめる。
- `stores/room-store.ts`: スナップショットとイベントを適用する。番号の飛びを見つけたら再同期を要求する。
- `components/PrivacyShield.tsx`: ゲーム中は、画面が裏に回ったときに内容を隠し、タップするまで表示しない（ロビーでは無効）。
- セキュリティヘッダー（CSP、`X-Frame-Options: DENY` など）は `public/_headers` で付ける。

## 6. 環境

| 環境       | Worker 名           | D1                    | 用途                          |
| ---------- | ------------------- | --------------------- | ----------------------------- |
| local      | `werewolf-gm-local` | ローカル（Miniflare） | `wrangler dev`・テスト        |
| dev        | `werewolf-gm-dev`   | `werewolf-gm-dev`     | main への push で自動デプロイ |
| production | `werewolf-gm`       | `werewolf-gm-prod`    | 手動実行でデプロイ            |

設定は `services/cloudflare/wrangler.toml` の `[env.dev]` / `[env.production]`。手順は `deployment.md`。
