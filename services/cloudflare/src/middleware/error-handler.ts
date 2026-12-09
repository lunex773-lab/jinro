import type { ErrorHandler, NotFoundHandler } from "hono";
import type { ApiErrorBody } from "@werewolf-gm/shared";
import { AppError } from "../lib/errors";
import type { AppBindings } from "../lib/hono-env";

export const errorHandler: ErrorHandler<AppBindings> = (error, c) => {
  if (error instanceof AppError) {
    const body: ApiErrorBody = { error: { code: error.code, message: error.message } };
    return c.json(body, error.status);
  }
  console.error(
    JSON.stringify({
      msg: "unhandled error",
      requestId: c.get("requestId"),
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  const body: ApiErrorBody = { error: { code: "INTERNAL_ERROR", message: "internal error" } };
  return c.json(body, 500);
};

export const notFoundHandler: NotFoundHandler<AppBindings> = (c) => {
  const body: ApiErrorBody = { error: { code: "NOT_FOUND", message: "not found" } };
  return c.json(body, 404);
};
