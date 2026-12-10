import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * Phase 3 の最初の工程：端末同士の接続テスト画面（ホスト方式の実機確認用。ホスト方式は保留中で、画面は URL を直接開いて使う。D-032）。
 * 端末ごとに別のブラウザコンテキストを使い、相手の画面の QR コードを「偽のカメラ」に写して読み合う。
 * WebRTC のデータチャネルでつながること、サーバー（/api）には何も送らないことを確かめる。
 */

type CameraWindow = Window & { __showToCamera?: (dataUrl: string | null) => void };

/** getUserMedia を、テストが画像を描くキャンバスの映像に差し替える（ページの読み込み前に入れる）。 */
function installFakeCamera(): void {
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const context = canvas.getContext("2d");
  let image: HTMLImageElement | null = null;
  // 映像のフレームが途切れないよう、同じ絵を描き続ける。
  setInterval(() => {
    if (context === null) return;
    context.fillStyle = "#808080";
    context.fillRect(0, 0, 1280, 720);
    if (image !== null) context.drawImage(image, 340, 60, 600, 600);
  }, 100);
  (window as CameraWindow).__showToCamera = (dataUrl) => {
    if (dataUrl === null) {
      image = null;
      return;
    }
    const next = new Image();
    next.onload = () => {
      image = next;
    };
    next.src = dataUrl;
  };
  navigator.mediaDevices.getUserMedia = () => Promise.resolve(canvas.captureStream(15));
}

interface Device {
  context: BrowserContext;
  page: Page;
  apiRequests: string[];
}

async function newDevice(browser: Browser): Promise<Device> {
  const context = await browser.newContext();
  await context.addInitScript(installFakeCamera);
  const page = await context.newPage();
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  return { context, page, apiRequests };
}

async function openConnectionTest(page: Page): Promise<void> {
  // トップ画面からの入口はない（ホスト方式は保留。D-032）。URL を直接開く。
  await page.goto("/offline/connection-test");
  await expect(page.getByRole("heading", { name: "接続テスト" })).toBeVisible();
}

/** from（画面またはその一部）に出ている QR コードを写真に撮る（カメラの画面を開く前に撮ること）。 */
async function qrImage(from: Page | Locator): Promise<string> {
  const png = await from.getByTestId("signal-qr").screenshot();
  return `data:image/png;base64,${png.toString("base64")}`;
}

async function showToCamera(to: Page, dataUrl: string): Promise<void> {
  await to.evaluate((url) => (window as CameraWindow).__showToCamera?.(url), dataUrl);
}

/** from に出ている QR コードを、to のカメラに写す。 */
async function showQrToCamera(from: Page | Locator, to: Page): Promise<void> {
  await showToCamera(to, await qrImage(from));
}

async function clearCamera(page: Page): Promise<void> {
  await page.evaluate(() => (window as CameraWindow).__showToCamera?.(null));
}

/** ゲストが 1 台つながるまで（QR コードを読み合う）。 */
async function connectGuest(host: Page, guest: Page, slot: number): Promise<void> {
  await host.getByRole("button", { name: "ゲストを追加" }).click();
  const hostCard = host.locator(`[data-testid="peer-card"][data-slot="${slot}"]`);
  await expect(hostCard.getByTestId("signal-qr")).toBeVisible({ timeout: 15_000 });

  await guest.getByRole("button", { name: "ゲストになる" }).click();
  await guest.getByRole("button", { name: "ホストの QR コードを読む" }).click();
  await expect(guest.getByRole("dialog")).toBeVisible();
  await showQrToCamera(hostCard, guest);
  // 読み取れるとカメラが閉じ、ゲストの QR コードが出る。
  await expect(guest.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
  await expect(guest.getByTestId("signal-qr")).toBeVisible({ timeout: 15_000 });

  await hostCard.getByRole("button", { name: "ゲストの QR コードを読む" }).click();
  await showQrToCamera(guest, host);
  await expect(host.getByRole("dialog")).toBeHidden({ timeout: 15_000 });
  await clearCamera(host);
  await expect(hostCard).toHaveAttribute("data-phase", "OPEN", { timeout: 15_000 });
  await expect(guest.getByTestId("peer-card")).toHaveAttribute("data-phase", "OPEN");
}

/** 共有用の結果に IP アドレスが含まれないこと（UA の行はブラウザの版数が IP の形に見えるので除く）。 */
function expectNoIpAddress(report: string): void {
  const withoutUa = report
    .split("\n")
    .filter((line) => !line.startsWith("UA: "))
    .join("\n");
  expect(withoutUa).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
  expect(withoutUa).not.toMatch(/\.local\b/);
}

test("2 台が QR コードを読み合ってつながり、文字を送り合える（サーバーには何も送らない）", async ({
  browser,
}) => {
  const host = await newDevice(browser);
  const guest = await newDevice(browser);
  await openConnectionTest(host.page);
  await openConnectionTest(guest.page);
  await host.page.getByRole("button", { name: "ホストになる（1 台だけ）" }).click();

  // ゲスト用の QR コードを、ゲストではなくホスト自身のカメラに写すと断られる。
  await host.page.getByRole("button", { name: "ゲストを追加" }).click();
  const hostCard = host.page.locator('[data-testid="peer-card"][data-slot="1"]');
  await expect(hostCard.getByTestId("signal-qr")).toBeVisible({ timeout: 15_000 });
  const ownCode = await qrImage(hostCard);
  await hostCard.getByRole("button", { name: "ゲストの QR コードを読む" }).click();
  await showToCamera(host.page, ownCode);
  await expect(host.page.getByRole("dialog")).toContainText(
    "ゲストの画面に出ている QR を読んでください。",
    { timeout: 15_000 },
  );
  await host.page.getByRole("dialog").getByRole("button", { name: "閉じる" }).click();
  await clearCamera(host.page);

  // ゲストが読み、ホストが読み返す。
  await guest.page.getByRole("button", { name: "ゲストになる" }).click();
  await guest.page.getByRole("button", { name: "ホストの QR コードを読む" }).click();
  await showQrToCamera(hostCard, guest.page);
  await expect(guest.page.getByTestId("signal-qr")).toBeVisible({ timeout: 15_000 });
  await hostCard.getByRole("button", { name: "ゲストの QR コードを読む" }).click();
  await showQrToCamera(guest.page, host.page);
  await expect(hostCard).toHaveAttribute("data-phase", "OPEN", { timeout: 15_000 });
  await expect(guest.page.getByTestId("peer-card")).toHaveAttribute("data-phase", "OPEN");

  // 相手の端末名・経路・往復時間が出る。
  await expect(hostCard).toContainText("Android");
  await expect(hostCard).toContainText("host/udp", { timeout: 10_000 });
  await expect(hostCard).toContainText(/直近 \d+ms/, { timeout: 10_000 });

  // 文字を送り合う。
  await host.page.getByRole("button", { name: "全員にテスト送信" }).click();
  await expect(guest.page.getByTestId("last-message")).toContainText("テスト 1");
  await guest.page.getByRole("button", { name: "ホストにテスト送信" }).click();
  await expect(hostCard.getByTestId("last-message")).toContainText("テスト 1");

  // 結果のテキスト。
  await host.page.getByRole("button", { name: "結果をコピー" }).click();
  const report = await host.page.getByTestId("report-text").inputValue();
  expect(report).toContain("役割: ホスト");
  expect(report).toContain("[ゲスト 1] 接続済み（1 回目）");
  expect(report).toMatch(/往復時間: 直近 \d+ms/);
  expectNoIpAddress(report);

  // ゲストが「最初からやり直す」と、ホスト側で切断として見える。
  guest.page.once("dialog", (dialog) => void dialog.accept());
  await guest.page.getByRole("button", { name: "最初からやり直す" }).click();
  await expect(guest.page.getByRole("button", { name: "ゲストになる" })).toBeVisible();
  await expect(hostCard).toHaveAttribute("data-phase", /CLOSED|FAILED/, { timeout: 30_000 });
  await expect(
    hostCard.getByRole("button", { name: "つなぎ直す（新しい QR コード）" }),
  ).toBeVisible();

  expect(host.apiRequests).toEqual([]);
  expect(guest.apiRequests).toEqual([]);
  for (const device of [host, guest]) await device.context.close();
});

test("通信を切った状態でも画面を開け、2 人のゲストとつながる（1 人は文字で受け渡し）", async ({
  browser,
}) => {
  const host = await newDevice(browser);
  // 一度オンラインで開いて Service Worker に画面を保存させてから、通信を切る。
  await host.page.goto("/");
  await host.page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await host.page.reload();
  await expect
    .poll(() => host.page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await host.context.setOffline(true);
  await openConnectionTest(host.page);
  await host.page.getByRole("button", { name: "ホストになる（1 台だけ）" }).click();
  // Playwright の「通信を切る」は WebRTC も止める（実機の「インターネットのない Wi-Fi」とは違う）ので、
  // 画面が通信なしで開けることを確かめたら通信を戻す。インターネットのない Wi-Fi での接続は実機で確かめる。
  await host.context.setOffline(false);

  // 1 人目: カメラで読み合う。
  const first = await newDevice(browser);
  await openConnectionTest(first.page);
  await connectGuest(host.page, first.page, 1);

  // 2 人目: 文字で受け渡す（カメラが使えないとき）。
  const second = await newDevice(browser);
  await openConnectionTest(second.page);
  await host.page.getByRole("button", { name: "ゲストを追加" }).click();
  const hostCard = host.page.locator('[data-testid="peer-card"][data-slot="2"]');
  await hostCard.getByText("文字で渡す（カメラが使えないとき）").click();
  const offer = await hostCard.getByTestId("signal-text").inputValue();
  expect(offer).toMatch(/^WG1O[0-9A-Z]{4}2\.Z[0-9A-Z $%*+\-./:]+$/);

  await second.page.getByRole("button", { name: "ゲストになる" }).click();
  await second.page.getByText("文字で受け取る").click();
  await second.page.getByTestId("signal-input").fill(offer);
  await second.page.getByRole("button", { name: "読み込む" }).click();
  await second.page.getByText("文字で渡す（カメラが使えないとき）").click();
  const answer = await second.page.getByTestId("signal-text").inputValue();
  expect(answer).toMatch(/^WG1A[0-9A-Z]{4}2\.Z/);

  await hostCard.getByText("文字で受け取る").click();
  await hostCard.getByTestId("signal-input").fill(answer);
  await hostCard.getByRole("button", { name: "読み込む" }).click();
  await expect(hostCard).toHaveAttribute("data-phase", "OPEN", { timeout: 15_000 });

  // 全員に送ると、2 人とも受け取る。
  await host.page.getByRole("button", { name: "全員にテスト送信" }).click();
  await expect(first.page.getByTestId("last-message")).toContainText("テスト 1");
  await expect(second.page.getByTestId("last-message")).toContainText("テスト 1");

  expect(host.apiRequests).toEqual([]);
  for (const device of [host, first, second]) await device.context.close();
});
