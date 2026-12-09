import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

/**
 * E2E（D-017：Maestro の代わりに Playwright）。
 * ビルド済み Web を wrangler dev（ローカル workerd）が同一オリジンで配信する本番相当の構成で動かす。
 * 状態は毎回 .wrangler/e2e を消して作り直す。
 */
const PORT = 8788;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  // 各テストは独自のルームを作るので独立しているが、ローカル workerd 1 台に負荷を集中させないよう直列にする。
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: `${REPO_ROOT}test-results/e2e`,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never", outputFolder: `${REPO_ROOT}playwright-report` }]]
    : "list",
  use: {
    baseURL: BASE_URL,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "off",
  },
  projects: [{ name: "mobile-chromium", use: { ...devices["Pixel 7"] } }],
  webServer: {
    command: "pnpm build && pnpm --filter @werewolf-gm/cloudflare e2e:serve",
    cwd: REPO_ROOT,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: "ignore",
    stderr: "pipe",
    env: { WRANGLER_SEND_METRICS: "false", CI: process.env.CI ?? "" },
  },
});
