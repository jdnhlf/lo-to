import { expect, test, type Locator, type Page } from "@playwright/test";
import { claimFromLink, createHost, openHostTab } from "./host-session";

async function drawPhysical(page: Page, number: string, reveal = true) {
  await page.getByLabel("Physical number").fill(number);
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByTestId("physical-confirm")).toContainText(number);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("current-number")).toHaveText(number);
  if (reveal) {
    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);
  }
}

function overviewCell(overview: Locator, number: string): Locator {
  return overview.locator(
    `[data-testid="overview-cell"][data-number="${number}"]`,
  );
}

function ticketCell(detail: Locator, number: string): Locator {
  return detail.locator(`[data-testid="ticket-cell"][data-number="${number}"]`);
}

test("marks from the overview and the enlarged ticket detail", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();

  const ticketRow = page.getByTestId("ticket-row");
  await expect(ticketRow).toHaveCount(1);
  const ticketToken = await ticketRow.getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await claimFromLink(player, ticketToken ?? "", "Mai");

    const claimed = player.getByTestId("claim-ticket");
    await expect(claimed).toContainText("This ticket is yours");

    const numbers = await claimed
      .getByTestId("ticket-number")
      .allTextContents();
    expect(numbers).toHaveLength(20);
    const firstRow = numbers.slice(0, 5);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await player.goto(`/j?pin=${pin}`);
    const game = player.getByTestId("player-game");
    await expect(game).toBeVisible();
    await expect(game.getByTestId("current-number")).toHaveText("-");
    const ticketCard = game.getByTestId("player-ticket");
    await expect(ticketCard).toHaveCount(1);
    await expect(ticketCard.getByText("Open")).toBeVisible();
    await expect(ticketCard.getByTestId("ticket-status")).toHaveCount(0);

    await drawPhysical(page, firstRow[0], false);
    await expect(game.getByTestId("drawing")).toBeVisible();
    await expect(game.getByTestId("current-number")).toHaveCount(0);

    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);
    await expect(game.getByTestId("drawing")).toHaveCount(0);
    await expect(game.getByTestId("current-number")).toHaveText(firstRow[0]);

    await expect(overviewCell(game, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await overviewCell(game, firstRow[0]).click();
    await expect(overviewCell(game, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(game.getByTestId("ticket-detail")).toHaveCount(0);

    await overviewCell(game, firstRow[1]).click();
    await expect(game.getByTestId("uncalled-warning")).toHaveText(
      `Number ${firstRow[1]} has not been called.`,
    );
    await expect(overviewCell(game, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await ticketCard.click();
    const detail = player.getByTestId("ticket-detail");
    await expect(detail).toBeVisible();
    await expect(ticketCell(detail, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await player.reload();
    await expect(game).toBeVisible();
    await expect(game.getByTestId("ticket-detail")).toHaveCount(0);
    await expect(overviewCell(game, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await ticketCard.click();
    const reopened = player.getByTestId("ticket-detail");
    await expect(reopened).toBeVisible();
    await expect(ticketCell(reopened, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await ticketCell(reopened, firstRow[1]).click();
    await expect(ticketCell(reopened, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await ticketCell(reopened, firstRow[1]).click();
    await expect(ticketCell(reopened, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    for (const number of firstRow.slice(1, 4)) {
      await drawPhysical(page, number);
    }
    await expect(game.getByTestId("current-number")).toHaveText(firstRow[3]);

    await player.getByRole("button", { name: "Back to overview" }).click();
    await expect(player.getByTestId("ticket-detail")).toHaveCount(0);
    await expect(player.getByTestId("player-ticket")).toContainText(
      "One away on a row",
    );
  } finally {
    await context.close();
  }
});
