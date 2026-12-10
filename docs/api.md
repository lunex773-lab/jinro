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

| メソッド | パス                       | 認証        | 説明                                                                                                                                                                                                                                                                |
| -------- | -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST     | `/api/rooms`               | GM          | ルーム作成。本文 `{ gmMode?: "AUTO_GM" }`（既定 `AUTO_GM`。`HUMAN_GM` / `HYBRID_GM` は Phase 5 まで 400。D-033 / P-47）。201 `{ roomId, code }`                                                                                                                     |
| GET      | `/api/rooms/lookup/:code`  | なし        | ルームコードから参加先を引く（進行中のルームだけ）。`{ roomId, code, joinable }`。コードは大文字・小文字を区別しない                                                                                                                                                |
| POST     | `/api/rooms/:roomId/join`  | なし        | 参加。本文 `{ displayName }`（1〜20 文字）。参加トークンを Cookie に保存する。すでに参加済みなら同じ参加者を返す（新規 201 / 既存 200）。`{ roomId, playerId, displayName }`。GM の端末から参加すると「GM 本人の参加者」になる（AUTO_GM のみ。1 ルーム 1 人。P-39） |
| GET      | `/api/rooms/:roomId/me`    | 参加者      | 自分の参加情報 `{ roomId, playerId, displayName }`                                                                                                                                                                                                                  |
| POST     | `/api/rooms/:roomId/leave` | 参加者      | 退出。Cookie を消し、その参加者の WebSocket を 4001 で閉じる。`{ ok: true }`                                                                                                                                                                                        |
| GET      | `/api/rooms/:roomId`       | GM / 参加者 | 受信者ごとに投影したスナップショット（`RoomSnapshot`）。GM として見るときは `?as=gm`                                                                                                                                                                                |
| GET      | `/api/rooms/:roomId/ws`    | GM / 参加者 | WebSocket（下記）。GM は `?as=gm`                                                                                                                                                                                                                                   |

`RoomSnapshot`:

```ts
{
  you:
    | { kind: "GM"; gmId; playerId: string | null } // playerId: GM が参加者としても参加していればその ID
    | { kind: "PLAYER"; playerId; displayName; isGm: boolean }; // isGm: GM 本人の参加者（GM メニューを出す）
  room: { roomId; code; phase; phaseVersion; gmMode; createdAt; deadlineAt; paused; settings: RoomSettings };
  players: { playerId; displayName; joinedAt; connected }[];
  game: { kind: "PLAYER" | "SPECTATOR" | "GM"; view } | null; // 受信者ごとの画面情報（下記）。ロビーでは null
  lastSequence: number; // この受信者のイベント列の最新番号
  serverTime: number;
}
```

`RoomSettings`（P-38。全員に公開）:

```ts
{
  composition: (Record<roleId, number>) | null; // null は参加人数に合わせたおすすめ配役（P-27）
  timers: {
    dayDiscussionSeconds; /* 30〜1800 */
    nightSeconds; /* 10〜600 */
    votingSeconds; /* 10〜300 */
  }
  voting: {
    allowSelfVote: boolean;
    runoff: boolean;
  }
  knight: {
    allowSelfGuard: boolean;
    allowConsecutiveGuard: boolean;
  }
}
```

画面情報 `game`（P-35）は game-engine の投影で、受信者によって型が違う。ゲームの状態そのものは誰にも送らない。

| kind        | 受信者           | 中身                                                                                                       |
| ----------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `PLAYER`    | 生存者           | 公開情報 ＋ 自分の役職・仲間・自分の結果・夜の課題（能力またはダミー操作）・自分の投票・議論の終了への賛成 |
| `SPECTATOR` | 死亡者           | 公開情報 ＋ 自分の役職・仲間・自分の結果・観戦用のダミー操作（UNAS 第6章）                                 |
| `GM`        | GM（参加しない） | 公開情報だけ（役職は出さない。Phase 4。D-033）                                                             |

公開情報: フェーズ・版・締切・一時停止、生存者、配役の人数、夜明けの死亡者（死因なし。P-07）、投票結果（誰が誰に入れたか。P-05）、役職確認の人数（`rolesConfirmed`）、議論の終了の賛成人数と必要人数（`dayEnd`。P-45）、勝敗、終了後の全員の役職（P-13）。

設計書 13.1 の操作用 REST（`/start` `/actions` `/vote` など）は作らない。操作はすべて WebSocket で送る（P-36）。

---

## WebSocket（`/api/rooms/:roomId/ws`）

### クライアント → サーバー

| メッセージ                               | 説明                                                         |
| ---------------------------------------- | ------------------------------------------------------------ |
| `ping`（文字列）                         | 死活確認。`pong` が返る（DO を起こさない自動応答）           |
| `{"type":"HELLO","lastSequence":<整数>}` | 接続直後に送る。スナップショットと取りこぼしたイベントが返る |

操作（P-36）。すべてに `commandId`（UUID）と `phaseVersion`（端末が見ているフェーズの版）を付ける。

| type                   | 送る人      | 本文                                                                                                                                                           |
| ---------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLAYER_READY`         | 参加者      | 役職を確認した                                                                                                                                                 |
| `PLAYER_ACTION`        | 参加者      | `action: { type: "ABILITY", abilityId, targetIds } \| { type: "DUMMY", answer }`、`pad?`（空白のみ。P-42）                                                     |
| `PLAYER_CANCEL_ACTION` | 参加者      | `abilityId`、`pad?`                                                                                                                                            |
| `PLAYER_VOTE`          | 参加者      | `targetId`（null は棄権）。締切まで変更できる                                                                                                                  |
| `PLAYER_END_DAY`       | 参加者      | `agree: boolean`（議論を終えることへの賛成・取り消し。P-45）                                                                                                   |
| `GM_COMMAND`           | GM・GM 本人 | `command`: `UPDATE_SETTINGS { settings }` / `REMOVE_PLAYER { playerId }` / `START` / `FORCE_ADVANCE` / `PAUSE` / `RESUME` / `CANCEL` / `REMATCH`（P-38〜P-46） |

- 同じ `commandId` の操作は 1 回だけ処理し、2 回目以降は前回の返事をそのまま返す（1 時間保存）。別の受信者が同じ ID を使うと `BAD_REQUEST`。
- `phaseVersion` が今と違えば `STALE_PHASE_VERSION`。締切を過ぎた操作は、先に締切の処理（自動進行）をしてから判定するので、版がずれて拒否される。
- 夜の操作（`PLAYER_ACTION` / `PLAYER_CANCEL_ACTION`）は、端末が詰め物で 512 文字にそろえて送る（P-42）。
- ロビーの `UPDATE_SETTINGS` は、知らない役職だけを拒否する（作りかけの配役も保存できる）。配役が組めるか・人数と合うかは `START` で確かめる。

1 メッセージ 4096 文字まで。大きすぎる・JSON でない・形式が違うメッセージには `ERROR` を返す（切断はしない）。1 接続あたり 10 秒で 40 通を超えると 1008 で切断する。

### サーバー → クライアント

| type       | 内容                                                                                                            |
| ---------- | --------------------------------------------------------------------------------------------------------------- |
| `SNAPSHOT` | `{ snapshot: RoomSnapshot, missedEvents: GameEventEnvelope[] }`。`lastSequence` より後のイベント（最大 500 件） |
| `EVENT`    | `{ event: GameEventEnvelope }`                                                                                  |
| `PRESENCE` | `{ eventType: "PLAYER_RECONNECTED" \| "PLAYER_DISCONNECTED", playerId }`。保存しない一時メッセージ              |
| `ACK`      | `{ commandId }`。操作を受け付けた                                                                               |
| `ERROR`    | `{ code, message, commandId? }`。`commandId` があればその操作を拒否した                                         |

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

イベント:

| eventType       | payload                                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PLAYER_JOINED` | `{ player: PlayerPublicView }`                                                                                                                                            |
| `PLAYER_LEFT`   | `{ playerId }`（退出・GM による削除）                                                                                                                                     |
| `ROOM_UPDATED`  | `{ room: RoomPublicView }`（設定・ルームコード・開始・終了・もう一度遊ぶ）                                                                                                |
| `GAME_UPDATED`  | `{ game: 画面情報 \| null, pad? }`。画面情報が変わった受信者にだけ届く（P-35）。夜と夜明けは全員分を同じバイト数（1KB 単位）にそろえる（P-42）。もう一度遊ぶときは `null` |

- `GAME_UPDATED` はストリームごとに最新の 1 件だけを保存する（再接続時はスナップショットの `game` で復元する）。
- ゲーム中のフェーズは `GAME_UPDATED` の画面情報が正。`ROOM_UPDATED` はルームの状態（参加受付中・ゲーム中・終了など）が変わったときだけ届く。

### 切断コード

| コード | 意味                              | クライアントの動作                                                                     |
| ------ | --------------------------------- | -------------------------------------------------------------------------------------- |
| 1008   | レート制限                        | 再接続する                                                                             |
| 1011   | サーバー内部の不整合              | 再接続する                                                                             |
| 4001   | ルームから退出した・GM に外された | 再接続しない                                                                           |
| その他 | 通信断など                        | 指数バックオフで再接続。3 回続けて失敗したら REST で権限を確認し、権限がなければやめる |
