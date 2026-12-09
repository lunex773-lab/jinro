import { z } from "zod";
import { GM_MODES } from "../constants/gm-modes";
import { displayNameSchema } from "./common";

export const createRoomRequestSchema = z
  .object({
    gmMode: z.enum(GM_MODES).default("HUMAN_GM"),
  })
  .strict();
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;

export interface CreateRoomResponse {
  roomId: string;
  code: string;
}

export const joinRoomRequestSchema = z
  .object({
    displayName: displayNameSchema,
  })
  .strict();
export type JoinRoomRequest = z.infer<typeof joinRoomRequestSchema>;

export interface JoinRoomResponse {
  roomId: string;
  playerId: string;
  displayName: string;
}

export interface RoomLookupResponse {
  roomId: string;
  code: string;
  joinable: boolean;
}

export interface GmIdentityResponse {
  gmId: string;
  createdAt: number;
}

export interface GmRoomSummary {
  roomId: string;
  code: string;
  gmMode: string;
  status: string;
  createdAt: number;
}
