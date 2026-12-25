import { expect, test, type Locator, type Page } from "@playwright/test";
import { captureEvidence } from "./evidence";
import { claimFromLink, createHost, openHostTab } from "./host-session";
import { PHONE_VIEWPORT } from "./visual";

async function drawPhysical(page: Page, number: string) {
  await page.getByLabel("Physical number").fill(number);
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByTestId("physical-confirm")).toContainText(number);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("current-number")).toHaveText(number);
  await page.getByTestId("reveal-button").click();
  await expect(page.getByTestId("reveal-button")).toHaveCount(0);
}

function overviewCell(overview: Locator, number: string): Locator {
  return overview.locator(
    `[data-testid="overview-cell"][data-number="${number}"]`,
  );
}

test("marks numbers on the ticket list and keeps them after reload", async ({
  page,
  request,
  browser,
}, testInfo) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();

  const ticketRow = page.getByTestId("ticket-row");
  await expect(ticketRow).toHaveCount(1);
  const ticketToken = await ticketRow.getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const player = await context.newPage();

  try {
    await claimFromLink(player, ticketToken ?? "", "Mai");

    const claimed = player.getByTestId("my-tickets");
    await expect(claimed).toContainText("My tickets");

    const numbers = await claimed
      .getByTestId("ticket-number")
      .allTextContents();
    expect(numbers).toHaveLength(15);
    const firstRow = numbers.slice(0, 5);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await player.goto(`/j?pin=${pin}`);
    const game = player.getByTestId("player-game");
    await expect(game).toBeVisible();
    await expect(game.getByTestId("current-number")).toHaveCount(0);
    const ticketCard = game.getByTestId("player-ticket");
    await expect(ticketCard).toHaveCount(1);
    await expect(ticketCard.getByTestId("ticket-status")).toHaveCount(0);
    await expect(ticketCard.getByTestId("kinh-button")).toBeEnabled();

    await drawPhysical(page, firstRow[0]);
    await expect(game.getByTestId("current-number")).toHaveCount(0);

    await expect(overviewCell(game, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await overviewCell(game, firstRow[0]).click();
    await expect(overviewCell(game, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await overviewCell(game, firstRow[1]).click();
    await expect(ticketCard.getByTestId("uncalled-warning")).toHaveText(
      `Number ${firstRow[1]} has not been called.`,
    );
    await expect(overviewCell(game, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await overviewCell(game, firstRow[2]).click();
    await expect(ticketCard.getByTestId("uncalled-warning")).toHaveText(
      `Numbers ${firstRow[1]}, ${firstRow[2]} have not been called.`,
    );
    await overviewCell(game, firstRow[2]).click();
    await expect(ticketCard.getByTestId("uncalled-warning")).toHaveText(
      `Number ${firstRow[1]} has not been called.`,
    );
    await overviewCell(game, firstRow[2]).click();
    await expect(ticketCard.getByTestId("uncalled-warning")).toHaveText(
      `Numbers ${firstRow[1]}, ${firstRow[2]} have not been called.`,
    );

    await player.reload();
    await expect(game).toBeVisible();
    await expect(ticketCard.getByTestId("uncalled-warning")).toHaveCount(0);
    await expect(overviewCell(game, firstRow[0])).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(overviewCell(game, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await overviewCell(game, firstRow[1]).click();
    await expect(overviewCell(game, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await overviewCell(game, firstRow[1]).click();
    await expect(overviewCell(game, firstRow[1])).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    for (const number of firstRow.slice(1, 4)) {
      await drawPhysical(page, number);
    }
    await expect(ticketCard.getByTestId("uncalled-warning")).toHaveCount(0);
    await expect(game.getByTestId("current-number")).toHaveCount(0);
    await expect(player.getByTestId("player-ticket")).toContainText(
      "One away on a row",
    );
    await captureEvidence(player, testInfo, "09-player-game.png");
  } finally {
    await context.close();
  }
});
