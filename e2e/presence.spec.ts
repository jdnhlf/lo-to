import { expect, test } from "@playwright/test";
import { claimFromLink, createHost, openHostTab } from "./host-session";

test("a dropped player is shown as away to the host", async ({
  page,
  request,
  browser,
}) => {
  await createHost(page, request);

  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);
  const ticketToken = await page
    .getByTestId("ticket-row")
    .getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const playerContext = await browser.newContext();
  const player = await playerContext.newPage();
  let playerClosed = false;

  try {
    await claimFromLink(player, ticketToken ?? "", "Mai");

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await playerContext.close();
    playerClosed = true;

    await openHostTab(page, "participants");
    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await expect(row).toContainText("Away");
  } finally {
    if (!playerClosed) await playerContext.close();
  }
});
