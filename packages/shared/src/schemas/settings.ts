import { z } from "zod";
import { DEFAULT_PHASE_DURATIONS, PHASE_DURATION_LIMITS } from "../constants/timers";

/** 役職 ID の形（どの役職があるかはサーバーがルールセットで確かめる）。 */
export const roleIdSchema = z.string().regex(/^[a-z][a-z0-9_.-]{0,31}$/);

/** 1 つの配役に指定できる役職の種類の上限（不正に大きな入力を防ぐだけの値）。 */
export const MAX_COMPOSITION_ENTRIES = 32;

const seconds = (limits: { min: number; max: number }) => z.int().min(limits.min).max(limits.max);

/**
 * ルームの設定（P-38）。GM がロビーで決め、参加者全員に公開する。
 * 配役が null のときは、参加人数に合わせたおすすめ配役（P-27）を使う。
 */
export const roomSettingsSchema = z
  .object({
    composition: z
      .record(roleIdSchema, z.int().min(0).max(1000))
      .refine((c) => Object.keys(c).length <= MAX_COMPOSITION_ENTRIES, {
        message: "too_many_roles",
      })
      .nullable(),
    timers: z
      .object({
        dayDiscussionSeconds: seconds(PHASE_DURATION_LIMITS.dayDiscussionSeconds),
        nightSeconds: seconds(PHASE_DURATION_LIMITS.nightSeconds),
        votingSeconds: seconds(PHASE_DURATION_LIMITS.votingSeconds),
      })
      .strict(),
    voting: z.object({ allowSelfVote: z.boolean(), runoff: z.boolean() }).strict(),
    knight: z.object({ allowSelfGuard: z.boolean(), allowConsecutiveGuard: z.boolean() }).strict(),
  })
  .strict();
export type RoomSettings = z.infer<typeof roomSettingsSchema>;

/** ルームの設定の初期値（P-38）。 */
export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  composition: null,
  timers: {
    dayDiscussionSeconds: DEFAULT_PHASE_DURATIONS.dayDiscussionSeconds,
    nightSeconds: DEFAULT_PHASE_DURATIONS.nightSeconds,
    votingSeconds: DEFAULT_PHASE_DURATIONS.votingSeconds,
  },
  voting: { allowSelfVote: false, runoff: true },
  knight: { allowSelfGuard: false, allowConsecutiveGuard: true },
};
