import { expect, test } from "@playwright/test";
import { createHost, joinAndAddTickets, openHostTab } from "./host-session";

test("reconnects the player and host after the network drops", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const hostContext = page.context();

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await joinAndAddTickets(page, player, pin, "Mai", 1);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await page.getByRole("button", { name: "Draw" }).click();
    await expect(page.getByTestId("drawn-chip")).toHaveCount(1);
    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);

    await player.goto(`/j?pin=${pin}`);
    const game = player.getByTestId("player-game");
    await expect(game.getByTestId("player-ticket")).toHaveCount(1);

    await context.setOffline(true);
    await expect(player.getByTestId("reconnecting")).toBeVisible();
    await expect(game.getByTestId("player-ticket")).toHaveCount(1);

    await openHostTab(page, "participants");
    await expect(
      page.getByTestId("player-row").filter({ hasText: "Mai" }),
    ).toContainText("Away");
    await openHostTab(page, "play");

    await context.setOffline(false);
    await expect(player.getByTestId("reconnecting")).toHaveCount(0);
    await expect(game.getByTestId("player-ticket")).toHaveCount(1);

    await hostContext.setOffline(true);
    await expect(page.getByTestId("reconnecting")).toBeVisible();
    await expect(player.getByTestId("paused-notice")).toHaveText("Game paused");

    await hostContext.setOffline(false);
    await expect(page.getByTestId("reconnecting")).toHaveCount(0);
    await expect(game.getByTestId("player-ticket")).toHaveCount(1);

    await page.getByRole("button", { name: "Resume" }).click();
    await expect(player.getByTestId("paused-notice")).toHaveCount(0);

    await page.getByRole("button", { name: "Draw" }).click();
    await expect(page.getByTestId("drawn-chip")).toHaveCount(2);
    await expect(player.getByTestId("reconnecting")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
