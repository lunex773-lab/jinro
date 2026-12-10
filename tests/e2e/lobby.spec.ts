import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * Phase 1 の受け入れシナリオ：GM がルームを作り、参加者がスマホから参加し、ロビーがリアルタイムに同期する。
 * 端末ごとに別のブラウザコンテキスト（＝別のスマホ、別の Cookie）を使う。
 */

async function newDevice(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page };
}

async function createRoomAsGm(page: Page): Promise<{ roomId: string; code: string }> {
  await page.goto("/");
  await page.getByRole("link", { name: "ゲームを作る（GM）" }).click();
  await expect(page.getByText("GM の情報はこのブラウザに保存されます")).toBeVisible();
  await page.getByRole("button", { name: "ルームを作成" }).click();
  await page.waitForURL(/\/gm\/rooms\/[0-9a-f-]{36}$/);
  const code = (await page.getByTestId("room-code").textContent())?.trim() ?? "";
  expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);
  const roomId = new URL(page.url()).pathname.split("/").pop() ?? "";
  return { roomId, code };
}

async function joinByUrl(page: Page, code: string, name: string): Promise<void> {
  await page.goto(`/join/${code}`);
  await page.getByLabel("あなたの名前").fill(name);
  await page.getByRole("button", { name: "参加する" }).click();
  await page.waitForURL(/\/play\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("self-name")).toHaveText(name);
}

function playerList(page: Page) {
  return page.getByRole("list", { name: "参加者" });
}

test("GM がルームを作り、QR の URL から参加した人がロビーにリアルタイムで並ぶ", async ({
  browser,
}) => {
  const gm = await newDevice(browser);
  const { code } = await createRoomAsGm(gm.page);

  // 参加用 QR コード（SVG）と、参加者がまだいない表示。
  await expect(gm.page.locator("svg title", { hasText: "参加用 URL" })).toHaveCount(1);
  await expect(gm.page.getByText("まだ参加者はいません。")).toBeVisible();
  await expect(gm.page.getByRole("button", { name: "ゲームを開始" })).toBeDisabled();
  await expect(gm.page.getByText("3 人以上集まると開始できます。")).toBeVisible();

  // 1 人目：QR コードの URL（/join/<コード>）から参加。
  const taro = await newDevice(browser);
  await joinByUrl(taro.page, code, "たろう");
  await expect(taro.page.getByText("GM がゲームを開始するまでお待ちください。")).toBeVisible();
  await expect(playerList(taro.page).getByText("あなた")).toBeVisible();
  await expect(playerList(gm.page).getByText("たろう")).toBeVisible();

  // 2 人目：ルームコードを手入力して参加（小文字でも受け付ける）。
  const hanako = await newDevice(browser);
  await hanako.page.goto("/");
  await hanako.page.getByRole("link", { name: "ゲームに参加する" }).click();
  await hanako.page.getByLabel("ルームコード（6 文字）").fill(code.toLowerCase());
  await hanako.page.getByRole("button", { name: "次へ" }).click();
  await hanako.page.getByLabel("あなたの名前").fill("はなこ");
  await hanako.page.getByRole("button", { name: "参加する" }).click();
  await hanako.page.waitForURL(/\/play\//);

  // 全員の画面に 2 人が並ぶ（WebSocket の PLAYER_JOINED）。
  for (const page of [gm.page, taro.page, hanako.page]) {
    await expect(playerList(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByText("参加者（2）")).toBeVisible();
    // 互いの接続状態も届く（PRESENCE）。
    await expect(playerList(page).getByRole("img", { name: "接続中" })).toHaveCount(2);
  }

  // 同じ名前では参加できない。
  const dup = await newDevice(browser);
  await dup.page.goto(`/join/${code}`);
  await dup.page.getByLabel("あなたの名前").fill(" たろう ");
  await dup.page.getByRole("button", { name: "参加する" }).click();
  await expect(dup.page.getByRole("alert")).toHaveText(
    "その名前はすでに使われています。別の名前にしてください。",
  );
  await expect(playerList(gm.page).getByRole("listitem")).toHaveCount(2);

  // 再読み込みしても参加状態は保たれる（Cookie）。もう一度 QR を読んでもそのままルームへ戻る。
  await taro.page.reload();
  await expect(taro.page.getByTestId("self-name")).toHaveText("たろう");
  await taro.page.goto(`/join/${code}`);
  await taro.page.waitForURL(/\/play\//);
  await expect(taro.page.getByTestId("self-name")).toHaveText("たろう");

  // はなこが退出すると、全員の一覧から消える。
  hanako.page.once("dialog", (dialog) => void dialog.accept());
  await hanako.page.getByRole("button", { name: "ルームから抜ける" }).click();
  await hanako.page.waitForURL((url) => url.pathname === "/");
  await expect(playerList(gm.page).getByRole("listitem")).toHaveCount(1);
  await expect(playerList(taro.page).getByRole("listitem")).toHaveCount(1);
  await expect(playerList(gm.page).getByText("はなこ")).toHaveCount(0);

  // たろうが画面を閉じると、GM には「未接続」と表示される（PRESENCE）。
  await expect(playerList(gm.page).getByRole("img", { name: "接続中" })).toHaveCount(1);
  await taro.page.close();
  await expect(playerList(gm.page).getByRole("img", { name: "未接続" })).toHaveCount(1);
  await expect(playerList(gm.page).getByText("未接続")).toBeVisible();

  // GM ホームに作成したルームが残る。
  await gm.page.goto("/gm");
  await expect(gm.page.getByText(code)).toBeVisible();

  for (const device of [gm, taro, hanako, dup]) await device.context.close();
});

test("参加していない端末はルームの中身を見られない", async ({ browser }) => {
  const gm = await newDevice(browser);
  const { roomId, code } = await createRoomAsGm(gm.page);
  const member = await newDevice(browser);
  await joinByUrl(member.page, code, "メンバー");

  const outsider = await newDevice(browser);
  await outsider.page.goto(`/play/${roomId}`);
  await expect(outsider.page.getByText("このルームには参加していません。")).toBeVisible();
  await expect(outsider.page.getByText("メンバー")).toHaveCount(0);

  // 参加者の端末から GM 画面を開いても GM としては接続できない。
  await member.page.goto(`/gm/rooms/${roomId}`);
  await expect(member.page.getByText("このルームに接続する権限がありません。")).toBeVisible({
    timeout: 30_000,
  });
  await expect(member.page.getByTestId("room-code")).toHaveCount(0);

  // 存在しないコード。
  await outsider.page.goto("/join/ZZZZZZ");
  await expect(outsider.page.getByRole("alert")).toHaveText(
    "見つかりませんでした。ルームコードを確認してください。",
  );

  for (const device of [gm, member, outsider]) await device.context.close();
});
