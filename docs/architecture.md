# アーキテクチャ（architecture.md）

最終更新: 2026-12-09（Phase 2 実装完了時点）。決定の経緯は `decisions.md` を参照。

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
- **例外はオフラインモード**（D-023〜D-026）。サーバーを使わず、同じゲームエンジンを端末の中で動かす（§7・§8）。

## 2. リポジトリ構成

| パス                   | 内容                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `packages/shared`      | 画面とサーバーで共有する型・定数・Zod スキーマ（フェーズ、エラーコード、イベント封筒） |
| `packages/game-engine` | ゲームエンジン（純粋関数）。ルール定義・配役・夜・解決・投票・勝敗・投影（§7）         |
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

- DO の SQLite に `players`・`streams`・`outbox`・`timers`・`commands` を持つ（`database.md`）。ルーム情報（設定を含む）とゲームの状態（`GameState`）は KV ストレージに持つ。
- スキーマは `schema_version` で管理し、起動時に移行する（現在 2）。
- フェーズ遷移は `packages/game-engine` の State Machine（`transitionPhase`）とエンジン（`applyCommand`）だけを通す。`phaseVersion` で古い操作を拒否する。
- ゲームの勝敗・役職・能力・締切の判定はすべてサーバー（エンジン）が行い、端末は表示と操作の送信だけをする。

### 4.2 イベント配信（受信者ごとの投影）

- 変更は `publish()` で「受信者ごとの投影関数」を通してイベントにする。投影結果が `null` の受信者には、そのイベントは存在しない。
- **イベント番号（sequence）は受信者ごとに振る**。共通の連番にすると、番号の飛びから「自分に見えないイベントがあった」ことが漏れるため。
- 受信者ごとのイベントは `streams` に保存し、再接続時に `HELLO{lastSequence}` を受けて **スナップショット＋取りこぼしたイベント**を返す（最大 500 件）。
- 送信は DB のトランザクション確定後（`afterCommit`）に行う。
- 接続・切断（PRESENCE）は保存しない一時メッセージとして送る（Free プランの書き込み量を節約。D-016）。
- **ゲームの画面情報（P-35）**: 処理の前後で全受信者の画面情報（`game-views.ts`。エンジンの `participantView` / `gmView`）を作り、JSON が変わった受信者にだけ `GAME_UPDATED` を送る。ゲームの状態そのものは送らない。`GAME_UPDATED` はストリームごとに最新の 1 件だけを残す（`keepLatestOnly`）。
- **詰め物（P-42）**: 夜と夜明けは、全受信者の `GAME_UPDATED` を同じバイト数（最も長いものを 1KB 単位に切り上げ）にそろえる。役職や能力の有無で通信量が変わらないようにするため。端末から送る夜の操作も 512 文字にそろえる。

### 4.2b 操作の処理（P-36）

1. WebSocket で操作（`commandId`・`phaseVersion` 付き）を受け取る。`commands` テーブルに同じ ID があれば、前回の返事をそのまま返す。
2. 送った人（GM・GM 本人の参加者・参加者）と操作の種類から、許される操作かを確かめる（`game-commands.ts`）。
3. 1 つのトランザクションで「締切の処理（自動進行）→ 版の確認 → 操作 → 締切の処理 → 保存 → 配信の準備 → D1 への反映（Outbox）→ 次の締切のタイマー → 返事の保存」を行う。
4. 確定後に配信し、`ACK` か `ERROR`（`commandId` 付き）を返す。

### 4.3 WebSocket

- WebSocket Hibernation API を使う。接続にはタグ（`gm` / `player:<id>`）と添付情報を付け、休止から復帰しても受信者を特定できる。
- `ping` には `setWebSocketAutoResponse` で `pong` を返す（DO を起こさない）。
- 1 接続あたり 10 秒で 40 通を超えたら 1008 で切断する。4096 文字を超えるメッセージや不正な JSON には `ERROR` を返して処理しない。
- 退出したプレイヤーの接続は 4001 で閉じる（クライアントは再接続しない）。

### 4.4 タイマー（内部スケジューラー）

- DO の Alarm は 1 本しか設定できないため、`timers` テーブルに複数のタイマーを持ち、最も早い時刻を Alarm に設定する（P-02）。
- タイマーは `outbox-retry`（Outbox の再送）と `game-progress`（ゲームの自動進行。P-37）。
- 自動進行: エンジンの `nextAutomaticStep(state)`（純粋関数）が「締切が来たら何をするか」を返す。DO は Alarm のときと、各操作の前後にこれを適用する（最大 20 段）。役職確認がそろってから 3 秒で夜、夜明けと投票結果は 10 秒表示してから次へ。一時停止中は進めない（再開時に止めていた時間だけ締切を延ばす）。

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
- `stores/room-store.ts`: スナップショットとイベントを適用する。番号の飛びを見つけたら再同期を要求する。`GAME_UPDATED` の画面情報からルームのフェーズを更新する。
- `features/online/`: オンライン対戦の画面（Phase 4）。`commands.ts` が操作に `commandId`・`phaseVersion` を付けて送り、返事（`ACK` / `ERROR`）と対応付ける。返事のない操作は再接続時に同じ ID で送り直す。夜の操作は 512 文字にそろえる（P-42）。画面は受け取った画面情報を表示するだけで、判定はしない。
- `components/PrivacyShield.tsx`: ゲーム中は、画面が裏に回ったときに内容を隠し、タップするまで表示しない（ロビーでは無効）。
- セキュリティヘッダー（CSP、`X-Frame-Options: DENY` など）は `public/_headers` で付ける。
- `features/offline/`: オフライン「1 台回し」（§8）。`features/pwa/`: Service Worker の登録と更新の通知。

## 6. 環境

| 環境       | Worker 名           | D1                    | 用途                          |
| ---------- | ------------------- | --------------------- | ----------------------------- |
| local      | `werewolf-gm-local` | ローカル（Miniflare） | `wrangler dev`・テスト        |
| dev        | `werewolf-gm-dev`   | `werewolf-gm-dev`     | main への push で自動デプロイ |
| production | `werewolf-gm`       | `werewolf-gm-prod`    | 手動実行でデプロイ            |

設定は `services/cloudflare/wrangler.toml` の `[env.dev]` / `[env.production]`。手順は `deployment.md`。

## 7. ゲームエンジン（packages/game-engine。Phase 2）

ブラウザ（オフライン）とサーバー（Durable Object。Phase 4）の両方で同じものを動かす（D-026）。Cloudflare にも React にも依存しない。

| ディレクトリ     | 内容                                                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `rules/`         | ルールの型（陣営・役職・能力・勝利条件）と初期 8 役職のプリセット。効果は宣言型（`KILL` / `PROTECT` / `INVESTIGATE`）で任意コードなし |
| `setup/`         | おすすめ配役（P-27）・開始条件の検証（P-26）・配役（恋人は 2 人 1 組）                                                                |
| `random/`        | 乱数は引数で受け取る。テストは種から作る再現可能な乱数、本番は暗号論的乱数                                                            |
| `night/`         | 夜の操作の割り当て（能力・ダミー・観戦）、選べる対象、ダミー操作 4 種類の出題と答え合わせ                                             |
| `resolution/`    | 夜の解決（P-07: 保護 → 襲撃 → 毒 → 結果 → 恋人の後追い）。夜の行動は同時（D-030）                                                     |
| `voting/`        | 集計（P-05 / D-027）                                                                                                                  |
| `victory/`       | 勝敗（P-08 / D-008）                                                                                                                  |
| `game/`          | ゲーム全体の状態（JSON にそのまま変換できる形）・コマンド・`createGame` / `applyCommand`                                              |
| `view/`          | 投影。`playerView`（本人用）と `publicView`（全員用）。他人の役職は終了後にだけ出す                                                   |
| `state-machine/` | フェーズ遷移（Phase 1）                                                                                                               |

- `applyCommand(state, command, ctx) → Result<GameState>`。時刻・乱数・ID は `ctx` から受け取る。元の状態は変更しない。
- コマンドの `playerId` が本当にその人の操作かどうか（認証）は呼び出し側で保証する（オンラインはサーバーがトークンで、1 台回しは手番の管理で）。
- 占い・霊媒の結果を出す時期はゲーム設定で切り替える（`AT_DAWN`: 夜明け。オンライン・ホスト方式。`ON_SUBMIT`: 選んだ直後で選び直し不可。1 台回し）。
- `phase2-plan.md` との違い: `apply` はイベントの一覧を返さず、新しい状態だけを返す。受信者ごとのイベントは Phase 4 で投影の差分から作る（`known-issues.md`）。ルールの型は `packages/shared` ではなくエンジンに置いた（エンジンだけが使うため）。

## 8. オフラインモードと PWA（Phase 2）

```
トップ画面 ─┬─ オフラインで遊ぶ … 1 台回し（Phase 2）。ホスト方式は保留（D-032）
            └─ オンラインで遊ぶ … 参加・GM（Phase 1 のロビー）
```

- **1 台回し**（`apps/web/src/features/offline/`）
  - `controller.ts`: 手番の進行を管理する純粋な関数。ゲームのルールはエンジンに任せ、ここでは「誰の番か」「秘密の画面を出してよいか」だけを決める。秘密の画面（役職・夜の手番・投票）の前には必ず手渡し画面を挟む。持ち時間（P-28 / P-29）の前に次へ進む操作や、時間切れ後の操作は拒否する。
  - `store.ts`・`storage.ts`: 操作のたびに localStorage（`wg.offlineGame.v1`）に保存。再開時、秘密の画面の途中ならその人の手渡し画面に戻す。ゲーム終了時に消す（P-34）。
  - サーバー（`/api`）は一切呼ばない（E2E で確認）。
- **PWA**（`vite-plugin-pwa` 2.0.0）
  - ビルド時に Manifest と Service Worker（Workbox）を作り、画面のファイルをすべて事前に保存する。`/api` は保存しない。
  - 新しい版は「更新する」ボタンで反映する。ゲーム中の画面では通知を出さない。1 時間ごと（オンライン時）に新しい版を確認する。
  - `sw.js` と `manifest.webmanifest` は `Cache-Control: no-cache`（`public/_headers`）。
  - オフラインで使うには、一度オンラインで開いておく必要がある。

## 9. ホスト方式（Phase 3。接続テストまで実装し、保留中。D-032）

接続テスト画面は `/offline/connection-test` を直接開いたときだけ使える（トップ画面からの入口はない）。

```
ホスト ──（QR: オファー）──▶ ゲスト
ホスト ◀──（QR: アンサー）── ゲスト
ホスト ◀════ WebRTC データチャネル（端末同士で直接）════▶ ゲスト
```

- **接続**（`apps/web/src/features/p2p/peer.ts`）
  - ゲスト 1 人につき 1 本の `RTCPeerConnection`。ホストがデータチャネルを作る。
  - 中継サーバー（STUN / TURN）は使わない（`iceServers: []`）。同じ Wi-Fi やテザリングにいる端末同士を直接つなぐ。
  - 接続情報は QR コードで 1 回ずつ渡すので、候補を集め終えてから渡す。「集め終わった」の通知が来ない環境があるため、最初の候補から 1.5 秒（最大 5 秒）で打ち切る。
- **接続情報の形式**（`signal-code.ts`）: `WG1` + 種類（`O` オファー / `A` アンサー）+ セッション 4 文字 + ゲスト番号 + `.` + 方式（`Z` 圧縮 / `R` 無圧縮）+ 本体
  - 本体は、SDP をよく出る文字列の表で置き換え（DTLS の指紋と UUID は 2 進に詰める）、deflate-raw で圧縮し、base45 にしたもの。置き換えは可逆で、SDP 自体は書き換えない。
  - すべて QR コードの英数字モードの文字なので小さくなる。Chromium のオファーで 242 文字（QR コードのバージョン 7 前後）。そのまま base64 にすると約 570 文字。
  - 読み取る側は 4,096 文字・展開後 16 KiB を上限とする（圧縮爆弾の対策）。セッションと番号で、別のホストあて・別のゲストあての QR を取り違えないようにする。
  - 置き換え表は `WG1` で固定。変えるときは版を上げる。
- **QR コードの読み取り**（`QrScanner.tsx`）: `jsqr` 1.4.0（JavaScript だけで動き、オフラインでも使える）。カメラ映像の中央の正方形を 0.15 秒ごとに読む。接続テストの画面を開いたときだけ読み込む（別ファイル）。
- **接続テスト画面**（`/offline/connection-test`、`routes/offline/ConnectionTestPage.tsx`・`features/p2p/connection-test.ts`）
  - ホスト / ゲストを選び、QR コードを読み合ってつなぐ。複数のゲスト、文字での受け渡し（カメラが使えないとき）、つなぎ直しができる。
  - つながると 2 秒ごとに ping を送り、往復時間・応答の有無を記録する。経路（候補の種類）、画面ロック・アプリの切り替え、オンライン / オフラインの変化も記録する。
  - 相手から届くメッセージは形と大きさを確かめ（`protocol.ts`）、文字として表示するだけ。ゲームの情報は扱わない。
  - 結果はテキストでコピーできる（`report.ts`）。IP アドレスは出さず、候補の種類（mDNS・私設 IPv4 など）だけを出す。
  - 「画面を消さない」（Screen Wake Lock API。対応端末のみ）を試せる。
  - 画面に版（GitHub Actions でビルドしたときはコミットの先頭 7 文字）を出す。
- カメラは同じオリジンの画面だけに許可する（`public/_headers` の `Permissions-Policy: camera=(self)`）。
- 本体（エンジンとの連携、受信者ごとの投影の配信、再接続）は、実機での接続テストの結果を見てから作る。
