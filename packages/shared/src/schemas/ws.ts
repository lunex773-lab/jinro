import { z } from "zod";

/** WebSocket でクライアントが送るメッセージ（Phase 1 時点）。 */
export const clientMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("HELLO"),
      /** 受信済みの最後のイベント番号。未受信なら 0。 */
      lastSequence: z.int().min(0).default(0),
    })
    .strict(),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

/** 1 メッセージの最大長（文字数）。超えたものは処理しない。 */
export const MAX_CLIENT_MESSAGE_LENGTH = 4096;
