import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // Worker / Durable Object / D1 を workerd（ローカルの Workers ランタイム）上で動かす。
        plugins: [
          cloudflareTest(async () => ({
            wrangler: { configPath: "./services/cloudflare/wrangler.toml" },
            miniflare: {
              bindings: {
                TEST_MIGRATIONS: await readD1Migrations("./services/cloudflare/migrations"),
              },
            },
          })),
        ],
        test: {
          name: "workers",
          include: ["tests/{integration,security,multiplayer}/**/*.test.ts"],
          setupFiles: ["./tests/support/workers-setup.ts"],
        },
      },
    ],
  },
});
