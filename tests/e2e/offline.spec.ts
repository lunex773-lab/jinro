import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * Phase 2 の受け入れシナリオ：オフライン「1 台回し」（D-023〜D-025）。
 * 一度読み込んだあと通信を切り、1 台の端末で最初から最後まで遊ぶ。
 * 持ち時間は Playwright の時計を進めて確かめる（実時間は待たない）。
 */

const NAMES = ["たろう", "はなこ", "じろう", "さくら", "けんた"];
const SESSION_KEY = "wg.offlineGame.v1";

/** 一度オンラインで開いて Service Worker に画面を保存させ、通信を切る。 */
async function goOffline(page: Page, context: BrowserContext): Promise<string[]> {
  const apiRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) apiRequests.push(request.url());
  });
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("インターネットに接続していません")).toBeVisible();
  return apiRequests;
}

async function setUpGame(page: Page, votingMethod: "PASS_DEVICE" | "POINT_AND_INPUT") {
  await page.getByRole("link", { name: "1 台を回して遊ぶ" }).click();
  for (let i = 0; i < NAMES.length; i++) {
    await page.getByLabel(`${i + 1} 人目の名前`).fill(NAMES[i] as string);
  }
  // 5 人のおすすめ配役（P-27）: 人狼 1・占い師 1・騎士 1・村人 2
  await expect(page.getByTestId("count-werewolf")).toHaveText("1");
  await expect(page.getByTestId("count-seer")).toHaveText("1");
  await expect(page.getByTestId("count-knight")).toHaveText("1");
  await expect(page.getByTestId("count-villager")).toHaveText("2");
  if (votingMethod === "POINT_AND_INPUT") {
    await page.getByRole("radio", { name: /一斉に指さして/ }).check();
  }
  await page.getByRole("button", { name: "ゲームを始める" }).click();
  await page.waitForURL(/\/offline\/play$/);
}

/** 手渡し画面に秘密情報（役職）が出ていないこと。 */
async function expectNoSecrets(page: Page) {
  await expect(page.getByTestId("handoff")).toBeVisible();
  await expect(page.getByTestId("role-name")).toHaveCount(0);
  await expect(page.getByText(/あなたは「/)).toHaveCount(0);
  await expect(page.getByTestId("private-result")).toHaveCount(0);
}

/** 役職を 1 人ずつ確認する（P-28: 表示時間が来るまで次へ進めない）。 */
async function revealRoles(page: Page): Promise<Record<string, string>> {
  const roles: Record<string, string> = {};
  for (const name of NAMES) {
    await expectNoSecrets(page);
    await expect(page.getByRole("button", { name: `${name} です（表示する）` })).toBeVisible();
    await page.getByRole("button", { name: `${name} です（表示する）` }).click();
    roles[name] = (await page.getByTestId("role-name").textContent()) ?? "";
    await page.clock.fastForward(5_000);
    await expect(page.getByRole("button", { name: "次へ" })).toHaveCount(0);
    await page.clock.fastForward(5_500);
    await expect(page.getByTestId("role-name")).toHaveCount(0);
    await page.getByRole("button", { name: "次へ" }).click();
  }
  return roles;
}

/** 夜の手番を全員分回す（D-025: 持ち時間が来るまで次の人へ進めない）。 */
async function playNight(page: Page, options: { reloadAt?: string } = {}) {
  await page.getByRole("button", { name: "はじめる" }).click();
  for (const name of NAMES) {
    await expectNoSecrets(page);
    await page.getByRole("button", { name: `${name} です（表示する）` }).click();
    await expect(page.getByTestId("night-turn")).toBeVisible();
    if (options.reloadAt === name) {
      // 手番の途中で閉じても、再開時は同じ人の手渡し画面から（秘密を出さない）。
      await page.reload();
      await expectNoSecrets(page);
      await page.getByRole("button", { name: `${name} です（表示する）` }).click();
    }
    await page.clock.fastForward(10_000);
    await expect(page.getByRole("button", { name: "次へ" })).toHaveCount(0);
    await expect(page.getByTestId("night-turn")).toBeVisible();
    await page.clock.fastForward(5_500);
    await expect(page.getByTestId("night-turn")).toHaveCount(0);
    await page.getByRole("button", { name: "次へ" }).click();
  }
  await page.getByRole("button", { name: "夜明け" }).click();
}

test.beforeEach(async ({ page }) => {
  await page.clock.install();
  page.on("dialog", (dialog) => void dialog.accept());
});

test("一度読み込んだあと通信を切って、5 人のゲームを最後まで遊べる（端末を回して投票）", async ({
  page,
  context,
}) => {
  const apiRequests = await goOffline(page, context);
  await setUpGame(page, "PASS_DEVICE");
  const roles = await revealRoles(page);
  expect(Object.values(roles).sort()).toEqual(["人狼", "占い師", "村人", "村人", "騎士"].sort());
  const wolf = NAMES.find((n) => roles[n] === "人狼") as string;

  // 1 日目の夜（初日は襲撃なし。D-009）。途中で再読み込みしても続きから。
  await playNight(page, { reloadAt: NAMES[2] });
  await expect(page.getByTestId("dawn")).toContainText("犠牲者はいませんでした");
  await page.getByRole("button", { name: "次へ" }).click();

  // 昼 → 議論を終える → 投票
  await expect(page.getByTestId("day")).toBeVisible();
  await page.getByRole("button", { name: "議論を終える" }).click();
  await page.getByRole("button", { name: "投票をはじめる" }).click();
  for (const name of NAMES) {
    await page.getByRole("button", { name: `${name} です（表示する）` }).click();
    const target = name === wolf ? (NAMES.find((n) => n !== wolf) as string) : wolf;
    // 自分には投票できない（P-05）
    await expect(
      page.getByTestId("vote-turn").getByRole("button", { name, exact: true }),
    ).toHaveCount(0);
    await page.getByTestId("vote-turn").getByRole("button", { name: target, exact: true }).click();
    await page.getByRole("button", { name: "投票する" }).click();
  }
  await expect(page.getByTestId("executed")).toHaveText(`${wolf} さんが処刑されました`);
  await expect(page.getByTestId("vote-result")).toContainText(`${NAMES[0]} → `);
  await page.getByRole("button", { name: "次へ" }).click();

  // 終了: 村人陣営の勝利。全員の役職を公開（P-13）。保存データは消す（P-34）。
  await expect(page.getByTestId("winner")).toHaveText("村人陣営の勝利");
  for (const name of NAMES) await expect(page.getByTestId("ended")).toContainText(name);
  await expect(page.getByTestId("ended")).toContainText("人狼");
  expect(await page.evaluate((key) => localStorage.getItem(key), SESSION_KEY)).toBeNull();

  // オフラインモードはサーバーを一切呼ばない。
  expect(apiRequests).toEqual([]);
});

test("一斉指さし方式で処刑者を入力して終わる（P-33）", async ({ page, context }) => {
  await goOffline(page, context);
  await setUpGame(page, "POINT_AND_INPUT");
  const roles = await revealRoles(page);
  const wolf = NAMES.find((n) => roles[n] === "人狼") as string;
  await playNight(page);
  await page.getByRole("button", { name: "次へ" }).click();
  await page.getByRole("button", { name: "議論を終える" }).click();
  await expect(page.getByTestId("vote-point")).toBeVisible();
  await page.getByTestId("vote-point").getByRole("button", { name: wolf, exact: true }).click();
  await page.getByRole("button", { name: "決定" }).click();
  await expect(page.getByTestId("executed")).toHaveText(`${wolf} さんが処刑されました`);
  // 誰が誰に投票したかは記録しない
  await expect(page.getByText("投票の内訳")).toHaveCount(0);
  await page.getByRole("button", { name: "次へ" }).click();
  await expect(page.getByTestId("winner")).toHaveText("村人陣営の勝利");
});

test("中断したゲームはトップ画面から再開できる", async ({ page, context }) => {
  await goOffline(page, context);
  await setUpGame(page, "PASS_DEVICE");
  await page.getByRole("button", { name: `${NAMES[0]} です（表示する）` }).click();
  await expect(page.getByTestId("role-name")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "続きから再開" }).click();
  // 役職表示の途中だったので、同じ人の手渡し画面から再開する。
  await expectNoSecrets(page);
  await expect(page.getByRole("button", { name: `${NAMES[0]} です（表示する）` })).toBeVisible();
});
