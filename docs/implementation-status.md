# 実装状況（implementation-status.md）

最終更新: 2026-12-10（Phase 3 実施中。接続テスト画面を dev 環境に公開し、実機確認待ち）

凡例: ✅ 完了（テストで確認済み）／🟡 一部／🚧 実装中／⬜ 未着手

## 1. Phase ごとの状況

ロードマップは D-026 / D-029 により変更した（`phase2-plan.md` §1）。

| Phase | 内容                                        | 状況                      |
| ----- | ------------------------------------------- | ------------------------- |
| 0     | 環境調査・計画                              | ✅ 承認済み（2026-12-09） |
| 1     | 基盤構築                                    | ✅ 承認済み（2026-12-09） |
| 2     | ゲームエンジン＋オフライン「1 台回し」＋PWA | ✅ 承認済み（2026-12-09） |
| 3     | オフライン「ホスト方式」                    | 🚧 接続テストまで         |
| 4     | オンラインのゲーム本体                      | ⬜                        |
| 5     | GM 機能                                     | ⬜                        |
| 6     | 拡張エンジン                                | ⬜                        |
| 7     | 完成度向上                                  | ⬜                        |
| 8     | 総合テスト                                  | ⬜                        |

## 2. Phase 1 の項目（v1.0.0 第17章 ＋ D-017 / D-019 / D-021 による変更）

| 項目                                          | 状況                       | 実装                                                       | テスト                                                        |
| --------------------------------------------- | -------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------- |
| モノレポ構成（pnpm workspace）                | ✅                         | ルート `package.json`・`pnpm-workspace.yaml`               | CI                                                            |
| TypeScript 共通設定（strict）                 | ✅                         | `tsconfig.base.json`                                       | `pnpm typecheck`                                              |
| ESLint・Prettier                              | ✅                         | `eslint.config.js`・`.prettierrc.json`                     | `pnpm lint`・`pnpm format:check`                              |
| 共有パッケージ（型・定数・Zod）               | ✅                         | `packages/shared`                                          | `tests/unit/shared-schemas.test.ts`                           |
| State Machine（P-03）                         | ✅                         | `packages/game-engine/src/state-machine`                   | `tests/unit/state-machine.test.ts`                            |
| ~~Expo 初期設定~~ → Web アプリ（D-017）       | ✅                         | `apps/web`（React + Vite）                                 | `tests/e2e/lobby.spec.ts`                                     |
| Workers 構築（Hono）                          | ✅                         | `services/cloudflare/src`                                  | `tests/integration`・`tests/security`                         |
| Durable Objects 構築                          | ✅                         | Room DO（SQLite・Hibernation・内部スケジューラー・Outbox） | `tests/integration/rooms.test.ts`（再起動後の状態保持を含む） |
| D1 構築                                       | ✅                         | `migrations/0001_init.sql`                                 | 同上（Outbox 経由の書き込み）                                 |
| ~~Better Auth 導入~~ → GM 識別子（D-019）     | ✅                         | `routes/gm.ts`・`security/`                                | GM identity のテスト群                                        |
| 最小限のルーム作成・参加・ロビー同期（D-021） | ✅                         | `routes/rooms.ts`・Room DO・Web 画面                       | 統合テスト＋E2E                                               |
| QR コード表示（D-018）                        | ✅（Phase 2 予定を前倒し） | `GmRoomPage.tsx`                                           | E2E（QR の SVG と参加 URL）                                   |
| GitHub Actions                                | ✅                         | `ci.yml`・`deploy.yml`                                     | GitHub 上で CI 成功（2026-12-09）                             |
| 開発環境・本番環境の分離                      | ✅                         | `wrangler.toml` の `[env.dev]`・`[env.production]`         | `pnpm deploy:dry-run`                                         |
| 実際のデプロイ                                | 🟡                         | ワークフローは完成。Secrets 登録後に実行される             | —                                                             |

## 2b. Phase 2 の項目（`phase2-plan.md` §3）

| #   | 項目                                      | 状況 | 実装                                                    | テスト                                                                   |
| --- | ----------------------------------------- | ---- | ------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | ルール定義の型とプリセット 8 役職         | ✅   | `packages/game-engine/src/rules/`                       | `tests/unit/rules-setup.test.ts`                                         |
| 2   | 配役・開始条件の検証・おすすめ配役        | ✅   | `src/setup/`                                            | 同上（3〜40 人のおすすめ配役がすべて開始条件を満たす）                   |
| 3   | 夜（UNAS の割り当て・提出の検証・ダミー） | ✅   | `src/night/`                                            | `tests/unit/engine.test.ts`・`engine-simulation.test.ts`                 |
| 4   | 夜の解決・能力効果                        | ✅   | `src/resolution/`                                       | 同上（護衛・回復薬・毒・多数決・同数・後追い・同時性）                   |
| 5   | 投票・処刑                                | ✅   | `src/voting/`                                           | 同上（自分への投票・棄権・全員棄権・決選投票・ランダム・指さし方式）     |
| 6   | 勝敗判定                                  | ✅   | `src/victory/`                                          | 同上（村人・人狼・狂人・恋人の横取り・引き分け）                         |
| 7   | ゲーム全体の状態・コマンド・投影          | ✅   | `src/game/`・`src/view/`                                | 同上（他人の役職・提出・投票が見えないこと）＋4 設定×60 ゲームの自動対戦 |
| 8   | モード選択画面                            | ✅   | `apps/web/src/routes/HomePage.tsx`                      | E2E                                                                      |
| 9   | オフライン 1 台回しの画面一式             | ✅   | `apps/web/src/features/offline/`・`src/routes/offline/` | `tests/unit/offline-controller.test.ts`・`tests/e2e/offline.spec.ts`     |
| 10  | 端末への保存と再開                        | ✅   | `features/offline/storage.ts`                           | E2E（手番の途中の再読み込み・トップ画面からの再開・終了時の消去）        |
| 11  | PWA                                       | ✅   | `apps/web/vite.config.ts`・`src/features/pwa/`          | E2E（通信を切った状態で起動して最後まで遊ぶ）。更新通知は手動で確認      |
| 12  | テスト・ドキュメント                      | ✅   | `tests/`・`docs/`                                       | —                                                                        |

## 2c. Phase 3 の項目（`phase2-plan.md` §7・D-031）

| #   | 項目                                           | 状況 | 実装                                                     | テスト                                                                   |
| --- | ---------------------------------------------- | ---- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | 接続情報の符号化（QR コード用）                | ✅   | `apps/web/src/features/p2p/signal-code.ts`               | `tests/unit/signal-code.test.ts`（可逆性・不正な入力・圧縮爆弾・大きさ） |
| 2   | 接続テスト画面（WebRTC・QR 読み取り・記録）    | ✅   | `features/p2p/`・`routes/offline/ConnectionTestPage.tsx` | `tests/unit/p2p-diagnostics.test.ts`・`tests/e2e/connection.spec.ts`     |
| 3   | 接続テスト画面の公開（Cloudflare の dev 環境） | ✅   | `deploy.yml`（2026-12-10 に初めてデプロイ）              | デプロイ後のヘルスチェック（GitHub Actions）                             |
| 4   | 実機での接続確認                               | ⏳   | 手順は `docs/connection-test.md`                         | ユーザーに依頼                                                           |
| 5   | ホスト方式の本体                               | ⬜   | 実機確認の結果を見て計画する                             | —                                                                        |

## 3. 初期完成条件（v1.0.0 第19章）の進み具合

| #      | 条件                                                           | 状況 | 備考                                                                                                              |
| ------ | -------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------- |
| 1      | iOS・Android で起動する                                        | 🟡   | スマホのブラウザで動く Web アプリ（D-017）。Chromium のスマホエミュレーションで確認済み。実機は未確認             |
| 2      | GM がアカウントを作成できる → GM として利用開始できる（D-019） | ✅   |                                                                                                                   |
| 3      | GM がゲームルームを作成できる                                  | ✅   |                                                                                                                   |
| 4      | QR コードでプレイヤーが参加できる                              | ✅   | QR の URL（`/join/<コード>`）からの参加を E2E で確認。カメラでの読み取りは実機で要確認                            |
| 5      | 各プレイヤーが自分の役職を確認できる                           | 🟡   | オフライン 1 台回しで確認済み。ホスト方式は Phase 3、オンラインは Phase 4                                         |
| 6      | 人狼・占い師・騎士の能力が動作する                             | 🟡   | 8 役職すべてエンジンに実装し、1 台回しで動作。オンラインは Phase 4                                                |
| 7      | 昼夜の進行が動作する                                           | 🟡   | 1 台回しで動作。オンラインは Phase 4                                                                              |
| 8      | 投票・処刑が動作する                                           | 🟡   | 1 台回しで動作（2 方式）。オンラインは Phase 4                                                                    |
| 9      | 勝敗判定が動作する                                             | 🟡   | 1 台回しで動作。オンラインは Phase 4                                                                              |
| 10     | 人間 GM と自動 GM を切り替えられる                             | 🟡   | ルーム作成時にモードを選べる。進行の違いは Phase 5                                                                |
| 11〜13 | 独自役職・能力・勝利条件                                       | ⬜   | Phase 6                                                                                                           |
| 14     | 通信切断から復帰できる                                         | 🟡   | 再接続とイベントの差分同期（ロビー）は実装・テスト済み                                                            |
| 15     | 秘密情報が漏洩しない                                           | 🟡   | エンジンの投影（他人の役職・提出・投票を出さない）をテスト済み。1 台回しは手渡し画面と再開時の目隠しを E2E で確認 |
| 16     | ゲーム履歴を保存できる                                         | ⬜   | Phase 7                                                                                                           |
| 17     | 重要操作のログを確認できる                                     | 🟡   | 監査ログを D1 に保存（ルーム作成・参加・退出）。閲覧画面は Phase 5                                                |

## 4. テスト（2026-12-09）

| 種類                                                 | 場所                | 件数 | 結果 |
| ---------------------------------------------------- | ------------------- | ---- | ---- |
| ユニット（Node）                                     | `tests/unit`        | 148  | ✅   |
| 統合（workerd）                                      | `tests/integration` | 17   | ✅   |
| セキュリティ（workerd）                              | `tests/security`    | 17   | ✅   |
| E2E（Playwright・Chromium のスマホエミュレーション） | `tests/e2e`         | 7    | ✅   |
| 合計                                                 |                     | 189  | ✅   |

ユニットの内訳: エンジンの場面テスト 45、自動対戦 7（4 設定 × 60 ゲームを含む）、ルール・配役・乱数 21、1 台回しの進行 12、接続情報の符号化 16、接続テストの診断・メッセージ・結果 28、共有スキーマ 8、State Machine 11。
