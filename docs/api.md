# API（api.md）

最終更新: 2026-12-09（Phase 1 完了時点）。型は `packages/shared` が正本。

## 共通

- ベース: Web アプリと同じオリジンの `/api`（D-020）。
- 形式: JSON（UTF-8）。リクエスト本文の上限は 16KB。
- 認証: Cookie（`architecture.md` §3）。
  - GM: `wg_gm`
  - 参加者: `wg_p_<ルームID>`
- GET 以外のリクエストと WebSocket 接続では Origin を検証する。違反すると `403 ORIGIN_REJECTED`。
- すべての応答に `Cache-Control: no-store`・`X-Content-Type-Options: nosniff`・`X-Request-Id` を付ける。
- 入力は Zod で検証する。未知のフィールドは拒否する（`.strict()`）。

### エラー応答

```json
{ "error": { "code": "DISPLAY_NAME_TAKEN", "message": "display name already used in this room" } }
```

`message` は開発者向けの英語。画面にはクライアントが `code` から日本語の文言を出す（`apps/web/src/i18n/ja.ts`）。

| code                       | HTTP | 意味                                   |
| -------------------------- | ---- | -------------------------------------- |
| `BAD_REQUEST`              | 400  | 形式が不正                             |
| `VALIDATION_FAILED`        | 400  | 入力値が不正                           |
| `UNAUTHORIZED`             | 401  | 認証が必要（Cookie がない・無効）      |
| `FORBIDDEN`                | 403  | 権限がない                             |
| `ORIGIN_REJECTED`          | 403  | Origin が許可されていない              |
| `NOT_FOUND`                | 404  | 見つからない                           |
| `CONFLICT`                 | 409  | 状態が合わない                         |
| `ROOM_NOT_JOINABLE`        | 409  | ゲーム開始後などで参加できない         |
| `DISPLAY_NAME_TAKEN`       | 409  | 同じルームに同じ名前がいる             |
| `INVALID_PHASE_TRANSITION` | 409  | 許可されていないフェーズ遷移           |
| `STALE_PHASE_VERSION`      | 409  | 古い phaseVersion での操作             |
| `GAME_PAUSED`              | 409  | 一時停止中                             |
| `GAME_NOT_PAUSED`          | 409  | 一時停止していない                     |
| `RATE_LIMITED`             | 429  | 操作が多すぎる                         |
| `INTERNAL_ERROR`           | 500  | サーバー内部のエラー（詳細は返さない） |

---

## REST

### ヘルスチェック

| メソッド | パス          | 認証 | 応答                                         |
| -------- | ------------- | ---- | -------------------------------------------- |
| GET      | `/api/health` | なし | `{ ok: true, env: "dev", serverTime: 123… }` |

### GM（D-019）

| メソッド | パス               | 認証 | 説明                                                                                                                                                      |
| -------- | ------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST     | `/api/gm/identity` | なし | GM として利用開始。GM トークンを発行して Cookie に保存する。すでに有効な Cookie があれば同じ GM を返す（新規 201 / 既存 200）。応答 `{ gmId, createdAt }` |
| GET      | `/api/gm/me`       | GM   | `{ gmId, createdAt }`                                                                                                                                     |
| GET      | `/api/gm/rooms`    | GM   | 作成したルーム（新しい順に 50 件）。`{ rooms: [{ roomId, code, gmMode, status, createdAt }] }`                                                            |

### ルーム

| メソッド | パス                       | 認証        | 説明                                                                                                                                                                         |
| -------- | -------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST     | `/api/rooms`               | GM          | ルーム作成。本文 `{ gmMode?: "HUMAN_GM" \| "AUTO_GM" \| "HYBRID_GM" }`（既定 `HUMAN_GM`）。201 `{ roomId, code }`                                                            |
| GET      | `/api/rooms/lookup/:code`  | なし        | ルームコードから参加先を引く（進行中のルームだけ）。`{ roomId, code, joinable }`。コードは大文字・小文字を区別しない                                                         |
| POST     | `/api/rooms/:roomId/join`  | なし        | 参加。本文 `{ displayName }`（1〜20 文字）。参加トークンを Cookie に保存する。すでに参加済みなら同じ参加者を返す（新規 201 / 既存 200）。`{ roomId, playerId, displayName }` |
| GET      | `/api/rooms/:roomId/me`    | 参加者      | 自分の参加情報 `{ roomId, playerId, displayName }`                                                                                                                           |
| POST     | `/api/rooms/:roomId/leave` | 参加者      | 退出。Cookie を消し、その参加者の WebSocket を 4001 で閉じる。`{ ok: true }`                                                                                                 |
| GET      | `/api/rooms/:roomId`       | GM / 参加者 | 受信者ごとに投影したスナップショット（`RoomSnapshot`）。GM として見るときは `?as=gm`                                                                                         |
| GET      | `/api/rooms/:roomId/ws`    | GM / 参加者 | WebSocket（下記）。GM は `?as=gm`                                                                                                                                            |

`RoomSnapshot`:

```ts
{
  you: { kind: "GM"; gmId } | { kind: "PLAYER"; playerId; displayName };
  room: { roomId; code; phase; phaseVersion; gmMode; createdAt; deadlineAt; paused };
  players: { playerId; displayName; joinedAt; connected }[];
  lastSequence: number; // この受信者のイベント列の最新番号
  serverTime: number;
}
```

---

## WebSocket（`/api/rooms/:roomId/ws`）

### クライアント → サーバー

| メッセージ                               | 説明                                                         |
| ---------------------------------------- | ------------------------------------------------------------ |
| `ping`（文字列）                         | 死活確認。`pong` が返る（DO を起こさない自動応答）           |
| `{"type":"HELLO","lastSequence":<整数>}` | 接続直後に送る。スナップショットと取りこぼしたイベントが返る |

1 メッセージ 4096 文字まで。大きすぎる・JSON でない・形式が違うメッセージには `ERROR` を返す（切断はしない）。1 接続あたり 10 秒で 40 通を超えると 1008 で切断する。

### サーバー → クライアント

| type       | 内容                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| `SNAPSHOT` | `{ snapshot: RoomSnapshot, missedEvents: GameEventEnvelope[] }`。`lastSequence` より後のイベント（最大 500 件） |
| `EVENT`    | `{ event: GameEventEnvelope }`                                                                                  |
| `PRESENCE` | `{ eventType: "PLAYER_RECONNECTED" \| "PLAYER_DISCONNECTED", playerId }`。保存しない一時メッセージ              |
| `ERROR`    | `{ code, message }`                                                                                             |

`GameEventEnvelope`（v1.0.0 13.2）:

```ts
{
  eventId;
  roomId;
  eventType;
  sequence;
  phaseVersion;
  timestamp; /* ISO 8601 */
  payload;
}
```

- `sequence` は**受信者ごと**の連番（ルーム全体の通し番号ではない）。番号が飛んだらクライアントは `HELLO` を送り直して再同期する。

Phase 1 のイベント:

| eventType       | payload                                            |
| --------------- | -------------------------------------------------- |
| `PLAYER_JOINED` | `{ player: PlayerPublicView }`                     |
| `PLAYER_LEFT`   | `{ playerId }`                                     |
| `ROOM_UPDATED`  | `{ room: RoomPublicView }`（予約。Phase 2 で使用） |

### 切断コード

| コード | 意味                 | クライアントの動作                                                                     |
| ------ | -------------------- | -------------------------------------------------------------------------------------- |
| 1008   | レート制限           | 再接続する                                                                             |
| 1011   | サーバー内部の不整合 | 再接続する                                                                             |
| 4001   | ルームから退出した   | 再接続しない                                                                           |
| その他 | 通信断など           | 指数バックオフで再接続。3 回続けて失敗したら REST で権限を確認し、権限がなければやめる |
