import type { Context } from "hono";
import { AppError } from "../lib/errors";
import type { AppBindings } from "../lib/hono-env";
import { findGmIdentityByTokenHash } from "../repositories/gm-identities";
import { readGmToken } from "./cookies";
import { hashToken } from "./crypto";

export interface GmPrincipal {
  gmId: string;
  createdAt: number;
}

/** GM トークン Cookie を検証する。なければ null。 */
export async function findGm(c: Context<AppBindings>): Promise<GmPrincipal | null> {
  const token = readGmToken(c);
  if (token === null) return null;
  const row = await findGmIdentityByTokenHash(c.env.DB, await hashToken(token));
  return row === null ? null : { gmId: row.id, createdAt: row.created_at };
}

export async function requireGm(c: Context<AppBindings>): Promise<GmPrincipal> {
  const gm = await findGm(c);
  if (gm === null) throw new AppError("UNAUTHORIZED", "GM identity required");
  return gm;
}
