# 実装状況（implementation-status.md）

最終更新: 2026-12-10（Phase 4 のオンライン対戦を実装。承認待ち）

凡例: ✅ 完了（テストで確認済み）／🟡 一部／🚧 実装中／📝 計画中／⬜ 未着手

## 1. Phase ごとの状況

ロードマップは D-026 / D-029 により変更した（`phase2-plan.md` §1）。

| Phase | 内容                                        | 状況                                             |
| ----- | ------------------------------------------- | ------------------------------------------------ |
| 0     | 環境調査・計画                              | ✅ 承認済み（2026-12-09）                        |
| 1     | 基盤構築                                    | ✅ 承認済み（2026-12-09）                        |
| 2     | ゲームエンジン＋オフライン「1 台回し」＋PWA | ✅ 承認済み（2026-12-09）                        |
| 3     | オフライン「ホスト方式」                    | ⏸ 保留（接続テストまで。D-032）                  |
| 4     | オンラインのゲーム本体                      | 🟡 実装完了・承認待ち（`phase4-plan.md`。D-034） |
| 5     | GM 機能                                     | ⬜                                               |
| 6     | 拡張エンジン                                | ⬜                                               |
| 7     | 完成度向上                                  | ⬜                                               |
| 8     | 総合テスト                                  | ⬜                                               |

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

| #   | 項目                                           | 状況 | 実装                                                     | テスト                                                                     |
| --- | ---------------------------------------------- | ---- | -------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | 接続情報の符号化（QR コード用）                | ✅   | `apps/web/src/features/p2p/signal-code.ts`               | `tests/unit/signal-code.test.ts`（可逆性・不正な入力・圧縮爆弾・大きさ）   |
| 2   | 接続テスト画面（WebRTC・QR 読み取り・記録）    | ✅   | `features/p2p/`・`routes/offline/ConnectionTestPage.tsx` | `tests/unit/p2p-diagnostics.test.ts`・`tests/e2e/connection.spec.ts`       |
| 3   | 接続テスト画面の公開（Cloudflare の dev 環境） | ✅   | `deploy.yml`（2026-12-10 に初めてデプロイ）              | デプロイ後のヘルスチェック（GitHub Actions）                               |
| 4   | 実機での接続確認                               | 🟡   | 手順は `docs/connection-test.md`                         | ホストとゲストの接続をユーザーが確認（2026-12-10）。場面ごとの結果は未受領 |
| 5   | ホスト方式の本体                               | ⏸    | 保留（D-032）                                            | —                                                                          |

## 2d. Phase 4 の項目（`phase4-plan.md` §3）

| #   | 項目                                                                               | 状況 | 実装                                                                   | テスト                                                                                                 |
| --- | ---------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | エンジン: GM・死亡者の画面情報、一時停止・再開、確認を待たない進行、議論の早期終了 | ✅   | `packages/game-engine/src/view/`・`game/`                              | `tests/unit/engine-online.test.ts`                                                                     |
| 2   | エンジン: 自動進行の判定（`nextAutomaticStep`）                                    | ✅   | `progression/progression.ts`                                           | 同上（自動進行だけでランダムなゲームを最後まで進める）                                                 |
| 3   | 共通の型とスキーマ（設定・操作・`GAME_UPDATED`・`ACK`・GM 方式の制限）             | ✅   | `packages/shared/src/schemas/`・`types/`                               | `tests/unit/shared-schemas.test.ts`                                                                    |
| 4   | Room DO: ゲームの保存・操作の処理・画面情報の差分配信・詰め物                      | ✅   | `durable-objects/room/room-do.ts`・`game-commands.ts`・`game-views.ts` | `tests/multiplayer/game.test.ts`・`tests/security/game-leaks.test.ts`・`tests/unit/game-views.test.ts` |
| 5   | Room DO: 締切・発表の表示時間と Alarm                                              | ✅   | `scheduler.ts`（`game-progress`）                                      | 同上（締切を過去にずらして Alarm を実行）                                                              |
| 6   | Room DO: スキーマ v2（`commands`・`is_gm`・`event_type`）                          | ✅   | `schema.ts`・`streams.ts`                                              | 同上（再送・別人の ID・古い版）                                                                        |
| 7   | D1: ルームの状態・監査ログ、もう一度遊ぶときのルームコードの確認                   | ✅   | `outbox.ts`（`ROOM_STATUS`）                                           | 同上（役職を書かないこと）                                                                             |
| 8   | 画面: ルーム作成（自動 GM のみ）、ロビーの設定・開始・参加者の削除・GM の参加      | ✅   | `routes/gm/`・`routes/play/`・`features/online/LobbyPanels.tsx`        | `tests/e2e/game.spec.ts`・`lobby.spec.ts`                                                              |
| 9   | 画面: ゲーム本体、GM メニュー、もう一度遊ぶ                                        | ✅   | `features/online/`・`stores/room-store.ts`・`services/room-socket.ts`  | `tests/e2e/game.spec.ts`・`tests/unit/online-commands.test.ts`                                         |
| 10  | 実機での確認                                                                       | ⬜   | —                                                                      | dev 環境へのデプロイ後、ユーザーに依頼する                                                             |

## 3. 初期完成条件（v1.0.0 第19章）の進み具合

| #      | 条件                                                           | 状況 | 備考                                                                                                                                                                              |
| ------ | -------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1      | iOS・Android で起動する                                        | 🟡   | スマホのブラウザで動く Web アプリ（D-017）。Chromium のスマホエミュレーションで確認済み。実機でホーム画面への追加と起動を確認（ユーザー報告、2026-12-10。端末ごとの詳細は未受領） |
| 2      | GM がアカウントを作成できる → GM として利用開始できる（D-019） | ✅   |                                                                                                                                                                                   |
| 3      | GM がゲームルームを作成できる                                  | ✅   |                                                                                                                                                                                   |
| 4      | QR コードでプレイヤーが参加できる                              | ✅   | QR の URL（`/join/<コード>`）からの参加を E2E で確認。実機でルームの作成と参加を確認（ユーザー報告、2026-12-10）                                                                  |
| 5      | 各プレイヤーが自分の役職を確認できる                           | ✅   | オンライン（各自のスマホ。E2E）と 1 台回しで確認。実機のオンライン対戦は未確認                                                                                                    |
| 6      | 人狼・占い師・騎士の能力が動作する                             | ✅   | 8 役職すべてエンジンに実装。オンラインでも同じエンジンを DO で動かす（統合テストで襲撃・占い・護衛を含む 7 人のゲームを確認）                                                     |
| 7      | 昼夜の進行が動作する                                           | ✅   | オンラインは締切による自動進行（Alarm）。1 台回しでも動作                                                                                                                         |
| 8      | 投票・処刑が動作する                                           | ✅   | オンラインは各自のスマホで投票。1 台回しは 2 方式                                                                                                                                 |
| 9      | 勝敗判定が動作する                                             | ✅   | オンライン・1 台回しとも、判定はエンジン（オンラインはサーバー）                                                                                                                  |
| 10     | 人間 GM と自動 GM を切り替えられる                             | 🟡   | Phase 4 は自動 GM だけ（D-033）。人間 GM・ハイブリッドは Phase 5                                                                                                                  |
| 11〜13 | 独自役職・能力・勝利条件                                       | ⬜   | Phase 6                                                                                                                                                                           |
| 14     | 通信切断から復帰できる                                         | 🟡   | ゲーム中の再接続（スナップショットから続きを表示し、そのまま操作を続ける）を統合テストと E2E（再読み込み）で確認。返事のない操作は同じ ID で送り直す。実機での回線断は未確認      |
| 15     | 秘密情報が漏洩しない                                           | 🟡   | オンラインは受信者ごとの画面情報だけを送り、7 人のゲームで全員の全メッセージを検査。夜は通信量をそろえる。総合的な確認は Phase 8                                                  |
| 16     | ゲーム履歴を保存できる                                         | ⬜   | Phase 7                                                                                                                                                                           |
| 17     | 重要操作のログを確認できる                                     | 🟡   | 監査ログを D1 に保存（ルーム作成・参加・退出・削除・開始・フェーズの変化・一時停止・再開・強制進行・中止・終了・もう一度遊ぶ。役職は書かない）。閲覧画面は Phase 5                |

## 4. テスト（2026-12-10）

| 種類                                                 | 場所                | 件数 | 結果 |
| ---------------------------------------------------- | ------------------- | ---- | ---- |
| ユニット（Node）                                     | `tests/unit`        | 181  | ✅   |
| 統合（workerd）                                      | `tests/integration` | 17   | ✅   |
| 対戦（workerd 上の DO に複数の WebSocket で接続）    | `tests/multiplayer` | 13   | ✅   |
| セキュリティ（workerd）                              | `tests/security`    | 19   | ✅   |
| E2E（Playwright・Chromium のスマホエミュレーション） | `tests/e2e`         | 9    | ✅   |
| 合計                                                 |                     | 239  | ✅   |

ユニットの内訳: エンジンの場面テスト 45、オンライン用のエンジン 18、自動対戦 7（4 設定 × 60 ゲームを含む）、ルール・配役・乱数 21、1 台回しの進行 12、接続情報の符号化 16、接続テストの診断・メッセージ・結果 28、共有スキーマ 14、State Machine 11、画面情報の詰め物と差分 3、操作の送信（詰め物・再送） 6。
