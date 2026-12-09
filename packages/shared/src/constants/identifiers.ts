/**
 * ルームコード。紛らわしい文字（0/O, 1/I/L）を除いた英数字 6 桁。
 * 31 文字 × 6 桁 = 31^6 ≒ 8.9 億通り。
 */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/** プレイヤー名の長さ（文字数。前後の空白を除く）。 */
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 20;

/** 参加トークン・GM トークンのランダム部のバイト数（256bit）。 */
export const TOKEN_BYTES = 32;
