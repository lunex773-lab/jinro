# WEREWOLF GM 完全実装設計書・Claude Code引き継ぎ仕様書

> この文書はユーザーから提供された設計書の原文である（2026-12-08 受領）。
> 本文は改変しない。UNAS v1.1.0 および `docs/decisions.md` の決定事項によって上書きされた箇所は `docs/decisions.md` を正とする。

- Version: 1.0.0
- Project Type: Private Multiplayer Social Deduction Platform
- Target: iOS / Android
- Development: Claude Code
- Architecture: Cloudflare Serverless Architecture
- Document Status: Implementation Specification

---

## 第1章 プロジェクト概要

### 1.1 プロジェクトの目的

WEREWOLF GMは、対面形式の人狼ゲームをスマートフォンとクラウドサーバーによって管理・進行するアプリケーションである。

人間GMと自動GMの両方に対応し、役職配布、能力処理、投票、勝敗判定、ゲームログ管理などを一元化する。

さらに、ユーザーが独自の役職、能力、陣営、勝利条件、ゲームルールを自由に作成できる拡張型システムを実現する。

### 1.2 確定済みプロダクト仕様

| 項目 | 確定仕様 |
|---|---|
| プレイ形式 | 対面プレイ |
| GM方式 | 人間GM・自動GMのハイブリッド |
| ルール | 標準人狼＋特殊役職 |
| 利用規模 | プライベート |
| 対応OS | iOS・Android |
| プレイヤー端末 | 各自のスマートフォン |
| 参加人数 | 固定上限なし |
| 通信方式 | インターネット必須 |
| 役職作成 | 完全自由 |
| 能力作成 | 完全自由 |
| 勝利条件 | カスタム対応 |
| サーバー | Cloudflare |
| 開発環境 | Claude Code |

### 1.3 開発上の最重要原則

1. ゲームの正本はサーバーに置く。
2. クライアント側で勝敗や役職を確定させない。
3. GM権限とプレイヤー権限を完全に分離する。
4. 役職と能力を追加してもゲームエンジンの基本部分を変更しない。
5. ゲーム途中の切断・再接続に対応する。
6. すべての重要操作を記録する。
7. 人間GMと自動GMの切り替えでゲーム状態を破壊しない。
8. 人数に固定されたビジネスロジックを作らない。
9. 将来のルール拡張を妨げない。
10. セキュリティを後付けにしない。

---

## 第2章 技術スタック

### 2.1 採用技術

| 領域 | 技術 | 用途 |
|---|---|---|
| モバイル | React Native | アプリ本体 |
| 開発基盤 | Expo | iOS・Android開発 |
| 言語 | TypeScript | 共通実装 |
| API | Cloudflare Workers | API・認証・権限検証 |
| リアルタイム | Durable Objects | ルーム状態・WebSocket |
| データベース | Cloudflare D1 | 永続データ |
| ファイル | Cloudflare R2 | 画像・音声・素材 |
| 認証 | Better Auth | GMアカウント |
| 状態管理 | Zustand | クライアント状態 |
| データ検証 | Zod | 入力・API検証 |
| テスト | Vitest | 単体・統合テスト |
| E2E | Maestro等 | 実機操作テスト |
| CI/CD | GitHub Actions | 自動テスト・デプロイ |

各ライブラリの採用時には、Expo SDKとの互換性とメンテナンス状況を確認すること。

### 2.2 推奨リポジトリ構成

既存リポジトリが存在する場合、最初に現在の構造を調査し、既存設計を可能な限り再利用する。

新規構築の場合の推奨構造：

```
werewolf-gm/
│
├── apps/
│   └── mobile/
│       ├── app/
│       │   ├── (auth)/
│       │   ├── (gm)/
│       │   ├── (player)/
│       │   ├── (lobby)/
│       │   └── _layout.tsx
│       │
│       ├── components/
│       ├── features/
│       │   ├── auth/
│       │   ├── lobby/
│       │   ├── gm/
│       │   ├── player/
│       │   ├── roles/
│       │   ├── voting/
│       │   └── results/
│       │
│       ├── hooks/
│       ├── stores/
│       ├── services/
│       ├── theme/
│       └── assets/
│
├── packages/
│   ├── shared/
│   │   ├── types/
│   │   ├── schemas/
│   │   ├── constants/
│   │   └── utilities/
│   │
│   ├── game-engine/
│   │   ├── state-machine/
│   │   ├── role-engine/
│   │   ├── ability-engine/
│   │   ├── resolution-engine/
│   │   ├── voting-engine/
│   │   └── victory-engine/
│   │
│   └── ui/
│
├── services/
│   └── cloudflare/
│       ├── src/
│       │   ├── index.ts
│       │   ├── routes/
│       │   ├── middleware/
│       │   ├── durable-objects/
│       │   ├── repositories/
│       │   ├── security/
│       │   └── services/
│       │
│       ├── migrations/
│       └── wrangler.toml
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── multiplayer/
│   ├── security/
│   └── e2e/
│
├── docs/
│   ├── architecture.md
│   ├── database.md
│   ├── api.md
│   ├── game-rules.md
│   └── development-log.md
│
├── .github/
│   └── workflows/
│
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.json
└── README.md
```

---

## 第3章 システムアーキテクチャ

### 3.1 全体構成

```mermaid
flowchart TB
    GM[GM Smartphone]
    P1[Player Smartphone]
    P2[Player Smartphone]
    P3[Player Smartphone]
    API[Cloudflare Workers]
    AUTH[Better Auth]
    DO[Room Durable Object]
    D1[(Cloudflare D1)]
    R2[(Cloudflare R2)]
    GM --> API
    P1 --> API
    P2 --> API
    P3 --> API
    API --> AUTH
    API --> DO
    DO --> D1
    API --> D1
    API --> R2
    DO -. WebSocket .-> GM
    DO -. WebSocket .-> P1
    DO -. WebSocket .-> P2
    DO -. WebSocket .-> P3
```

### 3.2 各コンポーネントの責任

#### Cloudflare Workers

担当：

* API受付
* Better Auth連携
* アクセストークン検証
* ルーム参加認証
* GM権限検証
* リクエスト検証
* Durable Objectsへの処理委譲

#### Durable Objects

1ゲームルームにつき1つのRoom Durable Objectを割り当てる。

担当：

* ゲーム状態管理
* WebSocket接続管理
* プレイヤー接続状態
* フェーズ管理
* 投票受付
* 能力受付
* 能力解決処理
* 勝敗判定
* タイマー管理
* ゲームイベント管理

同一ルーム内の状態変更は単一の権威ある処理系で直列化する。

#### Cloudflare D1

担当：

* GMアカウント情報
* ルーム情報
* プレイヤー情報
* 役職定義
* ゲーム設定
* ゲーム履歴
* 永続イベント
* 監査ログ

#### Cloudflare R2

担当：

* 役職画像
* キャラクター画像
* BGM
* 効果音
* カスタム素材

秘密情報を含むファイルは公開バケットに置かない。

### 3.3 人数無制限の設計方針

「人数無制限」とは、製品仕様として固定の参加人数上限を設けないことを意味する。

物理的な無限接続を保証するものではない。

以下の方式を採用する。

* プレイヤー人数を固定配列で管理しない。
* データベースの人数制限を設けない。
* 役職構成を人数に応じて動的生成する。
* ページネーションを導入する。
* プレイヤー一覧を差分同期する。
* 投票結果をサーバー側で集計する。
* WebSocket接続数を監視する。
* ルームごとに負荷・接続数・通信量を計測する。
* 管理者がルームごとの安全上限を設定できるようにする。

同一ルームの権威あるゲーム状態は1つのDurable Objectが管理する。

大規模ルームでは読み取り専用の配信処理や接続負荷の分散を検討する。ただし、投票・役職・勝敗などの正本を複数の独立した処理系に分散させない。

初期版では実測によって安全な参加人数を決定する。

---

## 第4章 認証・プレイヤー管理

### 4.1 GM認証

Better Authを使用する。

初期対応：

* メールアドレス認証
* パスワード認証
* セッション管理
* ログアウト
* パスワード再設定

### 4.2 プレイヤー認証

一般プレイヤーはGMアカウントを必要としない。

ルーム参加時に以下を実行する。

1. QRコードまたはルームコードを取得。
2. プレイヤー名を入力。
3. 参加リクエストを送信。
4. サーバーが参加トークンを発行。
5. プレイヤー専用セッションを生成。

参加トークンは十分なエントロピーを持つランダム値とし、ルーム単位・プレイヤー単位で失効できるようにする。

トークンは端末の安全なストレージに保存する。

### 4.3 権限

以下の権限を分離する。

| 権限 | できること |
|---|---|
| GM | 全体管理・秘密情報閲覧 |
| PLAYER | 自分に許可された操作 |
| OBSERVER | 公開情報の閲覧 |
| SYSTEM | ゲームエンジンの内部処理 |

GMの権限を一般プレイヤーのトークンで取得できないようにする。

---

## 第5章 ゲーム管理システム

### 5.1 ゲームモード

#### HUMAN_GM

人間GMが進行を担当する。

#### AUTO_GM

自動GMエンジンが進行を担当する。

#### HYBRID_GM

人間GMと自動GMを併用する。

ゲーム途中の切り替えに対応する。

切り替え時は現在のゲーム状態を引き継ぎ、未処理のイベントやタイマーを二重実行しない。

### 5.2 GM操作一覧

* ゲーム作成
* ゲーム開始
* プレイヤー追加・削除
* プレイヤーの参加承認
* 役職構成設定
* ランダム役職配布
* 手動役職配布
* 昼・夜フェーズ移行
* フェーズ時間変更
* 投票締切
* 投票結果確認
* 能力実行状況確認
* 能力の手動処理
* プレイヤー死亡
* プレイヤー復活
* 特殊イベント実行
* ゲーム一時停止
* ゲーム再開
* GMモード変更
* ゲーム強制終了
* 結果公開

重要操作は確認画面を挟み、操作履歴に保存する。

---

## 第6章 ゲームエンジン

### 6.1 State Machine

以下の状態を定義する。

```
LOBBY
ROLE_ASSIGNMENT
NIGHT
NIGHT_RESOLUTION
DAY
VOTING
VOTE_RESOLUTION
FINISHED
CANCELLED
```

遷移条件はサーバー側で管理する。

```mermaid
stateDiagram-v2
    [*] --> LOBBY
    LOBBY --> ROLE_ASSIGNMENT
    ROLE_ASSIGNMENT --> NIGHT
    NIGHT --> NIGHT_RESOLUTION
    NIGHT_RESOLUTION --> DAY
    DAY --> VOTING
    VOTING --> VOTE_RESOLUTION
    VOTE_RESOLUTION --> NIGHT
    VOTE_RESOLUTION --> FINISHED
    DAY --> FINISHED
    LOBBY --> CANCELLED
    FINISHED --> [*]
    CANCELLED --> [*]
```

状態遷移ごとに次を保存する。

* game_id
* phase
* phase_version
* started_at
* deadline_at
* transition_reason
* event_id

### 6.2 タイマー

初期値：

| フェーズ | 初期時間 |
|---|---|
| 昼の議論 | 300秒 |
| 投票 | 30秒 |
| 夜 | 60秒 |

すべてGM設定で変更可能とする。

サーバー側の期限時刻を基準に処理する。

アプリがバックグラウンドに移行してもタイマーを停止しない。

Durable ObjectsのAlarmなどを利用し、処理の再起動・復旧を考慮する。

### 6.3 同時処理

重要操作には以下を実装する。

* idempotency_key
* event_id
* phase_version
* server_timestamp
* transaction管理
* 二重処理防止
* 古い状態からの操作拒否

例えば、投票締切と同時に送信された投票はサーバーが定義した締切判定に従って受理または拒否する。

クライアントの時計は信用しない。

---

## 第7章 役職・陣営システム

### 7.1 初期役職

標準役職：

* 村人
* 人狼
* 占い師
* 騎士
* 霊媒師
* 狂人
* 魔女
* 恋人

上記を初期プリセットとして用意する。

各役職の正式な能力仕様・処理優先順位・陣営・勝利条件は、バージョン管理されたルールセットとして定義する。

### 7.2 Role Definition

```ts
interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  factionId: string;
  abilities: AbilityDefinition[];
  winConditionIds: string[];
  visibilityRules: VisibilityRule[];
  tags: string[];
  version: number;
}
```

### 7.3 Faction Definition

```ts
interface FactionDefinition {
  id: string;
  name: string;
  description: string;
  winConditionIds: string[];
  memberVisibility: "none" | "members" | "custom";
}
```

陣営を固定の列挙型にせず、カスタム陣営を作成可能にする。

---

## 第8章 完全自由な役職・能力エディター

本プロジェクトの重要な独自機能である。

### 8.1 エディターの目的

ユーザーがプログラミングを行わずに独自役職を作成できるようにする。

作成可能な要素：

* 役職名
* 役職説明
* 所属陣営
* 能力
* 使用タイミング
* 使用回数
* 対象人数
* 対象条件
* 対象選択方式
* 能力の効果
* 処理優先順位
* 情報公開範囲
* 勝利条件
* 特殊勝利条件
* 他役職との相互作用

### 8.2 Ability Definition

```ts
interface AbilityDefinition {
  id: string;
  name: string;
  description: string;
  activationPhase: string[];
  activationCondition: RuleExpression[];
  targetConfig: {
    minTargets: number;
    maxTargets: number;
    allowSelf: boolean;
    allowDead: boolean;
    targetFactionIds?: string[];
  };
  effects: RuleEffect[];
  priority: number;
  usageLimit: {
    type: "unlimited" | "once" | "limited" | "per_phase";
    count?: number;
  };
  visibility: "private" | "public" | "gm_only";
}
```

### 8.3 能力エンジン

能力効果は宣言型のDSL（Domain Specific Language）で定義する。

使用可能な効果の例：

```ts
type RuleEffect =
  | { type: "KILL"; target: string }
  | { type: "PROTECT"; target: string }
  | { type: "INVESTIGATE"; target: string }
  | { type: "REVEAL_FACTION"; target: string }
  | { type: "REVEAL_ROLE"; target: string }
  | { type: "BLOCK_ABILITY"; target: string }
  | { type: "SILENCE"; target: string }
  | { type: "REVIVE"; target: string }
  | { type: "MODIFY_VOTE"; target: string; amount: number }
  | { type: "APPLY_STATUS"; target: string; statusId: string }
  | { type: "REMOVE_STATUS"; target: string; statusId: string };
```

これは初期効果セットであり、将来追加可能にする。

任意のJavaScript、Python、外部コードの実行は禁止する。

理由：

* 不正コードの実行防止
* サーバーの安全性確保
* 無限ループ防止
* 能力処理の再現性
* ルールのバージョン管理

### 8.4 条件式

条件式は以下のような構造にする。

```ts
type RuleExpression =
  | { type: "AND"; conditions: RuleExpression[] }
  | { type: "OR"; conditions: RuleExpression[] }
  | { type: "NOT"; condition: RuleExpression }
  | { type: "PLAYER_ALIVE"; playerId: string }
  | { type: "PLAYER_FACTION"; playerId: string; factionId: string }
  | { type: "PHASE_IS"; phase: string }
  | { type: "STATUS_EXISTS"; playerId: string; statusId: string };
```

実際のエディターではプレイヤーがIDを直接入力するのではなく、対象選択UIと条件ビルダーから生成する。

### 8.5 能力処理順序

能力を受け付ける段階と、効果を解決する段階を分離する。

処理例：

1. 能力受付
2. 入力検証
3. 使用条件検証
4. 対象検証
5. 使用回数確認
6. 能力キュー登録
7. 優先順位による並べ替え
8. 効果解決
9. 状態更新
10. 勝利条件再評価
11. 結果通知

能力同士の競合は、優先順位とルールセットに定義された競合解決規則に従う。

---

## 第9章 勝利条件エンジン

勝利条件は役職や陣営に直接埋め込まない。

独立したルール定義として保存する。

対応する条件：

* 特定陣営の全滅
* 特定陣営の人数優位
* 生存人数条件
* 特定役職の生存
* 特定役職の死亡
* 特定プレイヤーの生存
* 特定イベントの発生
* 指定ターンまでの生存
* 特殊能力の成功
* 複数条件のAND・OR組み合わせ

勝利判定はゲーム状態変更後に必ず実行する。

複数陣営が同時に勝利条件を満たす場合の処理は、ルールセットで明示的に設定する。

---

## 第10章 投票・夜間行動

### 10.1 投票

* 生存者のみ投票可能。
* 自分への投票可否を設定可能。
* 投票変更可否を設定可能。
* 無投票の扱いを設定可能。
* 同票時の処理を設定可能。
* 投票公開・非公開を設定可能。
* GMによる再投票操作に対応。

### 10.2 夜間行動

* 役職に応じた能力表示。
* 対象選択。
* 能力使用確認。
* 使用済み状態表示。
* 能力受付終了。
* 結果処理。
* 個別通知。

能力を持たないプレイヤーには不要な操作画面を表示しない。

---

## 第11章 モバイルUI

### 11.1 デザイン方針

プレミアムなダークファンタジーUIを採用する。

方向性：

* 黒・濃紺を基調とする。
* ゴールドをアクセントにする。
* 役職ごとに識別しやすい色を用意する。
* アニメーションは滑らかにする。
* 過度な装飾で操作性を損なわない。
* ゲーム中の操作数を減らす。
* iOS・Androidで一貫した操作体験にする。

### 11.2 GM画面

```
GM HOME
├── 新しいゲーム
├── ゲーム履歴
├── 役職エディター
├── ルールセット
└── 設定

GAME ROOM
├── 参加者一覧
├── 役職構成
├── ゲーム進行
├── 能力管理
├── 投票管理
├── ゲームログ
└── 結果
```

### 11.3 プレイヤー画面

```
PLAYER HOME
├── ルーム参加
├── QRコード読み取り
└── 参加履歴

PLAYER GAME
├── 自分の役職
├── 現在のフェーズ
├── 夜の能力
├── 昼の投票
├── 生死状態
└── ゲーム結果
```

### 11.4 画面プライバシー

* バックグラウンド移行時に秘密情報を隠す。
* 通知に役職を表示しない。
* 役職画面の再表示を制御できる。
* 端末のスクリーンショットへの注意表示を用意する。
* 秘密情報のキャッシュを必要最小限にする。

---

## 第12章 データベース設計

### 12.1 必須テーブル

* users — GMアカウント。
* rooms — ルーム情報。
* players — 参加者情報。
* game_sessions — ゲームセッション。
* role_definitions — 役職定義。
* faction_definitions — 陣営定義。
* ability_definitions — 能力定義。
* rule_sets — ルールセット。
* role_assignments — ゲーム中の役職割当。
* night_actions — 夜間行動。
* votes — 投票情報。
* player_statuses — プレイヤー状態。
* game_events — ゲームイベント。
* game_results — ゲーム結果。
* audit_logs — 操作監査ログ。

### 12.2 追加テーブル

* role_versions
* ability_versions
* rule_set_versions
* win_condition_definitions
* effect_definitions
* game_snapshots
* player_sessions
* room_invitations
* custom_assets
* gm_transitions

### 12.3 データ管理原則

* 主キーはUUID等の一意IDを使用。
* 外部キー制約を適切に設定。
* 作成日時・更新日時を記録。
* 重要データの変更履歴を保持。
* 役職・ルール定義をバージョン管理。
* ゲーム中に使用するルールセットを固定する。
* ゲーム終了後も過去のルールセットで結果を再現できるようにする。

秘密情報は一般プレイヤー向けの読み取り処理から分離する。

---

## 第13章 API設計

APIはRESTとWebSocketを併用する。

### 13.1 REST API

```
POST   /api/rooms
GET    /api/rooms/:roomId
POST   /api/rooms/:roomId/join
POST   /api/rooms/:roomId/leave
POST   /api/rooms/:roomId/start
POST   /api/rooms/:roomId/pause
POST   /api/rooms/:roomId/resume
POST   /api/rooms/:roomId/end
GET    /api/rooms/:roomId/state
GET    /api/rooms/:roomId/players
POST   /api/rooms/:roomId/roles/assign
POST   /api/rooms/:roomId/phase/transition
POST   /api/rooms/:roomId/votes
POST   /api/rooms/:roomId/actions
POST   /api/roles
GET    /api/roles
PUT    /api/roles/:roleId
POST   /api/abilities
PUT    /api/abilities/:abilityId
POST   /api/rule-sets
GET    /api/rule-sets
PUT    /api/rule-sets/:ruleSetId
```

すべてのエンドポイントで認証・認可・入力検証を行う。

### 13.2 WebSocketイベント

サーバーからクライアント：

```
ROOM_UPDATED
PLAYER_JOINED
PLAYER_LEFT
PLAYER_RECONNECTED
GAME_STARTED
GAME_PAUSED
GAME_RESUMED
ROLE_ASSIGNED
PHASE_CHANGED
TIMER_UPDATED
ACTION_ACCEPTED
ACTION_RESOLVED
VOTE_UPDATED
VOTE_RESULT
PLAYER_DIED
PLAYER_REVIVED
GAME_FINISHED
GAME_CANCELLED
```

クライアントからサーバー：

```
PLAYER_READY
PLAYER_ACTION
PLAYER_VOTE
PLAYER_CANCEL_ACTION
GM_COMMAND
GM_APPROVE
GM_REJECT
```

各イベントに以下を付与する。

```ts
interface GameEventEnvelope {
  eventId: string;
  roomId: string;
  eventType: string;
  sequence: number;
  phaseVersion: number;
  timestamp: string;
  payload: unknown;
}
```

イベントの配信先は権限ごとに制御する。

全員に同じイベントを配信する設計は禁止する。

---

## 第14章 セキュリティ

### 14.1 最重要対策

* GM・プレイヤーの権限分離。
* サーバー側での役職管理。
* 秘密情報の個別配信。
* WebSocket接続時の認証。
* 参加トークンの失効。
* レート制限。
* 入力検証。
* CSRF対策が必要な認証経路の保護。
* SQLインジェクション対策。
* ログへの秘密情報の過剰記録防止。
* ゲーム操作の監査。
* 重要操作の冪等性。

### 14.2 役職漏洩対策

一般プレイヤーに返すデータは、サーバー側で明示的に組み立てる。

内部のGameState全体をそのままクライアントに返してはならない。

以下を禁止する。

* 全員の役職を含むAPIレスポンス
* 一般プレイヤーによるGM APIアクセス
* 推測可能なルーム参加トークン
* 役職情報のプッシュ通知
* 秘密情報を含む公開ログ

---

## 第15章 障害・再接続・永続化

### 15.1 再接続

通信切断時：

1. ローカルにセッション識別情報を保持。
2. 再接続を試行。
3. トークンを検証。
4. サーバーから最新の公開状態を取得。
5. プレイヤー権限に応じた秘密情報を取得。
6. ゲームイベントの差分を同期。
7. 通常操作に復帰。

### 15.2 永続化

重要操作ごとにゲーム状態を永続化する。

対象：

* 役職配布
* フェーズ変更
* 能力確定
* 投票確定
* 死亡処理
* 復活処理
* 勝敗確定
* GMモード変更

Durable Objectsのメモリだけに状態を依存させない。

ゲーム状態の変更とイベント記録の整合性を確保する。

永続化にはDurable Objects Storageを利用し、D1には検索・履歴・アカウント関連情報を保持する。複数ストレージ間の分散トランザクションが必要になる設計は避ける。

---

## 第16章 テスト仕様

### 16.1 単体テスト

* 役職配布
* 能力受付
* 能力解決
* 勝敗判定
* 投票集計
* フェーズ遷移
* 条件式評価
* 特殊効果
* 使用回数制限

### 16.2 統合テスト

* ルーム作成
* 複数端末参加
* 役職配布
* 夜間行動
* 昼間投票
* 死亡処理
* GM切り替え
* ゲーム終了

### 16.3 セキュリティテスト

* 他人の役職取得を試みる。
* GM APIへの不正アクセス。
* 無効な参加トークン。
* 二重投票。
* 締切後の操作。
* 死亡後の能力使用。
* 古いphaseVersionでの操作。
* 改変された能力定義。
* DSLの無限再帰・過剰計算。
* 秘密情報のログ漏洩。

### 16.4 負荷テスト

人数無制限という仕様を検証するため、段階的に同時参加人数を増やす。

例：10人 / 20人 / 50人 / 100人 / 200人 / 500人

これは固定上限ではなく負荷試験の目標値である。

以下を測定する。

* 接続成功率
* WebSocket切断率
* 投票処理時間
* フェーズ切り替え時間
* メモリ使用量
* CPU使用量
* 通信量
* サーバー料金

---

## 第17章 開発ロードマップ

### Phase 0：既存環境調査

* GitHubリポジトリ調査
* 既存コード調査
* 既存Cloudflare設定調査
* Expo環境調査
* 既存認証環境調査
* 依存関係調査
* 開発・デプロイ方法確認

既存構造を確認せずに新規構成へ全面置換してはならない。

### Phase 1：基盤構築

* モノレポ構成
* TypeScript共通設定
* Expo初期設定
* Workers構築
* Durable Objects構築
* D1構築
* Better Auth導入
* GitHub Actions構築
* 開発環境・本番環境分離

### Phase 2：基本ゲーム

* ルーム作成
* QRコード参加
* プレイヤー管理
* 役職配布
* 村人・人狼・占い師・騎士
* 夜・昼・投票
* 勝敗判定

### Phase 3：GM機能

* 人間GM
* 自動GM
* ハイブリッドGM
* 手動介入
* GM切り替え
* ゲームログ

### Phase 4：拡張エンジン

* カスタム陣営
* カスタム役職
* カスタム能力
* 条件式エディター
* 効果エディター
* 勝利条件エディター
* ルールセット保存
* バージョン管理

### Phase 5：完成度向上

* UI改善
* アニメーション
* BGM
* 効果音
* ゲーム履歴
* 再接続
* 障害復旧
* プライバシー機能

### Phase 6：総合テスト

* iOS実機
* Android実機
* 複数端末同時接続
* 不正操作
* 大人数負荷
* 通信切断
* ゲーム復旧
* 料金計測

---

## 第18章 Claude Codeへの実装指示

以下の開発規則を厳守すること。

### 18.1 作業開始時

最初に必ず既存プロジェクトの構造を調査する。

確認対象：ディレクトリ構成 / package.json / 既存ライブラリ / TypeScript設定 / Expo設定 / Cloudflare設定 / D1スキーマ / Workers実装 / Durable Objects実装 / Git状態 / 環境変数 / 既存テスト

既存機能を破壊するような全面書き換えは禁止。

### 18.2 実装方式

必ず以下の順序で作業する。

1. 現状調査
2. 実装計画作成
3. 影響範囲分析
4. 必要なファイルの特定
5. 実装
6. 型チェック
7. Lint
8. 単体テスト
9. 統合テスト
10. ビルド
11. 実行確認
12. 変更記録

大規模変更では実装前に計画を提示する。

### 18.3 禁止事項

* 理由のない全面書き換え
* 既存コードの無断削除
* 型安全性を無視したanyの乱用
* クライアント側での勝敗確定
* クライアント側での秘密情報管理
* 任意コード実行型の能力エンジン
* ハードコードされた参加人数上限
* エラーを無視したビルド成功扱い
* テストを実行せずに完成扱い
* 秘密鍵やトークンのGitHubへの登録
* 未確認のCloudflare機能・料金・制限を前提にした実装

### 18.4 実装品質

各機能について以下を確認する。

正常系 / 異常系 / 権限違反 / 二重操作 / 通信切断 / データ復旧 / 型安全性 / UI表示 / iOS互換性 / Android互換性

### 18.5 開発記録

以下のファイルを継続的に更新する。

```
docs/
├── architecture.md
├── database.md
├── api.md
├── game-rules.md
├── implementation-status.md
├── development-log.md
├── known-issues.md
└── decisions.md
```

実装内容、変更理由、未解決問題、次の作業を記録する。

---

## 第19章 初期完成条件

初期版の完成条件は以下。

1. iOS・Androidで起動する。
2. GMがアカウントを作成できる。
3. GMがゲームルームを作成できる。
4. QRコードでプレイヤーが参加できる。
5. 各プレイヤーが自分の役職を確認できる。
6. 人狼・占い師・騎士の能力が動作する。
7. 昼夜の進行が動作する。
8. 投票・処刑が動作する。
9. 勝敗判定が動作する。
10. 人間GMと自動GMを切り替えられる。
11. 独自役職を作成できる。
12. 独自能力を定義できる。
13. 独自勝利条件を作成できる。
14. 通信切断から復帰できる。
15. 秘密情報が漏洩しない。
16. ゲーム履歴を保存できる。
17. 重要操作のログを確認できる。

すべての条件をテストで検証してから初期完成とする。

---

## 第20章 最初にClaude Codeへ実行させるタスク

最初から全機能を実装してはならない。

まずPhase 0とPhase 1の計画・環境調査から開始する。

Claude Codeへの初回指示：

> あなたは本プロジェクトのリードソフトウェアアーキテクト兼フルスタックエンジニアです。
> WEREWOLF GMの正式設計書に基づいて開発を開始してください。
> 最初の作業は既存環境の調査です。
>
> 【最初に実施すること】
> 1. 現在のリポジトリ構造を確認する。
> 2. package.jsonを確認する。
> 3. Expo・React Nativeの導入状況を確認する。
> 4. Cloudflare Workersの導入状況を確認する。
> 5. Durable Objectsの設定を確認する。
> 6. D1の設定と既存スキーマを確認する。
> 7. Better Authの導入状況を確認する。
> 8. Gitの状態を確認する。
> 9. 既存の機能・実装・依存関係を整理する。
> 10. 不足している環境を一覧化する。
>
> 【重要】
> 既存の構造を調査する前にコードを書き換えないでください。
> 既存コードを可能な限り再利用してください。
> 全面書き換えは禁止です。
>
> 【調査後に提出する内容】
> A. 現在の環境
> B. 既存実装の構成
> C. 不足している技術・機能
> D. 設計書との相違点
> E. Phase 1の実装計画
> F. 変更予定ファイル
> G. 必要な環境変数
> H. Cloudflare設定
> I. 想定される技術的リスク
>
> この調査が完了した段階で一度作業を停止し、実装計画を提示してください。
> ユーザーの承認後にPhase 1へ進みます。
> 以降の実装では、型チェック、Lint、テスト、ビルド、動作確認を必ず実施してください。
> 不明な仕様を勝手に決めず、矛盾や実現困難な要件があれば問題点と代替案を提示してください。

---

## 最終的な開発方針

WEREWOLF GMは、最初は個人・友人間で利用するプライベートアプリとして完成させる。

ただし、内部構造は将来的に以下へ発展できるようにする。

* 独自役職の作成・共有
* 独自陣営の作成
* 独自ゲームルールの作成
* カスタムゲームモード
* 観戦機能
* ゲーム履歴・統計
* ゲームテンプレート
* ルールセットのインポート・エクスポート

最優先事項は、自由度の高いゲームエンジンを安全に構築すること。

UIや演出を先行させず、サーバー、ゲーム状態管理、役職・能力処理、権限管理を先に完成させる。

この方針で開発を進める。
