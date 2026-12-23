import { expect, test } from "@playwright/test";
import { createHost, openHostTab } from "./host-session";

test("a promoted player lands on the host screen", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "participants");

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await player.goto(`/j?pin=${pin}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("player-lobby")).toBeVisible();
    await expect(
      player.getByTestId("nickname-form").getByLabel("Nickname"),
    ).toHaveValue("Mai");

    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await row.getByRole("button", { name: "Make co-host" }).click();

    await expect(player).toHaveURL(/\/h\/[^/]+$/);
    await expect(player.getByTestId("host-panel-general")).toBeVisible();
    await expect(player.getByTestId("pin-display")).toHaveText(pin);
    await expect(
      player.getByTestId("host-session-title").filter({ visible: true }),
    ).toHaveText("Saturday night");
    await expect(player.getByText("Start a session")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
