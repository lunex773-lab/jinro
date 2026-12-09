import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AppError } from "./lib/errors";
import type { AppBindings } from "./lib/hono-env";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { originGuard } from "./middleware/origin-guard";
import { requestContext } from "./middleware/request-context";
import { gmRoutes } from "./routes/gm";
import { healthRoutes } from "./routes/health";
import { roomRoutes } from "./routes/rooms";

export { RoomDurableObject } from "./durable-objects/room/room-do";

/**
 * /api/* だけがこの Worker を通る（wrangler.toml の run_worker_first）。
 * それ以外は Workers Static Assets が Web アプリ（apps/web/dist）を配信する（D-020）。
 */
export const app = new Hono<AppBindings>()
  .use("*", requestContext)
  .use("*", originGuard)
  .use(
    "*",
    bodyLimit({
      maxSize: 16 * 1024,
      onError: () => {
        throw new AppError("BAD_REQUEST", "request body too large");
      },
    }),
  )
  .route("/api/health", healthRoutes)
  .route("/api/gm", gmRoutes)
  .route("/api/rooms", roomRoutes);

app.onError(errorHandler);
app.notFound(notFoundHandler);

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
