import type { ErrorCode, GmMode } from "@werewolf-gm/shared";

/**
 * 画面の文言（D-005：日本語のみ。将来の多言語化に備えて 1 か所に集約する）。
 */
export const ja = {
  appName: "WEREWOLF GM",
  tagline: "対面人狼の進行を、みんなのスマホで。",
  common: {
    back: "戻る",
    loading: "読み込み中…",
    retry: "もう一度試す",
    home: "トップへ",
  },
  home: {
    asGm: "ゲームを作る（GM）",
    asPlayer: "ゲームに参加する",
    history: "参加したルーム",
    noHistory: "まだ参加したルームはありません。",
  },
  gm: {
    title: "GM ホーム",
    storageNotice:
      "GM の情報はこのブラウザに保存されます。ブラウザのデータを消すと、作成したルームや履歴にアクセスできなくなります。",
    newGame: "新しいゲーム",
    modeLabel: "進行方式",
    create: "ルームを作成",
    creating: "作成中…",
    myRooms: "作成したルーム",
    noRooms: "まだルームはありません。",
  },
  gmModes: {
    HUMAN_GM: { label: "人間 GM", description: "GM が手動で進行します。" },
    AUTO_GM: {
      label: "自動 GM",
      description: "時間で自動進行します。作成者もプレイヤーとして参加できます。",
    },
    HYBRID_GM: {
      label: "ハイブリッド",
      description: "自動で進行し、GM が必要に応じて介入します。",
    },
  } satisfies Record<GmMode, { label: string; description: string }>,
  roomStatus: {
    OPEN: "参加受付中",
    IN_GAME: "ゲーム中",
    FINISHED: "終了",
    CANCELLED: "中止",
    EXPIRED: "期限切れ",
  } as Record<string, string>,
  room: {
    code: "ルームコード",
    joinUrl: "参加用 URL",
    qrHint: "スマホのカメラで読み取ると参加画面が開きます。",
    players: "参加者",
    noPlayers: "まだ参加者はいません。",
    connected: "接続中",
    disconnected: "未接続",
    you: "あなた",
    startGame: "ゲームを開始（準備中）",
    lobby: "ロビー",
    waiting: "GM がゲームを開始するまでお待ちください。",
    leave: "ルームから抜ける",
    leaveConfirm: "このルームから抜けますか？",
    notJoined: "このルームには参加していません。",
    copy: "コピー",
    copied: "コピーしました",
  },
  join: {
    title: "ゲームに参加",
    codeLabel: "ルームコード（6 文字）",
    next: "次へ",
    nameLabel: "あなたの名前",
    namePlaceholder: "例：たろう",
    submit: "参加する",
    notJoinable: "このルームはすでにゲームが始まっているため参加できません。",
  },
  connection: {
    connecting: "接続しています…",
    reconnecting: "再接続しています…",
    closed: "接続が終了しました。",
    unauthorized: "このルームに接続する権限がありません。",
  },
  privacy: {
    hidden: "画面を隠しています",
    reveal: "タップして表示",
  },
  errors: {
    BAD_REQUEST: "リクエストが正しくありません。",
    VALIDATION_FAILED: "入力内容を確認してください。",
    UNAUTHORIZED: "認証が必要です。",
    FORBIDDEN: "この操作は許可されていません。",
    NOT_FOUND: "見つかりませんでした。ルームコードを確認してください。",
    CONFLICT: "現在の状態ではこの操作はできません。",
    ORIGIN_REJECTED: "不正なアクセス元です。",
    ROOM_NOT_JOINABLE: "このルームには現在参加できません。",
    DISPLAY_NAME_TAKEN: "その名前はすでに使われています。別の名前にしてください。",
    INVALID_PHASE_TRANSITION: "現在のフェーズではこの操作はできません。",
    STALE_PHASE_VERSION: "状態が更新されました。もう一度お試しください。",
    GAME_PAUSED: "ゲームは一時停止中です。",
    GAME_NOT_PAUSED: "ゲームは一時停止していません。",
    RATE_LIMITED: "操作が多すぎます。少し待ってからお試しください。",
    INTERNAL_ERROR: "サーバーでエラーが発生しました。",
    NETWORK_ERROR: "通信できませんでした。電波状況を確認してください。",
  } satisfies Record<ErrorCode | "NETWORK_ERROR", string>,
  notFound: "ページが見つかりません。",
} as const;

export function errorMessage(code: ErrorCode | "NETWORK_ERROR"): string {
  return ja.errors[code];
}
