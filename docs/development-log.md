# 開発記録（development-log.md）

## 2026-12-08 Phase 0：既存環境調査と計画作成

### 実施内容

- リポジトリを調査した。`README.md` のみで、既存実装はない。
- 開発環境を調査した。Node 22 / pnpm 10 / npm レジストリ接続可。Cloudflare 認証情報なし。iOS / Android ツールチェーンなし。
- 2つの設計書（v1.0.0 / UNAS v1.1.0）を `docs/spec/` に原文のまま保存した。
- 設計書間の矛盾と未確定事項をユーザーに質問した。回答を `docs/decisions.md`（D-001〜D-014）に記録した。
- 調査結果・Phase 1 計画・UNAS 統合計画を `docs/implementation-plan.md` にまとめた。

### 変更理由

- v1.0.0 第20章と UNAS 第13章は、どちらも「調査と計画を提示したら停止して承認を待つ」ことを求めている。
- コンテナは使い捨てなので、仕様と決定事項を後続の作業で参照できるようリポジトリに残した。

### 未解決

- 計画書の提案 P-01〜P-25 の承認。
- 質問 Q-01（Cloudflare のプラン）、Q-02（Expo アカウント）。

### 次の作業

- 承認後に Phase 1（基盤構築）へ進む。

## 2026-12-09 Phase 1：基盤構築

### 実施内容

- **モノレポ**: pnpm workspace、TypeScript 6（strict）、ESLint 10（型情報あり）、Prettier、Vitest 5（Node と workerd の 2 プロジェクト）。
- **packages/shared**: フェーズ・GM モード・タイマー初期値・ルームコード・エラーコードの定数、権限・ルーム・イベント封筒の型、Zod スキーマ（表示名・ルームコード・リクエスト・WebSocket メッセージ）。
- **packages/game-engine**: State Machine（P-03 の遷移表、`phaseVersion`、一時停止と再開による締切延長）。
- **services/cloudflare**:
  - Hono の API（ヘルスチェック、GM 識別子、ルーム作成・検索・参加・退出・スナップショット、WebSocket）。
  - 共通処理（リクエスト ID、構造化ログ、Origin 検証、エラー応答、本文サイズ上限）。
  - Room Durable Object（SQLite・WebSocket Hibernation・受信者ごとのイベント列・再接続時の差分同期・内部スケジューラー・Outbox・レート制限）。
  - D1 マイグレーション（`gm_identities`・`rooms`・`players`・`audit_logs`）。
  - `wrangler.toml` で local / dev / production を分離。
- **apps/web**: React + Vite の SPA（トップ、GM ホーム、ルーム作成、QR 表示、参加コード入力、名前入力、ロビー、退出）。再接続つき WebSocket、プライバシーシールド、日本語文言の集約、CSP などのセキュリティヘッダー。
- **テスト**: ユニット 19、統合 17、セキュリティ 17、E2E 2（計 55）。
- **GitHub Actions**: `ci.yml`（検証一式＋E2E）、`deploy.yml`（dev 自動・production 手動、D1 の自動準備、マイグレーション、デプロイ後の動作確認）。GitHub 上で CI の成功を確認した。
- **ドキュメント**: `architecture.md`・`database.md`・`api.md`・`game-rules.md`・`implementation-status.md`・`known-issues.md`・`deployment.md`・`README.md` を作成。

### 変更理由・判断

- D-017 / D-019 / D-020 / D-021（ユーザー回答）により、Expo と Better Auth をやめ、Web アプリと端末保存の GM トークンにした。
- イベント番号を受信者ごとにした（共通の連番だと、番号の飛びから秘密イベントの存在が漏れるため）。
- 接続状態（PRESENCE）は保存せずに送るだけにした（Free プランの書き込み量の節約）。
- 存在しないルーム ID で DO を作らないよう、先に D1 で確認するようにした（DO の乱造を防ぐ）。
- D1 の用意をデプロイ時に自動化した（D-022。P-24 からの変更。Phase 1 報告で確認を依頼）。
- QR 表示を Phase 2 から前倒しした（数行で済み、参加の E2E に必要だったため）。
- 画面確認で見つけた問題を直した: 未接続の表示が色だけで分かりにくかったため、文字でも表示するようにした。
- 退出も監査ログに記録するようにした（参加は記録していたため）。

### 採用したバージョン（2026-12-09 時点で確認）

- TypeScript 6.0.3（TypeScript 7 は typescript-eslint が未対応のため見送り）。
- Hono 4.13.24（5.0.0 は公開直後のため見送り）。
- `@cloudflare/vitest-pool-workers` は非推奨になっていたため、後継の `@cloudflare/vitest-plugin` 1.11.1 を使用。
- GitHub Actions: actions/checkout v7、pnpm/action-setup v6、actions/setup-node v7、actions/upload-artifact v7。

### 未解決

- 実際のデプロイ（ユーザーが Secrets を登録した後に実行される）。
- 実機（iOS Safari・Android Chrome）での確認。
- `known-issues.md` の各項目（ルームコード検索のレート制限など）。

### 次の作業

- Phase 1 の報告を行い、承認を待つ。
- 承認後、Phase 2（基本ゲーム＋UNAS、8 役職）の詳細計画を立てる。

## 2026-12-09 Phase 1 承認

- ユーザーが Phase 1 を承認した（D-022 と QR 表示の前倒しを含む）。
- 新しい要望: 「インターネットが使えない環境でも使えるよう、オンラインとオフラインでモードを分ける」。
  - 遊び方・GM の扱い・実装時期などを質問して確定させてから、Phase 2 の計画に反映する。

## 2026-12-09 オフラインモードの方針決定と Phase 2 計画

### 実施内容

- オフラインモードについて質問し、回答を D-023〜D-026 に記録した。
  - 2 モード（オンライン／オフライン）。オフラインは PWA。
  - オフラインの遊び方は「1 台回し（自動 GM）」と「ホスト方式（作成者の端末がホスト。ホストもプレイ、自動 GM）」。
  - 1 台回しは、夜の持ち時間を全員同じにし、占い・霊媒の結果は自分の番で表示し、投票方法はルーム設定で選ぶ。
  - オフラインを先に作る。
- ホスト方式の技術検証（この環境の Chromium 同士）: 中継サーバーなしの WebRTC で約 1.6 秒で接続できた。接続情報は圧縮して約 300 バイトで、QR コード 1 枚に収まる。
- `vite-plugin-pwa` 2.0.0 が Vite 8 に対応していることを確認した。
- `phase2-plan.md` を作成した（ロードマップの変更と P-26〜P-34 を含む）。

### 次の作業

- Phase 2 計画の承認を待つ。
