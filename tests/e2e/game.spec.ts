import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * Phase 4 の受け入れシナリオ：自動 GM のオンライン対戦。
 * GM と参加者 4 人が別々の端末（ブラウザコンテキスト）で、役職確認 → 夜 → 夜明け → 昼 → 投票 →
 * 終了 → もう一度遊ぶ、まで進める。判定と進行はすべてサーバーが行う。
 */

test.setTimeout(240_000);

interface Device {
  name: string;
  context: BrowserContext;
  page: Page;
}

async function newDevice(browser: Browser, name: string): Promise<Device> {
  const context = await browser.newContext();
  const page = await context.newPage();
  // 確認ダイアログ（開始・進行・中止など）はすべて「OK」。
  page.on("dialog", (dialog) => void dialog.accept());
  return { name, context, page };
}

async function createRoom(gm: Device): Promise<string> {
  await gm.page.goto("/gm");
  await expect(gm.page.getByRole("radio", { name: /人間 GM/ })).toBeDisabled();
  await expect(gm.page.getByRole("radio", { name: /自動 GM/ })).toBeChecked();
  await gm.page.getByRole("button", { name: "ルームを作成" }).click();
  await gm.page.waitForURL(/\/gm\/rooms\/[0-9a-f-]{36}$/);
  return (await gm.page.getByTestId("room-code").textContent())?.trim() ?? "";
}

async function join(device: Device, code: string): Promise<void> {
  await device.page.goto(`/join/${code}`);
  await device.page.getByLabel("あなたの名前").fill(device.name);
  await device.page.getByRole("button", { name: "参加する" }).click();
  await device.page.waitForURL(/\/play\/[0-9a-f-]{36}$/);
  await expect(device.page.getByTestId("self-name")).toHaveText(device.name);
}

function phaseOf(page: Page) {
  return page.getByTestId("phase-title");
}

async function expectPhase(devices: Device[], phase: string, timeout = 60_000): Promise<void> {
  for (const d of devices) {
    await expect(phaseOf(d.page)).toHaveAttribute("data-phase", phase, { timeout });
  }
}

/** 役職を表示して確認する。役職 ID を返す。 */
async function confirmRole(device: Device): Promise<string> {
  const { page } = device;
  await page.getByRole("button", { name: "役職を表示する" }).click();
  const role = (await page.getByTestId("role-name").getAttribute("data-role")) ?? "";
  await page.getByRole("button", { name: "確認しました" }).click();
  await expect(page.getByTestId("role-confirmed")).toBeVisible();
  return role;
}

test("自動 GM で 4 人が最後まで遊び、同じメンバーでもう一度遊べる", async ({ browser }) => {
  const gm = await newDevice(browser, "GM");
  const code = await createRoom(gm);
  const players = await Promise.all(
    ["あきら", "ゆうこ", "けんた", "みさき"].map((n) => newDevice(browser, n)),
  );
  for (const p of players) await join(p, code);
  await expect(gm.page.getByTestId("lobby-player")).toHaveCount(4);

  // 設定（P-38）：夜と投票を短くする。配役はおすすめ（人狼 1・占い師 1・村人 2）。
  await gm.page.getByLabel("夜の時間").selectOption("20");
  await gm.page.getByLabel("投票の時間").selectOption("15");
  // 配役を変えると全員の画面に反映され、おすすめに戻せる。
  await gm.page.getByRole("button", { name: "村人を増やす" }).click();
  await expect(gm.page.getByTestId("count-villager")).toHaveText("3");
  await expect(gm.page.getByText("配役の合計を参加人数に合わせてください。")).toBeVisible();
  await expect(gm.page.getByRole("button", { name: "ゲームを開始" })).toBeDisabled();
  await expect(players[0]!.page.getByTestId("composition-summary")).toContainText("村人 3");
  await gm.page.getByRole("button", { name: "おすすめに戻す" }).click();
  await expect(players[0]!.page.getByTestId("composition-summary")).toContainText("村人 2");
  await expect(players[0]!.page.getByText(/夜の時間: 20 秒/)).toBeVisible();

  await gm.page.getByRole("button", { name: "ゲームを開始" }).click();
  await expectPhase([gm, ...players], "ROLE_ASSIGNMENT");

  // 役職確認。GM の画面には役職を出さない（D-033）。
  const roles = new Map<Device, string>();
  for (const p of players) roles.set(p, await confirmRole(p));
  expect([...roles.values()].sort()).toEqual(["seer", "villager", "villager", "werewolf"]);
  await expect(gm.page.getByTestId("role-name")).toHaveCount(0);
  const wolf = players.find((p) => roles.get(p) === "werewolf")!;
  const seer = players.find((p) => roles.get(p) === "seer")!;

  // 全員の確認から 3 秒で夜（P-37）。初日の夜は襲撃なし（D-009）。
  await expectPhase([gm, ...players], "NIGHT", 15_000);
  for (const p of players) {
    await expect(p.page.getByTestId("night")).toBeVisible();
    // 他人の役職は出ない。
    await expect(p.page.getByTestId("role-name")).toHaveCount(0);
  }
  await expect(gm.page.getByText("夜の行動中です。")).toBeVisible();

  // 途中で再読み込みしても、続きから遊べる（スナップショットから復元）。
  await players[1]!.page.reload();
  await expect(phaseOf(players[1]!.page)).toHaveAttribute("data-phase", "NIGHT");
  await expect(players[1]!.page.getByTestId("night")).toBeVisible();

  // 夜の時間が来ると夜明け。占い師にだけ初日のお告げが届く。
  await expectPhase([gm, ...players], "NIGHT_RESOLUTION", 40_000);
  await expect(gm.page.getByTestId("dawn")).toHaveText("昨夜の犠牲者はいませんでした。");
  await expect(seer.page.getByTestId("private-result")).toContainText("初日のお告げ");
  for (const p of players.filter((q) => q !== seer)) {
    await expect(p.page.getByTestId("private-result")).toHaveCount(0);
  }

  // GM は発表を待たずに昼へ進められる（P-40）。
  await gm.page.getByRole("button", { name: "昼へ進む" }).click();
  await expectPhase([gm, ...players], "DAY");

  // 一時停止すると全員の画面に表示され、再開で戻る（P-43）。
  await gm.page.getByRole("button", { name: "一時停止" }).click();
  for (const d of [gm, ...players]) await expect(d.page.getByTestId("paused")).toBeVisible();
  await gm.page.getByRole("button", { name: "再開" }).click();
  for (const d of [gm, ...players]) await expect(d.page.getByTestId("phase-timer")).toBeVisible();

  // 生存者の過半数（3 / 4）が賛成すると投票へ（P-45）。賛成は取り消せる。
  await players[0]!.page.getByRole("button", { name: "議論を終えることに賛成" }).click();
  await expect(gm.page.getByTestId("day-end-progress")).toHaveText("賛成 1 / 3 人で投票に進みます");
  await players[0]!.page.getByRole("button", { name: "賛成を取り消す" }).click();
  await expect(gm.page.getByTestId("day-end-progress")).toHaveText("賛成 0 / 3 人で投票に進みます");
  for (const p of players.slice(0, 3)) {
    await p.page.getByRole("button", { name: "議論を終えることに賛成" }).click();
  }
  await expectPhase([gm, ...players], "VOTING");

  // 人狼以外は人狼に、人狼は誰かに投票する。締切まで変更できる。
  for (const p of players) {
    const target = p === wolf ? players.find((q) => q !== wolf)! : wolf;
    await p.page.getByRole("button", { name: target.name, exact: true }).click();
    await p.page.getByRole("button", { name: "投票する" }).click();
    await expect(p.page.getByTestId("own-vote")).toHaveText(`現在の投票先: ${target.name}`);
  }

  // 締切で集計（P-41: 早期締切なし）。人狼が処刑され、村人陣営の勝ち。
  await expectPhase([gm, ...players], "VOTE_RESOLUTION", 30_000);
  await expect(gm.page.getByTestId("executed")).toHaveText(`${wolf.name} さんが処刑されました`);
  await gm.page.getByRole("button", { name: "次へ進む" }).click();
  await expectPhase([gm, ...players], "FINISHED");
  for (const d of [gm, ...players]) {
    await expect(d.page.getByTestId("winner")).toHaveText("村人陣営の勝利");
  }
  // 終了後は全員の役職を公開する（P-13）。
  await expect(gm.page.getByTestId("ended")).toContainText("人狼");
  await expect(players[0]!.page.getByText("GM が「もう一度遊ぶ」を押すと")).toBeVisible();

  // もう一度遊ぶ（D-033 / P-46）：同じメンバー・設定でロビーへ。
  await gm.page.getByRole("button", { name: "同じメンバーでもう一度遊ぶ" }).click();
  await expect(gm.page.getByTestId("lobby-player")).toHaveCount(4);
  await expect(gm.page.getByLabel("夜の時間")).toHaveValue("20");
  for (const p of players) {
    await expect(p.page.getByTestId("self-name")).toHaveText(p.name);
    await expect(p.page.getByText("GM がゲームを開始するまでお待ちください。")).toBeVisible();
  }

  for (const d of [gm, ...players]) await d.context.close();
});

test("GM が自分も参加して進行し、参加者を外したり中止したりできる", async ({ browser }) => {
  const gm = await newDevice(browser, "ホスト");
  const code = await createRoom(gm);
  const others = await Promise.all(
    ["そら", "うみ", "やま", "かわ"].map((n) => newDevice(browser, n)),
  );
  for (const p of others) await join(p, code);

  // 開始前なら参加者を外せる（P-40）。外された端末には案内が出る。
  const removed = others.pop()!;
  await gm.page.getByRole("button", { name: `${removed.name} を外す` }).click();
  await expect(removed.page.getByTestId("removed")).toBeVisible();
  await expect(gm.page.getByTestId("lobby-player")).toHaveCount(3);

  // GM の端末からプレイヤーとしても参加する（P-39）。
  await gm.page.getByLabel("あなたの名前").fill(gm.name);
  await gm.page.getByRole("button", { name: "参加する" }).click();
  await gm.page.waitForURL(/\/play\/[0-9a-f-]{36}$/);
  await expect(gm.page.getByTestId("self-name")).toHaveText(gm.name);
  // プレイヤー画面にも GM 用の設定と開始ボタンが出る。ほかの参加者には出ない。
  await expect(gm.page.getByLabel("夜の時間")).toBeVisible();
  await expect(others[0]!.page.getByLabel("夜の時間")).toHaveCount(0);
  await expect(others[0]!.page.getByTestId("lobby-player")).toHaveCount(4);

  await gm.page.getByRole("button", { name: "ゲームを開始" }).click();
  await expectPhase([gm, ...others], "ROLE_ASSIGNMENT");
  await confirmRole(gm);

  // 全員の確認を待たずに夜へ（P-40）。
  await gm.page.getByRole("button", { name: "確認を待たずに夜へ進む" }).click();
  await expectPhase([gm, ...others], "NIGHT");
  await expect(others[0]!.page.getByTestId("gm-menu")).toHaveCount(0);

  // 中止すると全員の役職が公開される（P-13 / P-43）。
  await gm.page.getByRole("button", { name: "ゲームを中止する" }).click();
  await expectPhase([gm, ...others], "CANCELLED");
  for (const d of [gm, ...others]) {
    await expect(d.page.getByTestId("winner")).toHaveText("ゲームを中断しました");
  }

  for (const d of [gm, ...others, removed]) await d.context.close();
});
