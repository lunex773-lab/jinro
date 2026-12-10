# デプロイ（deployment.md）

最終更新: 2026-12-09

GitHub Actions から Cloudflare（Free プラン。D-016）へデプロイする（D-003）。秘密情報は GitHub Secrets にだけ置き、リポジトリには入れない。

> **注意**: このリポジトリは**公開（public）**です。Actions のログも公開されます。Secrets の値はログで自動的に伏せ字になりますが、トークンを Issue・コミット・ログ出力に書かないでください。

## 1. 仕組み

| ワークフロー | きっかけ                                                                          | 内容                                                                               |
| ------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `ci.yml`     | main 以外への push、Pull Request                                                  | 型チェック・Lint・整形・テスト・Web ビルド・dev/production の dry-run・E2E         |
| `deploy.yml` | main への push → **dev**<br>手動実行（Run workflow）→ **dev / production** を選択 | `ci.yml` と同じ検証 → D1 の用意 → D1 マイグレーション → Worker デプロイ → 動作確認 |

デプロイの手順（`deploy.yml`）:

1. Secrets がなければ止める（main への push では警告を出してデプロイだけ飛ばす。手動実行ではエラー）。
2. D1 データベース（dev: `werewolf-gm-dev`、production: `werewolf-gm-prod`）を名前で探し、**なければ作成する**（場所のヒント: アジア太平洋）。見つけた ID を `wrangler.toml` に差し込む（コミットはしない）。
3. `wrangler d1 migrations apply --remote` で未適用のマイグレーションを適用する。
4. Web をビルドし、`wrangler deploy --env <環境>` で Worker と静的ファイルをデプロイする。
5. 表示された `https://<Worker名>.<サブドメイン>.workers.dev` に `/api/health` を問い合わせ、セキュリティヘッダーも確認する。

## 2. 初回だけ必要な設定（ユーザー作業）

### 2.1 Cloudflare

1. **workers.dev サブドメインの用意**: Cloudflare ダッシュボードで「Workers & Pages」を一度開き、`<好きな名前>.workers.dev` のサブドメインを登録する（初めて Workers を使うアカウントの場合）。
2. **API トークンの作成**: ダッシュボード → 右上のプロフィール → 「API トークン」→「トークンを作成する」。
   - テンプレート「**Cloudflare Workers を編集する**（Edit Cloudflare Workers）」を選ぶ。
   - 権限に **「アカウント」→「D1」→「編集」を追加**する（テンプレートには D1 が入っていないため）。
   - 「アカウント リソース」は自分のアカウントだけを含める。
   - 作成したトークンを控える（一度しか表示されない）。
3. **アカウント ID の確認**: ダッシュボードの「Workers & Pages」の概要ページ右側、またはアカウントのホームに表示される「アカウント ID」。

### 2.2 GitHub（リポジトリの Settings）

1. 「Secrets and variables」→「Actions」→「New repository secret」で 2 つ登録する。

   | 名前                    | 値                   |
   | ----------------------- | -------------------- |
   | `CLOUDFLARE_API_TOKEN`  | 2.1 で作ったトークン |
   | `CLOUDFLARE_ACCOUNT_ID` | 2.1 のアカウント ID  |

2. （推奨）「Environments」で `production` を作り、次を設定する。
   - 「Required reviewers」に自分を入れる（本番デプロイの前に承認が必要になる）。
   - 「Deployment branches and tags」を `main` だけにする。
3. （任意）既存の D1 データベースを使いたい場合だけ、Environment `dev` / `production` の Variables に `D1_DATABASE_ID`（UUID）を登録する。登録しなければ自動で探す・作る。

### 2.3 デプロイ

1. 作業ブランチを main にマージする（または早送りで取り込む）→ `Deploy` が動き、dev 環境へデプロイされる。Secrets の登録前に main に取り込んだ場合は、デプロイが飛ばされる（警告だけで失敗にはならない）。登録後に Actions → Deploy → 「Run workflow」→ `dev` で実行する。
2. Actions の実行結果（Deploy → デプロイ）に表示される URL を開いて確認する。
3. 本番: Actions → Deploy → 「Run workflow」→ `production` を選んで実行する。
4. 接続テスト（Phase 3）: dev 環境の URL の `/offline/connection-test`（トップ画面からの入口はない。ホスト方式は保留。D-032）。手順は `connection-test.md`。カメラと端末同士の接続は HTTPS でしか動かないので、デプロイした URL で試す。

## 3. ローカル開発

```bash
pnpm install
pnpm db:migrate:local   # ローカル D1 にマイグレーションを適用
pnpm build              # Web をビルド（wrangler dev が配信する）
pnpm dev:api            # http://localhost:8787 （Web と API を同一オリジンで配信）
```

画面を作りながら確認するときは、別のターミナルで `pnpm dev:web`（http://localhost:5173 。`/api` は 8787 へ転送）。

同じ Wi-Fi のスマホから確認するときは `http://<PC の LAN の IP>:8787` を開く（HTTP なので Cookie に Secure は付かない）。

## 4. 検証コマンド

```bash
pnpm typecheck       # 型チェック（全パッケージ＋テスト）
pnpm lint            # ESLint
pnpm format:check    # Prettier
pnpm test            # ユニット（Node）＋ 統合・セキュリティ（workerd）
pnpm test:e2e        # Playwright（ビルド＋wrangler dev を自動起動）
pnpm deploy:dry-run  # dev / production の設定とバンドルの検証（認証不要）
```

## 5. トラブルシューティング

| 症状                                        | 確認すること                                                                                           |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 「デプロイをスキップしました」の警告        | Secrets の 2 つが登録されているか                                                                      |
| `Authentication error` / `10000`            | トークンの権限（Workers Scripts 編集・D1 編集）と対象アカウント                                        |
| workers.dev の URL が出ない・動作確認が失敗 | workers.dev サブドメインを登録したか（2.1-1）。初回は反映に数分かかることがある                        |
| D1 の作成に失敗                             | Free プランの D1 データベース数の上限。不要な DB を削除するか、`D1_DATABASE_ID` で既存の DB を指定する |
