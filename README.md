# WEREWOLF GM

対面人狼の進行を、みんなのスマホで。

GM（進行役）がルームを作り、参加者はスマホのカメラで QR コードを読んで参加する Web アプリです。役職・夜の行動・投票・勝敗はすべてサーバー（Cloudflare Durable Objects）で判定し、各自のスマホには自分に見えてよい情報だけを送ります。

> 開発中（Phase 1：基盤構築まで完了）。ゲーム本体は Phase 2 で実装します。進み具合は [docs/implementation-status.md](docs/implementation-status.md) を参照してください。

## 構成

| パス                   | 内容                                                                      |
| ---------------------- | ------------------------------------------------------------------------- |
| `apps/web`             | 画面（React + Vite）                                                      |
| `services/cloudflare`  | API・リアルタイム通信（Cloudflare Workers + Hono + Durable Objects + D1） |
| `packages/game-engine` | ゲームエンジン（純粋な TypeScript）                                       |
| `packages/shared`      | 画面とサーバーで共有する型・定数・入力検証                                |
| `tests`                | ユニット・統合・セキュリティ・E2E テスト                                  |

詳しくは [docs/architecture.md](docs/architecture.md)。

## はじめかた

必要なもの: Node.js 22 以上、pnpm 10（`corepack enable` で使えます）

```bash
pnpm install
pnpm db:migrate:local   # ローカル DB の準備
pnpm build              # 画面のビルド
pnpm dev:api            # http://localhost:8787 を開く
```

## 検証

```bash
pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build
pnpm test:e2e           # ブラウザでの E2E（Playwright）
pnpm deploy:dry-run     # デプロイ設定の検証
```

## デプロイ

GitHub Actions から Cloudflare にデプロイします。初回に必要な設定（Cloudflare の API トークンと GitHub Secrets）は [docs/deployment.md](docs/deployment.md) を参照してください。

## ドキュメント

| ファイル                                                       | 内容                       |
| -------------------------------------------------------------- | -------------------------- |
| [docs/spec/](docs/spec/)                                       | 設計書（原文）             |
| [docs/decisions.md](docs/decisions.md)                         | 決定事項（設計書より優先） |
| [docs/implementation-plan.md](docs/implementation-plan.md)     | Phase 0 の調査と計画       |
| [docs/architecture.md](docs/architecture.md)                   | アーキテクチャ             |
| [docs/database.md](docs/database.md)                           | データベース               |
| [docs/api.md](docs/api.md)                                     | API・WebSocket             |
| [docs/game-rules.md](docs/game-rules.md)                       | ゲームルール               |
| [docs/implementation-status.md](docs/implementation-status.md) | 実装状況                   |
| [docs/known-issues.md](docs/known-issues.md)                   | 既知の問題・制約           |
| [docs/deployment.md](docs/deployment.md)                       | デプロイ手順               |
| [docs/development-log.md](docs/development-log.md)             | 開発記録                   |
