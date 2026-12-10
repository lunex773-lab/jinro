/**
 * フェーズ時間（秒）。
 * 初期値は v1.0.0 6.2、夜間のプリセットと範囲は UNAS 5.1 / 承認済み提案 P-06。
 */
export const DEFAULT_PHASE_DURATIONS = {
  dayDiscussionSeconds: 300,
  votingSeconds: 30,
  nightSeconds: 60,
} as const;

export const NIGHT_DURATION_PRESETS = [15, 30, 45, 60, 90, 120] as const;

/** 自動進行（AUTO_GM）の表示時間（秒。P-37）。 */
export const AUTO_ADVANCE_SECONDS = {
  /** 全員が役職を確認してから夜になるまで。 */
  afterRolesConfirmedSeconds: 3,
  /** 夜明けの発表・投票結果の発表。 */
  revealSeconds: 10,
} as const;

/** 各フェーズ時間の許容範囲（秒）。範囲外の値はサーバーが拒否する。 */
export const PHASE_DURATION_LIMITS = {
  dayDiscussionSeconds: { min: 30, max: 1800 },
  votingSeconds: { min: 10, max: 300 },
  nightSeconds: { min: 10, max: 600 },
} as const;
