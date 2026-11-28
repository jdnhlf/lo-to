import { expect, test } from "@playwright/test";
import { createHost } from "./host-session";

test("pauses on host loss and resumes from the stored host link", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const hostUrl = page.url();
  const hostContext = page.context();

  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();

  const ticketRow = page.getByTestId("ticket-row");
  await expect(ticketRow).toHaveCount(1);
  const ticketToken = await ticketRow.getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await player.goto(`/t/${ticketToken}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("claim-ticket")).toContainText(
      "This ticket is yours",
    );

    await page.getByRole("button", { name: "Start game" }).click();
    await page.getByRole("button", { name: "Draw" }).click();
    await expect(page.getByTestId("drawn-chip")).toHaveCount(1);

    const number =
      (await page.getByTestId("current-number").textContent()) ?? "";
    expect(number).toMatch(/^\d+$/);

    await player.goto(`/join?pin=${pin}`);
    const game = player.getByTestId("player-game");
    await expect(game.getByTestId("current-number")).toHaveText(number);

    await page.close();

    const host = await hostContext.newPage();
    await expect(player.getByTestId("paused-notice")).toHaveText("Game paused");

    await host.goto(hostUrl);
    await expect(host.getByTestId("pin-display")).toHaveText(pin);
    await host.getByRole("button", { name: "Resume" }).click();

    await expect(player.getByTestId("paused-notice")).toHaveCount(0);
    await expect(game.getByTestId("current-number")).toHaveText(number);
    await expect(host.getByRole("button", { name: "Draw" })).toBeEnabled();
  } finally {
    await context.close();
  }
});
