import { z } from "zod";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  ROOM_CODE_PATTERN,
} from "../constants/identifiers";

// 制御文字（改行・タブ等を含む）を拒否する。
// eslint-disable-next-line no-control-regex -- 制御文字を検出するための意図的な指定
const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]");

/** プレイヤー名。文字数はコードポイント単位で数える。 */
export const displayNameSchema = z
  .string()
  .trim()
  .refine((s) => [...s].length >= DISPLAY_NAME_MIN_LENGTH, { message: "too_short" })
  .refine((s) => [...s].length <= DISPLAY_NAME_MAX_LENGTH, { message: "too_long" })
  .refine((s) => !CONTROL_CHARS.test(s), { message: "invalid_characters" });

/** ルームコード。小文字入力は大文字に正規化する。 */
export const roomCodeSchema = z.string().trim().toUpperCase().regex(ROOM_CODE_PATTERN);

export const uuidSchema = z.uuid();
