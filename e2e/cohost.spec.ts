import { expect, test } from "@playwright/test";
import {
  assignTickets,
  createHost,
  joinPlayer,
  openHostTab,
} from "./host-session";

test("a promoted player lands on the host screen", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "participants");

  const context = await browser.newContext();
  const player = await context.newPage();
  const tuanContext = await browser.newContext();
  const tuan = await tuanContext.newPage();

  try {
    await joinPlayer(player, pin, "Mai");

    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await row.getByRole("button", { name: "Make co-host" }).click();

    await expect(player).toHaveURL(/\/h\/[^/]+$/);
    await expect(player.getByTestId("host-panel-general")).toBeVisible();
    await expect(player.getByTestId("pin-display")).toHaveText(pin);
    await expect(
      player.getByTestId("host-session-title").filter({ visible: true }),
    ).toHaveText("Saturday night");
    await expect(player.getByText("Start a session")).toHaveCount(0);

    await joinPlayer(tuan, pin, "Tuan");
    await assignTickets(player, "Tuan", 1);
    await expect(tuan.getByTestId("my-tickets").locator("li")).toHaveCount(1);
  } finally {
    await tuanContext.close();
    await context.close();
  }
});
