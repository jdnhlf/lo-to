import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { createHost, openHostTab } from "./host-session";

async function joinPlayer(page: Page, pin: string, nickname: string) {
  await page.goto(`/join?pin=${pin}`);
  await page.getByLabel("Nickname").fill(nickname);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(page.getByTestId("lobby")).toContainText(nickname);
}

async function newPlayerPage(
  browser: Browser,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

test("creates a session from an owner credential and shows the host lobby", async ({
  page,
  request,
}) => {
  const pin = await createHost(page, request, "Chu Nha");

  expect(pin).toMatch(/^\d{6}$/);
  await expect(page.getByTestId("pin-display")).toHaveText(pin);

  await openHostTab(page, "participants");
  await expect(page.getByTestId("lobby")).toContainText("Host");
  await expect(page.getByTestId("lobby")).toContainText("Connected");
});

test("shows two players from separate contexts on the host page", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);

  await openHostTab(page, "participants");

  const first = await newPlayerPage(browser);
  const second = await newPlayerPage(browser);

  try {
    await joinPlayer(first.page, pin, "Mai");
    await joinPlayer(second.page, pin, "Tuan");

    const lobby = page.getByTestId("lobby");
    await expect(lobby).toContainText("Mai");
    await expect(lobby).toContainText("Tuan");
    await expect(lobby.getByTestId("player-row")).toHaveCount(3);
  } finally {
    await first.context.close();
    await second.context.close();
  }
});

test("rejects a duplicate nickname case-insensitively", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);

  const first = await newPlayerPage(browser);
  const second = await newPlayerPage(browser);

  try {
    await joinPlayer(first.page, pin, "Mai");

    await second.page.goto(`/join?pin=${pin}`);
    await second.page.getByLabel("Nickname").fill("mAI");
    await second.page
      .getByRole("button", { name: "Join", exact: true })
      .click();

    await expect(second.page.getByTestId("error-message")).toHaveText(
      "That nickname is taken. Try another.",
    );

    await second.page.getByLabel("Nickname").fill("Tuan");
    await second.page
      .getByRole("button", { name: "Join", exact: true })
      .click();
    await expect(second.page.getByTestId("lobby")).toContainText("Tuan");
  } finally {
    await first.context.close();
    await second.context.close();
  }
});

test("keeps a player's nickname and seat after reload", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const player = await newPlayerPage(browser);

  try {
    await player.page.goto("/join");
    await player.page.getByLabel("PIN").fill(pin);
    await player.page.getByLabel("Nickname").fill("Mai");
    await player.page
      .getByRole("button", { name: "Join", exact: true })
      .click();

    await expect(player.page.getByTestId("lobby")).toContainText("Mai");
    await expect(player.page).toHaveURL(`/join?pin=${pin}`);

    const row = player.page
      .getByTestId("player-row")
      .filter({ hasText: "Mai" });
    const playerId = await row.getAttribute("data-player-id");

    await player.page.reload();

    await expect(player.page.getByTestId("lobby")).toContainText("Mai");
    await expect(player.page.getByLabel("PIN")).toHaveCount(0);
    await expect(
      player.page.getByTestId("player-row").filter({ hasText: "Mai" }).first(),
    ).toHaveAttribute("data-player-id", playerId ?? "");

    await openHostTab(page, "participants");
    await expect(page.getByTestId("player-row")).toHaveCount(2);
  } finally {
    await player.context.close();
  }
});
