import { expect, test } from "@playwright/test";
import { createHost, joinAndAddTickets, openHostTab } from "./host-session";

test("pauses on host loss and resumes from the stored host link", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const hostUrl = page.url();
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

    await page.close();

    const host = await hostContext.newPage();
    await expect(player.getByTestId("paused-notice")).toHaveText("Game paused");

    await host.goto(hostUrl);
    await expect(host.getByTestId("pin-display")).toHaveText(pin);
    await openHostTab(host, "play");
    await host.getByRole("button", { name: "Resume" }).click();

    await expect(player.getByTestId("paused-notice")).toHaveCount(0);
    await expect(game.getByTestId("player-ticket")).toHaveCount(1);
    await expect(host.getByRole("button", { name: "Draw" })).toBeEnabled();
  } finally {
    await context.close();
  }
});
