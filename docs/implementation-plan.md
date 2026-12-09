# 実装計画書：Phase 0 調査結果・Phase 1 計画・UNAS 統合計画

- 作成日: 2026-12-08
- 対象: WEREWOLF GM v1.0.0（`docs/spec/werewolf-gm-design-v1.0.0.md`）＋ UNAS v1.1.0（`docs/spec/unas-v1.1.0.md`）
- 確定事項: `docs/decisions.md`（D-001〜D-014）
- 状態: **2026-12-09 承認済み（変更あり）**

> **変更点（2026-12-09）**: ユーザー回答により次の決定を追加した。詳細は `docs/decisions.md`。
>
> - D-015: 霊媒は自動
> - D-016: Cloudflare は Free プラン
> - D-017: 画面は React + Vite の Web アプリ（Expo は使わない）
> - D-018: QR はスマホ標準カメラで読む
> - D-019: GM アカウントなし（端末保存の GM トークン。Better Auth も使わない）
> - D-020: 同一オリジン配信と HttpOnly Cookie
> - D-021: Phase 1 の範囲の調整
>
> 以下の本文のうち、Expo・Better Auth・パスワード・Maestro に関する記述は、上記の決定で置き換えられている。

---

## 1. 調査結果（v1.0.0 第20章 A〜D）

### A. 現在の環境

| 項目                | 状態                                                                  |
| ------------------- | --------------------------------------------------------------------- |
| リポジトリ          | `lunex773-lab/jinro`。`README.md`（1行）のみ。`main` も同一           |
| 作業ブランチ        | `claude/cool-galileo-1faipm`                                          |
| Node.js / pnpm      | Node 22.23 / pnpm 10.28（corepack あり）                              |
| npm レジストリ      | 接続可（wrangler 4.x、Expo SDK 58、Better Auth 1.7 などを取得できる） |
| Cloudflare 認証情報 | なし（D-003：GitHub Actions の Secrets に置く予定）                   |
| iOS / Android       | Xcode・Android SDK なし。実機・シミュレーター確認は不可               |
| ブラウザ            | Chromium + Playwright あり（Expo Web の画面確認に使える）             |

### B. 既存実装の構成

なし。package.json、Expo、Workers、Durable Objects、D1 スキーマ、Better Auth、テストのいずれも存在しない。

### C. 不足している技術・機能

設計書にあるものはすべて未導入。モノレポ、TypeScript 設定、Expo、Workers、Durable Objects、D1、Better Auth、Zod、Zustand、Vitest、ESLint、GitHub Actions、`docs/` 一式。

### D. 設計書との相違点・矛盾（と解決）

| #   | 内容                                                                                                                                            | 解決                                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | UNAS は「既存実装の拡張」を前提にしているが、既存実装がない                                                                                     | D-001：新規構築し、UNAS を最初からエンジンに組み込む                                                                                   |
| 2   | v1.0.0 10.2「能力なしには夜の画面を出さない」⇔ UNAS の Dummy 操作                                                                               | D-012：UNAS を優先                                                                                                                     |
| 3   | v1.0.0 11.1「役職ごとの識別色」⇔ UNAS「夜間画面で役職別の色を使わない」                                                                         | D-012：夜間画面以外でのみ使う                                                                                                          |
| 4   | 魔女の回復薬は襲撃先を知って使う前提だが、UNAS の同時操作では知り得ない                                                                         | D-006：回復薬は「事前に指名する守り」                                                                                                  |
| 5   | v1.0.0 の状態遷移に NIGHT_RESOLUTION→FINISHED がない（UNAS 2.3 では必要）。「強制終了」も LOBBY→CANCELLED しかない                              | P-03 で提案                                                                                                                            |
| 6   | v1.0.0 8.2 の AbilityDefinition だけでは、UNAS 4.2 の複数能力・使用順序・選択式、未提出時処理、人狼の合議、初日だけ有効な能力などを表現できない | §4.1 の型拡張で提案                                                                                                                    |
| 7   | GM が全役職を見られる権限と、GM のプレイヤー参加が両立しない                                                                                    | D-002                                                                                                                                  |
| 8   | v1.0.0 の `night_actions` と UNAS の `player_night_actions` が重複する                                                                          | D-014：一本化                                                                                                                          |
| 9   | v1.0.0 は Spectator という概念を持たない（OBSERVER のみ）                                                                                       | 死亡プレイヤーは「PLAYER 資格を持つ SPECTATOR 状態」として扱う。未参加の観戦者（OBSERVER、将来機能）とは別の投影関数にする（UNAS 6.3） |
| 10  | 2.2 の構成は `wrangler.toml` だが、最新の wrangler は `wrangler.jsonc` を推奨                                                                   | 設計書どおり `wrangler.toml` を使う（どちらも公式サポート）                                                                            |

---

## 2. 全体アーキテクチャ方針

### 2.1 リポジトリ構成

v1.0.0 2.2 の推奨構造に従う。変更点は2つ。

- `packages/game-engine/` に `night-session/`（UNAS）を追加する。
- `packages/ui/` は、共有コンポーネントが必要になった時点（Phase 2）で作る。

### 2.2 状態の持ち方

| データ                                                                 | 正本                                                  | 備考                                                                                                                                         |
| ---------------------------------------------------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| ルーム・ゲーム状態・夜間セッション・投票・能力の秘密情報               | Room Durable Object の Storage（SQLite バックエンド） | 1ルーム = 1 DO。状態変更は DO 内で直列化する                                                                                                 |
| GM アカウント・ルーム一覧・役職/ルールセット定義・ゲーム履歴・監査ログ | D1                                                    | 検索・履歴用                                                                                                                                 |
| DO → D1 の書き出し                                                     | アウトボックス方式                                    | 状態変更と同じ Storage トランザクションで送信待ちキューに積み、後から D1 に書き出す。失敗時は Alarm で再試行。分散トランザクションは使わない |

### 2.3 ゲームエンジン

`packages/game-engine` は、Cloudflare にも React Native にも依存しない純粋な TypeScript とする。

- `(状態, コマンド, 時刻, 乱数) → (新しい状態, 内部イベント[])` の形の関数で書く。乱数と時刻は外から渡すので、テストで結果を再現できる。
- 能力・勝利条件は宣言型 DSL として解釈する。任意コードは実行しない。式の深さと評価ステップ数に上限を設ける（v1.0.0 16.3「DSL の無限再帰・過剰計算」対策）。
- ルールセットはゲーム開始時のスナップショットに固定する（v1.0.0 12.3）。

### 2.4 権限と情報の出し分け

- 内部イベント1件ごとに、受信者別の投影関数を通して配信する。投影関数は GM 用・生存プレイヤー用・Spectator 用・観戦者用に分ける。
- GameState 全体をシリアライズして送る経路は作らない（v1.0.0 14.2、UNAS 10）。
- 投影関数は単体テストとセキュリティテストの主な対象にする。

---

## 3. Phase 1 実装計画（v1.0.0 第20章 E〜I）

### E. Phase 1 の作業項目

1. **モノレポの土台**: pnpm workspace、`tsconfig.base.json`（strict）、ESLint 9（flat config）＋ typescript-eslint、Prettier、Vitest のワークスペース設定、`.gitignore`、`.editorconfig`、`.node-version`
2. **packages/shared**: フェーズ・権限・イベント封筒（GameEventEnvelope）の型、Zod スキーマ、タイマー初期値などの定数
3. **packages/game-engine**: State Machine（P-03 を反映した遷移表、遷移ガード、phaseVersion）と各エンジンの骨組み、単体テスト
4. **services/cloudflare**:
   - Hono で API を受け付ける
   - Better Auth（メール＋パスワード、セッション、ログアウト、再設定。D-004 により再設定リンクはログ出力）
   - Room Durable Object の骨組み（WebSocket Hibernation、チケット認証、Alarm スケジューラー、Storage 永続化）
   - D1 マイグレーション（認証テーブル＋コアテーブル）
   - エラー処理、リクエスト ID
   - workerd 上の統合テスト
5. **apps/mobile**:
   - Expo SDK 58 ＋ expo-router。ルートグループ `(auth)` `(gm)` `(player)` `(lobby)`
   - ダークファンタジーのテーマ（黒・濃紺＋ゴールド）
   - Better Auth の Expo クライアント（expo-secure-store）
   - API クライアント、Zustand ストア、日本語文言ファイル
   - GM のサインアップ・ログイン・ログアウト・再設定画面
6. **GitHub Actions**:
   - `ci.yml`: 型チェック・Lint・テスト・Expo Web ビルド・`wrangler deploy --dry-run`
   - `deploy.yml`: dev / production
   - `cloudflare-setup.yml`: D1 の初回作成（手動実行）
7. **docs**: `architecture.md`、`database.md`、`api.md`、`game-rules.md`、`implementation-status.md`、`development-log.md`、`known-issues.md` を作成・更新する
8. **検証**: 型チェック、Lint、単体テスト、統合テスト（workerd）、Expo Web ビルドと Playwright での画面確認、wrangler のドライラン

Phase 1 ではゲーム本体（ルーム作成・役職配布・夜など）はまだ作らない（Phase 2 で作る）。ただし、DO と WebSocket の接続・認証・再接続の土台はここで作る。

### F. 作成予定ファイル（Phase 1）

```
package.json / pnpm-workspace.yaml / tsconfig.base.json / tsconfig.json
eslint.config.js / .prettierrc / .editorconfig / .gitignore / .node-version / vitest.workspace.ts
README.md（更新）

packages/shared/      package.json, tsconfig.json, src/{types,schemas,constants,utilities}/…
packages/game-engine/ package.json, tsconfig.json,
                      src/{state-machine,role-engine,ability-engine,resolution-engine,
                           voting-engine,victory-engine,night-session}/…
services/cloudflare/  package.json, tsconfig.json, wrangler.toml, .dev.vars.example,
                      src/index.ts, src/routes/{health,auth,rooms}.ts,
                      src/middleware/{error,request-id,auth-guard}.ts,
                      src/durable-objects/room/{room-do,scheduler,connections}.ts,
                      src/security/{tokens,ws-ticket,crypto}.ts, src/auth/better-auth.ts,
                      src/repositories/…, migrations/0001_auth.sql, migrations/0002_core.sql
apps/mobile/          app.config.ts, package.json, tsconfig.json,
                      app/_layout.tsx, app/(auth)/…, app/(gm)/…, app/(player)/…, app/(lobby)/…,
                      components/, features/auth/, services/{api,auth-client}.ts,
                      stores/, theme/, i18n/ja.ts
tests/                unit/, integration/, security/, multiplayer/, e2e/（Maestro のひな形）
.github/workflows/    ci.yml, deploy.yml, cloudflare-setup.yml
docs/                 第18章 18.5 の各ファイル
```

### G. 必要な環境変数

| 場所             | 名前                                                                    | 種別               | 用途                                                           |
| ---------------- | ----------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------- |
| Worker           | `BETTER_AUTH_SECRET`                                                    | Secret（環境ごと） | 認証セッションの署名                                           |
| Worker           | `BETTER_AUTH_URL`                                                       | 変数               | API の公開 URL                                                 |
| Worker           | `TRUSTED_ORIGINS`                                                       | 変数               | アプリのスキーム（`werewolfgm://`）と Web 開発用オリジン       |
| Worker           | `APP_ENV`                                                               | 変数               | `local` / `dev` / `production`                                 |
| Worker           | `PRIVATE_PAYLOAD_KEY`                                                   | Secret（環境ごと） | 秘密情報を D1 に保存するときの暗号鍵（P-14。Phase 2 から使う） |
| ローカル         | `services/cloudflare/.dev.vars`                                         | gitignore 対象     | 上記のローカル値（`.dev.vars.example` を同梱）                 |
| GitHub Secrets   | `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`                        | Secret             | デプロイ                                                       |
| GitHub Secrets   | `BETTER_AUTH_SECRET_DEV` / `_PROD`、`PRIVATE_PAYLOAD_KEY_DEV` / `_PROD` | Secret             | Worker の Secret に反映                                        |
| GitHub Variables | `D1_DATABASE_ID_DEV` / `_PROD`                                          | 変数               | wrangler 設定に差し込む                                        |
| モバイル         | `EXPO_PUBLIC_API_BASE_URL`                                              | 公開変数           | 接続先 API（ローカルは `http://<PCのLAN IP>:8787`）            |

秘密鍵・トークンはリポジトリに入れない（v1.0.0 18.3）。

### H. Cloudflare 設定

- **Worker**: `werewolf-gm-api-dev`（dev）/ `werewolf-gm-api`（production）。`wrangler.toml` の `[env.*]` で分ける。
- **フラグ**: `compatibility_flags = ["nodejs_compat"]`（Better Auth に必要）。observability を有効にする。
- **Durable Object**: バインディング `ROOM` → クラス `RoomDurableObject`。`[[migrations]] tag = "v1"`、`new_sqlite_classes`。
- **D1**: バインディング `DB` → `werewolf-gm-dev` / `werewolf-gm-prod`。マイグレーションは `wrangler d1 migrations apply`。
- **R2**: Phase 5 まで見送る（P-21）。
- **API トークンの権限（予定）**: Workers Scripts: Edit、D1: Edit、Account Settings: Read。R2 を導入するときに Workers R2 Storage: Edit を追加する。
- **要確認**: アカウントのプラン（Q-01）。Free/Paid によって CPU 時間などの制限が変わる。設計書 18.3 に従い、制限は実測とドキュメントで確認してから前提にする。

### I. 想定される技術的リスク

| #   | リスク                                                                                                   | 対策                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| R1  | Better Auth 既定のパスワードハッシュ（scrypt）は、Workers Free プランの CPU 時間制限を超える可能性がある | プランを確認する（Q-01）。必要なら WebCrypto の PBKDF2 に差し替える（P-23）             |
| R2  | Expo SDK 58 は新しく、周辺ライブラリの対応が追いついていない可能性がある                                 | 導入時に `expo install` で互換バージョンを固定し、Expo Web ビルドで確認する             |
| R3  | DO の Alarm は1つしか設定できない                                                                        | 内部スケジューラーで複数のタイマーを管理し、最も早い時刻を Alarm に設定する             |
| R4  | iOS ではバックグラウンド時に WebSocket が切れる                                                          | 復帰時に自動で再接続し、イベントの差分を同期する（v1.0.0 15.1）                         |
| R5  | 実機確認ができない                                                                                       | Expo Web とテストで代替する。実機確認はユーザーに依頼する                               |
| R6  | CI で D1 の `database_id` が必要になる                                                                   | 初回だけ手動ワークフローで作成し、GitHub Variables に登録してもらう                     |
| R7  | 大人数ルームでの配信コスト                                                                               | 投影は受信者ごとに O(n)。Phase 6 で負荷試験を行う                                       |
| R8  | 夜間の通信サイズや操作時間から役職を推測される                                                           | P-18 のパディング、締切まで解決しない（UNAS 2.1）。物理的な観察は保証対象外（UNAS 7.3） |

---

## 4. UNAS 統合計画（UNAS 第13章 Phase 2 A〜J）

既存実装がないため、UNAS は「既存の夜間処理の改修」ではなく、夜間処理そのものとして実装する（D-001）。

### A. 既存実装との重複

コード上の重複はない。設計書間の重複は次のように一本化する。

| v1.0.0                                                                           | UNAS                                    | 一本化の方法                                                                                                   |
| -------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 10.2 夜間行動                                                                    | UNAS 全体                               | UNAS に置き換える（D-012）                                                                                     |
| `night_actions` テーブル                                                         | `player_night_actions`                  | UNAS 側の名前に統一（D-014）                                                                                   |
| `POST /actions`、WS `PLAYER_ACTION` / `PLAYER_CANCEL_ACTION` / `ACTION_ACCEPTED` | `POST /night/actions`、`NIGHT_ACTION_*` | 夜は UNAS の API とイベントだけを使う。v1.0.0 側は昼の能力用（将来）に予約する。初期プリセットに昼の能力はない |
| OBSERVER 権限                                                                    | Spectator                               | §1 D-9 のとおり別の投影にする                                                                                  |

### B. 変更が必要なファイル

既存コードはない。設計書側の該当章（UNAS 第12章の表）の変更は、`docs/architecture.md`、`database.md`、`api.md`、`game-rules.md` に反映する。

### C. 新規作成するファイル（UNAS 関連。Phase 2 で作る）

```
packages/shared/src/schemas/night.ts           夜間 API・イベントの Zod スキーマ
packages/shared/src/types/night.ts             NightActionSession / PlayerNightAction 等
packages/game-engine/src/night-session/        セッション生成・受付・締切・Dummy 出題
packages/game-engine/src/resolution-engine/    能力キュー・優先順位・効果解決
packages/game-engine/src/projections/          受信者別の投影（GM / Player / Spectator）
services/cloudflare/src/durable-objects/room/night.ts   夜間セッションの永続化・Alarm 連携
services/cloudflare/src/routes/night.ts        UNAS の REST API
apps/mobile/features/night/                    共通夜間画面・操作エリア・Dummy・Spectator・待機・夜明け
tests/{unit,integration,security}/night-*.test.ts
```

### D. DB 変更

- **DO Storage（正本）**: 夜間セッション、プレイヤーごとの夜間操作、秘密 Payload（能力の対象など）。
- **D1（履歴・監査）**:
  - `night_action_sessions`: UNAS 8.1 の項目どおり。
  - `player_night_actions`: UNAS 8.2 の項目どおり。Dummy・Spectator の操作は D1 に保存しない（UNAS 3.3「ゲームログに記録しない」）。
  - `private_night_action_payloads`: 暗号化して保存（P-14）。書き込むのはゲーム終了後だけ。

### E. API 変更

UNAS 9.1 の5本に加えて、次の2本を追加したい。

| メソッド       | パス                                   | 権限                     | 内容                                                      |
| -------------- | -------------------------------------- | ------------------------ | --------------------------------------------------------- |
| GET            | `/api/rooms/:roomId/night/session`     | Player / Spectator / GM  | 夜間セッションの公開情報（締切時刻など）                  |
| POST           | `/api/rooms/:roomId/night/actions`     | 生存 Player              | 操作の提出・更新・取り消し（冪等キー、phaseVersion 必須） |
| GET            | `/api/rooms/:roomId/night/actions/me`  | 生存 Player              | 自分の操作内容だけ                                        |
| GET            | `/api/rooms/:roomId/night/spectator`   | Spectator                | 観戦用の公開情報だけ                                      |
| POST           | `/api/rooms/:roomId/night/gm/close`    | GM（D-002 のロック対象） | 早期締切（確認ダイアログ＋監査ログ）                      |
| **追加** PATCH | `/api/rooms/:roomId/settings`          | GM                       | 夜間時間などの設定。次の夜から適用                        |
| **追加** POST  | `/api/rooms/:roomId/night/gm/deadline` | GM（ロック対象）         | 進行中の夜の締切変更（UNAS 5.2。明示操作＋監査ログ）      |

### F. WebSocket 変更

- **サーバー → クライアント**: UNAS 9.2 の7種類。すべて受信者別に投影する。
  - `NIGHT_ACTION_AVAILABLE` と `NIGHT_ACTION_ACCEPTED_PRIVATE` は本人にだけ送る。
  - `NIGHT_RESOLUTION_COMPLETED` は全員に同じ構造で送り、本人の結果欄にだけ中身が入る（D-011）。
- **追加**: `NIGHT_TEAM_UPDATED_PRIVATE`（人狼同士の現在の選択。人狼にだけ送る。D-007）。
- **クライアント → サーバー**: `NIGHT_ACTION_SUBMIT` / `UPDATE` / `CANCEL`。
- 一般プレイヤーには、誰がいつ操作を完了したかを示すイベントを一切送らない。

### G. UI 変更

全員共通の夜間画面を作る（UNAS 4.3 / 7.1）。

- **構成**: 開始演出 → 共通ヘッダー（フェーズ・サーバー基準のタイマー） → 操作エリア → 決定ボタン → 受付終了画面 → 共通待機画面 → 夜明け画面。
- **操作エリアの中身だけを差し替える**:
  - 対象選択（占い・護衛・襲撃・薬）
  - 確認だけの操作（霊媒）
  - 人狼の合議表示
  - Dummy 4種
  - Spectator 用 Dummy
- 色・音・振動・画面遷移は全員同一にする。
- バックグラウンドへ移ったときはプライバシーの覆いを表示する。
- 通知に役職名・能力名を含めない。

### H. セキュリティ上のリスク

| リスク                                   | 対策                                                                                                        |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 投影漏れで他人の役職・提出状況が送られる | 投影関数を経由しない送信 API を作らない。全イベント種別について「受信者 × 役職」の総当たりテストをする      |
| 締切と提出が同時に来る                   | DO で直列化し、サーバー時刻で判定する（締切時刻ちょうどは拒否）                                             |
| 締切処理の二重実行                       | セッションの状態遷移（OPEN→CLOSING→RESOLVING→COMPLETED）を Storage のトランザクションで確認してから実行する |
| 死亡・Spectator からの能力 API 呼び出し  | API と DO の両方で権限と生存状態を確認する                                                                  |
| 古い phaseVersion・再送                  | phaseVersion の一致を必須にし、冪等キーで同じ結果を返す                                                     |
| ログ経由の漏洩                           | 構造化ログに秘密 Payload を入れない。監査ログは「操作した」事実だけを記録し、対象は暗号化領域に置く         |
| 通信サイズによる推測                     | P-18                                                                                                        |

### I. テスト計画

UNAS 第11章のすべての項目をテストにする。

- **単体（game-engine）**:
  - セッション生成（生存者全員・Spectator・Dummy の振り分け）
  - 締切判定、未提出時処理
  - 多数決と同数ランダム
  - 解決順序（護衛・回復薬・毒薬・後追い）
  - 初日の扱い、使用回数、騎士の設定
  - 勝敗の優先順位、投影関数
- **統合（workerd 上の DO）**:
  - 夜間開始〜締切〜解決〜DAY
  - Alarm による締切
  - DO 再起動後の復旧
  - タイマーの重複実行
  - 再接続と差分同期
- **セキュリティ**:
  - 他人の Payload・提出状況を取得できない
  - Spectator・死亡者の能力と投票の拒否
  - 締切後・古い phaseVersion・二重送信の拒否
  - Dummy 操作が状態を変えない（状態ハッシュが変わらないこと）
  - 秘密イベントが他人に届かない
- **画面**: Expo Web と Playwright で、役職ごとの夜間画面のレイアウト差を比較する（ヘッダー・ボタン位置・色が同一か）。実機確認はユーザーに依頼する。

### J. 実装順序

UNAS 第13章 Phase 3 の15工程を、ロードマップ Phase 2 の中で次の順に行う。

1. 型定義
2. Zod スキーマ
3. 夜間セッション管理
4. GM タイマー設定
5. Dummy Action
6. Role Action
7. Spectator Action
8. サーバー側の受付・検証
9. 能力解決処理との統合
10. DO 永続化
11. API
12. WebSocket
13. モバイル UI
14. 再接続・復旧
15. ログ・監査

### 4.1 型の拡張案（v1.0.0 8.2 / 7.2 への追加）

```ts
interface AbilityDefinition /* v1.0.0 の項目はすべて維持し、以下を追加 */ {
  inputMode: "SELECT_TARGETS" | "CONFIRM_ONLY" | "AUTOMATIC"; // 対象選択 / 確認だけ（霊媒）/ 自動（初日占い）
  teamAction?: { scope: "FACTION" | "ROLE"; aggregation: "MAJORITY_RANDOM_TIE" }; // 人狼の合議
  selectionGroup?: string; // 同じグループからは1つだけ使える（UNAS 4.2「選択して使用」）
  sequence?: number; // 使用順序（UNAS 4.2）
  onUnsubmitted: "NO_EFFECT"; // 未提出時の処理（UNAS 2.3。自動実行は禁止なので初期版はこれだけ）
  resultTiming: "DAWN"; // 結果の通知タイミング（D-011）
}
// targetConfig に excludePreviousTarget?: boolean を追加（騎士の連続護衛不可）
// RuleExpression に NIGHT_NUMBER（比較）・ROOM_OPTION（ルーム設定参照）・$self / $target 参照を追加
// RoleDefinition に divinationResult / mediumResult（"WEREWOLF" | "NOT_WEREWOLF"）、
//   assignmentGroupSize?: number（恋人 = 2）を追加
```

---

## 5. ロードマップ（各 Phase の終わりに報告して停止し、承認を待つ）

| Phase              | 内容                                                                                                                                             | UNAS との関係                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| 1 基盤             | §3 のとおり                                                                                                                                      | DO・WebSocket・Alarm の土台                      |
| 2 基本ゲーム＋UNAS | ルーム作成、QR 参加、プレイヤー管理、役職配布、**初期8役職すべて**（※）、State Machine、UNAS、夜明け、昼、投票、勝敗、モバイル画面、再接続の基本 | UNAS の15工程すべて                              |
| 3 GM 機能          | HUMAN / AUTO / HYBRID、手動介入、モード切り替え、ゲームログ、D-002 のロック                                                                      | GM の早期締切・締切変更の UI                     |
| 4 拡張エンジン     | カスタム陣営・役職・能力・条件式・効果・勝利条件のエディター、ルールセットのバージョン管理                                                       | エディターで作った能力も UNAS の操作エリアに乗る |
| 5 完成度向上       | UI 改善、アニメーション、BGM・効果音（R2）、履歴、障害復旧、プライバシー                                                                         | 夜間演出（全員同一）                             |
| 6 総合テスト       | 実機（ユーザー）、複数端末、負荷、料金計測                                                                                                       | UNAS 完成条件 13（iOS / Android）                |

※ v1.0.0 の Phase 2 は「村人・人狼・占い師・騎士」だが、8役職すべてのルールが確定済みで、しかも全部データで定義できる。そのため Phase 2 で8役職をまとめて入れることを提案する（P-25）。

---

## 6. 承認が必要な提案

| #    | 提案                                                                                                                                                                                                                                                                                                            |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P-01 | サーバーのルーティングに **Hono** を使う（設計書に指定なし。Workers 向けの軽量ルーターで、Better Auth の公式統合例がある）                                                                                                                                                                                      |
| P-02 | Durable Object は **SQLite バックエンド＋WebSocket Hibernation API** にする。複数のタイマーは内部スケジューラーで1つの Alarm にまとめる                                                                                                                                                                         |
| P-03 | **State Machine の追加**: NIGHT_RESOLUTION→FINISHED を追加する。進行中の全フェーズ→CANCELLED（GM の強制終了。勝者なし）を追加する。一時停止は状態ではなくフラグで表し、再開時に締切を停止時間ぶん延長する（夜間中の停止・再開は監査ログに記録）。ROLE_ASSIGNMENT は全員が「役職を確認した」を押すまで待つ       |
| P-04 | **GM モードごとの進行**（下表）                                                                                                                                                                                                                                                                                 |
| P-05 | **投票の初期値**（すべてルーム設定で変更可）: 自分への投票は不可、締切まで変更可、無投票は棄権扱い。同数なら同数者で決選投票を1回行い、それでも同数ならランダムで処刑。誰が誰に投票したかは結果発表時に公開                                                                                                     |
| P-06 | **夜間時間**: プリセット 15/30/45/60/90/120 秒＋カスタム（**10〜600 秒**）。初期値 60 秒（v1.0.0 6.2）。変更は次の夜から適用。進行中の夜の締切変更・早期締切は GM の明示操作（確認ダイアログ）＋監査ログのときだけ可能                                                                                          |
| P-07 | **夜の解決順序**: ①護衛・回復薬で襲撃からの保護を付与 → ②人狼の襲撃（保護されていれば失敗）→ ③毒薬（護衛・回復薬では防げない）→ ④占い・霊媒の結果作成 → ⑤恋人の後追い → ⑥勝敗判定。夜明けに公開するのは死亡者の名前だけで、死因は公開しない                                                                     |
| P-08 | **勝利条件と優先順位**: 村人陣営＝人狼が全滅。人狼陣営＝生存している人狼の数が、人狼以外の生存者数以上（狂人・恋人は「人狼以外」として数える）。恋人＝いずれかの陣営の勝利が確定した時点で恋人が生存していれば、恋人の単独勝利。生存者0人なら引き分け。判定するのは夜明け・処刑後・GM による手動の死亡/復活の後 |
| P-09 | **占い・霊媒の結果**: 人狼→「人狼」、それ以外（狂人・恋人を含む）→「人狼ではない」。前日に処刑者がいなければ霊媒は「処刑者なし」。霊媒師は夜に「確認する」操作を行う。**未提出なら結果なし**（UNAS「未提出能力を自動実行しない」に従う。自動で結果を出したい場合は指示してほしい）                              |
| P-10 | **騎士の初期値**: 自己護衛は不可、連続護衛は可（D-010 によりルーム設定で変更可）                                                                                                                                                                                                                                |
| P-11 | **魔女の詳細**: 回復薬は自分にも使える。同じ夜に回復薬と毒薬の両方を使える。使用回数は解決時に実際に使われたときに消費する（締切前の取り消しは消費しない）                                                                                                                                                      |
| P-12 | **恋人の配布**: 配役に恋人を入れる場合は必ず2人。初期版は1ゲーム1組まで                                                                                                                                                                                                                                         |
| P-13 | ゲーム終了時に全員の役職を全員に公開する                                                                                                                                                                                                                                                                        |
| P-14 | **秘密情報の保存**: ゲーム中の能力対象などは DO Storage にだけ置き、D1 には書かない。終了後に履歴として D1 に保存するときは AES-GCM で暗号化する（鍵は Worker の Secret。鍵 ID を一緒に保存し、ローテーションできるようにする）                                                                                 |
| P-15 | **WebSocket の認証**: 参加トークンを URL に載せない。REST で発行した一回限り・有効期限30秒のチケットで接続する                                                                                                                                                                                                  |
| P-16 | **参加トークン**: 256bit の乱数。サーバーには SHA-256 ハッシュだけを保存する。端末では expo-secure-store に保存する                                                                                                                                                                                             |
| P-17 | **Dummy 操作**: UNAS 3.2 の4種類を、サーバーが毎夜ランダムに出題する（Spectator も同様）                                                                                                                                                                                                                        |
| P-18 | **通信サイズ対策**: 夜間の個別イベントは一定サイズまでパディングして送る（ネットワーク傍受による推測の軽減）                                                                                                                                                                                                    |
| P-19 | **配信**: §2.4 の受信者別投影を唯一の送信経路にする                                                                                                                                                                                                                                                             |
| P-20 | **モバイル**: Expo SDK 58 ＋ expo-router。実機確認には Expo Go を使う想定。ストア配布用の EAS Build は Expo アカウントが必要なので後日                                                                                                                                                                          |
| P-21 | **R2**: 素材機能（Phase 5）まで導入を見送る（ダッシュボードでの有効化が必要で、Phase 1 のデプロイを止めないため）                                                                                                                                                                                               |
| P-22 | **テスト**: Vitest を使う（エンジンは Node、Workers / DO は `@cloudflare/vitest-pool-workers` で workerd 上）。モバイル UI はここでは Expo Web ＋ Playwright で確認する。Maestro のフローは作るが、実行は実機で                                                                                                 |
| P-23 | **パスワードハッシュ**: Cloudflare が Paid プランなら Better Auth 既定の scrypt を使う。Free プランなら WebCrypto の PBKDF2-SHA256 に差し替える（Workers 側の反復回数上限は導入時に検証する）                                                                                                                   |
| P-24 | **CI/CD**: `ci.yml` は全ブランチの push / PR で実行。`deploy.yml` は main への push で dev へ、手動実行で production へデプロイする（D1 マイグレーション→Worker デプロイ）。D1 は初回だけ `cloudflare-setup.yml`（手動）で作成し、表示された ID を GitHub Variables に登録してもらう                            |
| P-25 | Phase 2 で初期8役職をまとめて実装する（§5 の※）                                                                                                                                                                                                                                                                 |

### P-04 GM モードごとの進行（案）

| 遷移                               | HUMAN_GM                           | AUTO_GM              | HYBRID_GM                                 |
| ---------------------------------- | ---------------------------------- | -------------------- | ----------------------------------------- |
| LOBBY → ROLE_ASSIGNMENT            | GM が開始                          | GM が開始            | GM が開始                                 |
| ROLE_ASSIGNMENT → NIGHT            | GM 操作                            | 全員が確認したら自動 | 全員確認で自動（GM が先に進めることも可） |
| 夜の締切                           | サーバー（UNAS）                   | サーバー             | サーバー                                  |
| 夜の解決 → DAY / FINISHED          | 解決は自動。DAY への移行は GM 操作 | 自動                 | 自動                                      |
| DAY → VOTING                       | GM 操作（タイマーは目安）          | 議論時間の終了で自動 | 自動。GM が延長・短縮できる               |
| 投票の締切                         | サーバー（GM の早期締切も可）      | サーバー             | サーバー（GM の早期締切も可）             |
| VOTE_RESOLUTION → NIGHT / FINISHED | GM 操作                            | 自動                 | 自動                                      |

---

## 7. 承認時に回答をお願いしたい質問

- **Q-01**: Cloudflare アカウントのプランは Free と Workers Paid のどちらか（P-23 と各種制限に影響する）。
- **Q-02**: Expo アカウントはあるか（EAS Build に必要。急がない）。
