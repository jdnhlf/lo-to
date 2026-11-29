import { expect, test, type Page } from "@playwright/test";
import { claimFromLink, createHost, openHostTab } from "./host-session";

async function drawPhysical(host: Page, number: string) {
  await host.getByLabel("Physical number").fill(number);
  await host.getByRole("button", { name: "Record", exact: true }).click();
  await expect(host.getByTestId("physical-confirm")).toContainText(number);
  await host.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(host.getByTestId("current-number")).toHaveText(number);
  await host.getByTestId("reveal-button").click();
  await expect(host.getByTestId("reveal-button")).toHaveCount(0);
}

test("a reaction floats on the player and presentation screens and presence follows the player", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);

  const href = await page.getByTestId("presentation-link").getAttribute("href");
  expect(href).toBeTruthy();

  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);
  const ticketToken = await page
    .getByTestId("ticket-row")
    .getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const playerContext = await browser.newContext();
  const presentationContext = await browser.newContext();
  const player = await playerContext.newPage();
  const presentation = await presentationContext.newPage();
  let playerClosed = false;

  try {
    await claimFromLink(player, ticketToken ?? "", "Mai");

    await presentation.goto(href ?? "");
    await expect(presentation.getByTestId("presentation")).toBeVisible();

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );
    await drawPhysical(page, "7");

    await player.goto(`/j?pin=${pin}`);
    const game = player.getByTestId("player-game");
    await expect(game).toBeVisible();
    await game.getByTestId("player-ticket").click();
    await expect(player.getByTestId("ticket-detail")).toBeVisible();

    await expect(page.getByTestId("current-number")).toHaveText("7");
    await expect(page.getByTestId("drawn-count")).toHaveText("1 drawn");

    await player.getByRole("button", { name: "Cheer" }).click();
    await player.waitForTimeout(1100);
    await player.getByRole("button", { name: "Groan" }).click();

    await expect(player.getByTestId("reaction-bubble")).toHaveCount(2);
    const bottoms = await player
      .getByTestId("reaction-bubble")
      .evaluateAll((bubbles) =>
        bubbles.map((bubble) => (bubble as HTMLElement).style.bottom),
      );
    expect(new Set(bottoms).size).toBe(2);

    const playerBubble = game
      .getByTestId("reaction-bubble")
      .filter({ hasText: "Cheer" });
    const presentationBubble = presentation
      .getByTestId("reaction-bubble")
      .filter({ hasText: "Cheer" });

    await expect(playerBubble).toHaveCount(1);
    await expect(presentationBubble).toHaveCount(1);
    await expect(page.getByTestId("reaction-bubble")).toHaveCount(0);

    const [playerText, presentationText] = await Promise.all([
      playerBubble.textContent(),
      presentationBubble.textContent(),
    ]);
    expect(playerText).toContain("Cheer");
    expect(presentationText).toContain("Cheer");
    expect(presentationText).not.toContain("Mai");
    await expect(presentation.locator("body")).not.toContainText("Mai");

    await expect(page.getByTestId("current-number")).toHaveText("7");
    await expect(page.getByTestId("drawn-count")).toHaveText("1 drawn");

    await playerContext.close();
    playerClosed = true;

    await openHostTab(page, "participants");
    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await expect(row).toContainText("Away");
  } finally {
    await presentationContext.close();
    if (!playerClosed) await playerContext.close();
  }
});
