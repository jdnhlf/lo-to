import { expect, test, type Page } from "@playwright/test";
import { createHost, setDrawMode } from "./host-session";

async function drawPhysical(host: Page, number: string) {
  await host.getByLabel("Physical number").fill(number);
  await host.getByRole("button", { name: "Record", exact: true }).click();
  await expect(host.getByTestId("physical-confirm")).toContainText(number);
  await host.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(host.getByTestId("current-number")).toHaveText(number);
}

test("a reaction floats on every screen and presence follows the player", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);

  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);
  const ticketToken = await page
    .getByTestId("ticket-row")
    .getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const href = await page.getByTestId("presentation-link").getAttribute("href");
  expect(href).toBeTruthy();

  const playerContext = await browser.newContext();
  const presentationContext = await browser.newContext();
  const player = await playerContext.newPage();
  const presentation = await presentationContext.newPage();
  let playerClosed = false;

  try {
    await player.goto(`/t/${ticketToken}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("claim-ticket")).toContainText(
      "This ticket is yours",
    );

    await presentation.goto(href ?? "");
    await expect(presentation.getByTestId("presentation")).toBeVisible();

    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );
    await setDrawMode(page, "physical");
    await drawPhysical(page, "7");

    await player.goto(`/join?pin=${pin}`);
    const game = player.getByTestId("player-game");
    await expect(game).toBeVisible();
    await game.getByTestId("player-ticket").click();
    await expect(player.getByTestId("ticket-detail")).toBeVisible();

    await expect(page.getByTestId("current-number")).toHaveText("7");
    await expect(page.getByTestId("drawn-count")).toHaveText("1 drawn");

    await player.getByRole("button", { name: "Cheer" }).click();

    const hostBubble = page
      .getByTestId("reaction-bubble")
      .filter({ hasText: "Cheer" });
    const playerBubble = game
      .getByTestId("reaction-bubble")
      .filter({ hasText: "Cheer" });
    const presentationBubble = presentation
      .getByTestId("reaction-bubble")
      .filter({ hasText: "Cheer" });

    await Promise.all([
      expect(hostBubble).toHaveCount(1),
      expect(playerBubble).toHaveCount(1),
      expect(presentationBubble).toHaveCount(1),
    ]);

    const [hostText, playerText, presentationText] = await Promise.all([
      hostBubble.textContent(),
      playerBubble.textContent(),
      presentationBubble.textContent(),
    ]);
    expect(hostText).toContain("Cheer");
    expect(hostText).toContain("Mai");
    expect(playerText).toContain("Cheer");
    expect(presentationText).toContain("Cheer");
    expect(presentationText).not.toContain("Mai");
    await expect(presentation.locator("body")).not.toContainText("Mai");

    await expect(page.getByTestId("current-number")).toHaveText("7");
    await expect(page.getByTestId("drawn-count")).toHaveText("1 drawn");

    await playerContext.close();
    playerClosed = true;

    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await expect(row).toContainText("Away");
  } finally {
    await presentationContext.close();
    if (!playerClosed) await playerContext.close();
  }
});
