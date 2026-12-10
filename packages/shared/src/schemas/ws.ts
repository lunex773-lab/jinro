import { z } from "zod";
import { roomSettingsSchema } from "./settings";

/** プレイヤー ID・能力 ID など、サーバーが発行した識別子（形だけを確かめる）。 */
const idSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.-]+$/);

/**
 * 詰め物（通信サイズ対策。P-42）。夜の操作を同じ長さにそろえるために端末が付ける空白。
 * 中身は使わない。
 */
const padSchema = z.string().max(1024).regex(/^ *$/).optional();

/** 操作に共通の項目（v1.0.0 6.4）。 */
const command = {
  /** 再送の判定に使う（同じ ID なら前回の結果を返す）。 */
  commandId: z.uuid(),
  /** 端末が見ているフェーズの版。今と違えば STALE_PHASE_VERSION で拒否する。 */
  phaseVersion: z.int().min(1),
};

const shapeSchema = z.enum(["CIRCLE", "TRIANGLE", "SQUARE", "STAR"]);

/** ダミー操作の回答（UNAS 3.2）。 */
export const dummyAnswerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SELECT_SHAPE"), shape: shapeSchema }).strict(),
  z
    .object({ type: z.literal("PATTERN"), sequence: z.array(z.int().min(0).max(15)).max(16) })
    .strict(),
  z.object({ type: z.literal("PICK_MATCHING"), value: z.int().min(-1000).max(1000) }).strict(),
  z.object({ type: z.literal("CONFIRM") }).strict(),
]);

/** GM の操作（P-36）。 */
export const gmCommandSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("UPDATE_SETTINGS"), settings: roomSettingsSchema }).strict(),
  z.object({ type: z.literal("REMOVE_PLAYER"), playerId: idSchema }).strict(),
  z.object({ type: z.literal("START") }).strict(),
  /** 確認を待たずに夜へ進む（P-40）。 */
  z.object({ type: z.literal("FORCE_ADVANCE") }).strict(),
  z.object({ type: z.literal("PAUSE") }).strict(),
  z.object({ type: z.literal("RESUME") }).strict(),
  /** 強制終了（P-43）。 */
  z.object({ type: z.literal("CANCEL") }).strict(),
  /** もう一度遊ぶ（D-033 / P-46）。 */
  z.object({ type: z.literal("REMATCH") }).strict(),
]);
export type GmCommand = z.infer<typeof gmCommandSchema>;

/** WebSocket でクライアントが送るメッセージ（設計書 13.2 のクライアントメッセージ。P-36）。 */
export const clientMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("HELLO"),
      /** 受信済みの最後のイベント番号。未受信なら 0。 */
      lastSequence: z.int().min(0).default(0),
    })
    .strict(),
  /** 役職を確認した。 */
  z.object({ type: z.literal("PLAYER_READY"), ...command }).strict(),
  /** 夜の操作（能力の対象、またはダミー操作の回答）。 */
  z
    .object({
      type: z.literal("PLAYER_ACTION"),
      ...command,
      action: z.discriminatedUnion("type", [
        z
          .object({
            type: z.literal("ABILITY"),
            abilityId: idSchema,
            targetIds: z.array(idSchema).min(1).max(8),
          })
          .strict(),
        z.object({ type: z.literal("DUMMY"), answer: dummyAnswerSchema }).strict(),
      ]),
      pad: padSchema,
    })
    .strict(),
  /** 夜の能力の取り消し（締切前のみ）。 */
  z
    .object({
      type: z.literal("PLAYER_CANCEL_ACTION"),
      ...command,
      abilityId: idSchema,
      pad: padSchema,
    })
    .strict(),
  /** 投票。null は棄権。 */
  z.object({ type: z.literal("PLAYER_VOTE"), ...command, targetId: idSchema.nullable() }).strict(),
  /** 昼の議論を終えることへの賛成・取り消し（P-45）。 */
  z.object({ type: z.literal("PLAYER_END_DAY"), ...command, agree: z.boolean() }).strict(),
  z.object({ type: z.literal("GM_COMMAND"), ...command, command: gmCommandSchema }).strict(),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type ClientCommandMessage = Exclude<ClientMessage, { type: "HELLO" }>;

/** 1 メッセージの最大長（文字数）。超えたものは処理しない。 */
export const MAX_CLIENT_MESSAGE_LENGTH = 4096;

/** 夜の操作を送るときにそろえる長さ（文字数。P-42）。 */
export const NIGHT_MESSAGE_PADDED_LENGTH = 512;
