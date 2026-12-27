import { expect, test } from "@playwright/test";
import {
  assignTickets,
  createHost,
  joinPlayer,
  openHostTab,
} from "./host-session";

test("draws from the server, records a physical draw, draws again, pauses and resumes", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await joinPlayer(player, pin, "Mai");
    await assignTickets(page, "Mai", 1);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByTestId("host-panel-play")).toBeVisible();

    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await openHostTab(page, "tickets");
    await expect(page.getByTestId("assign-tickets-button")).toBeVisible();
    await expect(page.getByRole("button", { name: "Revoke" })).toHaveCount(0);
    await assignTickets(page, "Mai", 2);
    await expect(
      page.getByTestId("player-row").filter({ hasText: "Mai" }),
    ).toContainText("2 tickets");

    await openHostTab(page, "play");
    await expect(page.getByTestId("current-number")).toHaveText("-");
    await expect(page.getByTestId("drawn-count")).toHaveText("0 drawn");

    await page.getByRole("button", { name: "Draw" }).click();

    const chips = page.getByTestId("drawn-chip");
    await expect(chips).toHaveCount(1);
    const first = (await chips.first().textContent()) ?? "";
    await expect(page.getByTestId("current-number")).toHaveText(first);
    await expect(page.getByTestId("drawn-count")).toHaveText("1 drawn");
    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);

    await expect(page.getByLabel("Physical number")).toBeVisible();

    const physicalNumber = first === "34" ? "35" : "34";
    await page.getByLabel("Physical number").fill(physicalNumber);
    await page.getByRole("button", { name: "Record" }).click();

    await expect(page.getByTestId("physical-confirm")).toContainText(
      physicalNumber,
    );
    await expect(page.getByTestId("current-number")).toHaveText(first);

    await page.getByRole("button", { name: "Confirm" }).click();

    await expect(page.getByTestId("current-number")).toHaveText(physicalNumber);
    await expect(page.getByTestId("drawn-chip")).toHaveCount(2);
    await expect(page.getByTestId("drawn-chip").nth(1)).toHaveText(
      physicalNumber,
    );
    await expect(page.getByTestId("drawn-count")).toHaveText("2 drawn");

    await expect(page.getByRole("button", { name: "Draw" })).toBeVisible();
    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);

    await page.getByRole("button", { name: "Draw" }).click();

    await expect(page.getByTestId("drawn-chip")).toHaveCount(3);
    const third =
      (await page.getByTestId("drawn-chip").nth(2).textContent()) ?? "";
    expect(third).not.toBe(first);
    expect(third).not.toBe(physicalNumber);
    await expect(page.getByTestId("current-number")).toHaveText(third);
    await expect(page.getByTestId("drawn-count")).toHaveText("3 drawn");
    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);

    await page.getByRole("button", { name: "Pause" }).click();
    await expect(page.getByRole("button", { name: "Draw" })).toBeDisabled();

    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByRole("button", { name: "Draw" })).toBeEnabled();
  } finally {
    await context.close();
  }
});
