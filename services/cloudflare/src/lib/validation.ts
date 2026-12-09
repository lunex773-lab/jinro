import type { Context } from "hono";
import type { z } from "zod";
import { AppError } from "./errors";

/** JSON 本文を Zod で検証する。本文が空なら {} として扱う。 */
export async function parseJsonBody<S extends z.ZodType>(
  c: Context,
  schema: S,
): Promise<z.output<S>> {
  let raw: unknown = {};
  const text = await c.req.text();
  if (text.length > 0) {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new AppError("BAD_REQUEST", "invalid JSON");
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "request validation failed");
  return parsed.data;
}
