import { expect, test } from "@playwright/test";
import {
  assignTickets,
  createHost,
  joinPlayer,
  openHostTab,
} from "./host-session";
import { PHONE_VIEWPORT } from "./visual";

test("host auto-assigns tickets, keeps previous tickets and locks ticket settings", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(
    page,
    request,
    "Chu Nha",
    "Saturday night",
    null,
  );

  await openHostTab(page, "settings");
  await page.getByTestId("settings-grids-per-ticket").selectOption("2");
  await page.getByTestId("settings-max-tickets").fill("4");
  await page.getByTestId("settings-save").click();
  await page.reload();

  await expect(page.getByTestId("settings-grids-per-ticket")).toHaveValue("2");
  await expect(page.getByTestId("settings-max-tickets")).toHaveValue("4");
  await expect(page.getByTestId("settings-grids-per-ticket")).toBeEnabled();
  await expect(page.getByTestId("settings-max-tickets")).toBeEnabled();

  const maiContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const tuanContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const mai = await maiContext.newPage();
  const tuan = await tuanContext.newPage();

  try {
    await joinPlayer(mai, pin, "Mai");
    await expect(mai.getByTestId("player-qr")).toHaveAttribute(
      "src",
      /^data:image\/png/,
    );
    await expect(mai.getByTestId("player-qr-section")).toContainText(
      "Show this to the host to get or change your tickets.",
    );
    await expect(
      mai.getByRole("button", { name: "Claim", exact: true }),
    ).toHaveCount(0);
    await expect(mai.getByTestId("ticket-code-form")).toHaveCount(0);
    await expect(mai.getByTestId("scan-qr-button")).toHaveCount(0);
    await expect(mai.getByTestId("my-tickets")).toHaveCount(0);

    await openHostTab(page, "tickets");
    const maiHostRow = page
      .getByTestId("player-row")
      .filter({ hasText: "Mai" });
    await expect(maiHostRow).toBeVisible();
    await maiHostRow.getByTestId("assign-tickets-button").click();
    const dialog = page.getByTestId("assign-tickets-dialog");
    await expect(dialog).toBeVisible();
    const countInput = dialog.getByTestId("assign-count");
    await countInput.fill("");
    await dialog.getByTestId("assign-save").click();
    await expect(dialog.getByTestId("assign-error")).toHaveText(
      "Enter a whole number from 0 to 4.",
    );
    await expect(dialog).toBeVisible();
    await expect(maiHostRow).toContainText("0 tickets");
    await expect(mai.getByTestId("my-tickets")).toHaveCount(0);
    await countInput.fill("5");
    await dialog.getByTestId("assign-save").click();
    await expect(dialog.getByTestId("assign-error")).toHaveText(
      "Enter a whole number from 0 to 4.",
    );
    await expect(dialog).toBeVisible();
    await countInput.fill("1");
    await dialog.getByTestId("assign-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(maiHostRow).toContainText("1 ticket");

    const maiMine = mai.getByTestId("my-tickets");
    await expect(maiMine.locator("li")).toHaveCount(1);
    await expect(maiMine.getByTestId("ticket-grid")).toHaveCount(2);
    await expect(maiMine.getByTestId("ticket-number")).toHaveCount(30);
    const initialTicketId = await maiMine
      .locator("li")
      .getAttribute("data-ticket-id");
    const initialNumbers = await maiMine
      .getByTestId("ticket-number")
      .allTextContents();
    expect(initialTicketId).toBeTruthy();
    expect(initialNumbers).toHaveLength(30);

    await joinPlayer(tuan, pin, "Tuan");
    await openHostTab(page, "participants");
    const tuanRow = page.getByTestId("player-row").filter({ hasText: "Tuan" });
    await tuanRow.getByTestId("assign-tickets-button").click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("assign-count").fill("1");
    await dialog.getByTestId("assign-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(tuanRow).toContainText("1 ticket");
    await expect(tuan.getByTestId("my-tickets").locator("li")).toHaveCount(1);
    await expect(
      tuan.getByTestId("my-tickets").getByTestId("ticket-grid"),
    ).toHaveCount(2);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByTestId("host-panel-play")).toBeVisible();
    await openHostTab(page, "settings");
    await expect(page.getByTestId("settings-grids-per-ticket")).toBeDisabled();
    await expect(page.getByTestId("settings-max-tickets")).toBeDisabled();
    await expect(page.getByTestId("settings-tickets-locked")).toBeVisible();
    await page.getByTestId("settings-name").fill("Live night");
    await page.getByTestId("settings-save").click();
    await page.reload();
    await expect(page.getByTestId("settings-name")).toHaveValue("Live night");

    await openHostTab(page, "play");
    await page.getByRole("button", { name: "End game" }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(page.getByTestId("host-result")).toBeVisible();
    await openHostTab(page, "tickets");
    await expect(page.getByTestId("scan-player-qr")).toBeDisabled();
    await expect(
      page.getByTestId("assign-tickets-button").first(),
    ).toBeDisabled();
    await expect(page.getByTestId("host-panel-tickets")).toContainText(
      "Tickets cannot be changed after the game finishes.",
    );
    await openHostTab(page, "play");
    await page.getByTestId("rematch-button").click();
    await page.getByTestId("rematch-confirm").click();
    await expect(
      page.getByRole("button", { name: "Start game" }),
    ).toBeVisible();

    await openHostTab(page, "settings");
    await expect(page.getByTestId("settings-grids-per-ticket")).toBeEnabled();
    await expect(page.getByTestId("settings-max-tickets")).toBeEnabled();
    await expect(page.getByTestId("settings-tickets-locked")).toHaveCount(0);

    await expect(mai.getByTestId("my-tickets")).toHaveCount(0);
    const previousRow = mai.getByTestId("previous-ticket");
    await expect(previousRow).toHaveCount(1);
    await expect(previousRow).toHaveAttribute(
      "data-previous-ticket-id",
      initialTicketId ?? "",
    );
    await expect(previousRow).toHaveAttribute("data-selected", "false");
    await expect(previousRow).toHaveAttribute("data-used", "false");
    await expect(previousRow.getByTestId("ticket-number")).toHaveText(
      initialNumbers,
    );
    const toggle = previousRow.getByTestId("previous-ticket-toggle");
    await expect(toggle).not.toBeChecked();

    await toggle.click();
    await expect(previousRow).toHaveAttribute("data-selected", "true");
    await expect(toggle).toBeChecked();

    await assignTickets(page, "Mai", 2);
    const mine = mai.getByTestId("my-tickets");
    await expect(mine.locator("li")).toHaveCount(2);
    const kept = mine.locator("li").first();
    await expect(kept).toHaveAttribute("data-ticket-id", initialTicketId ?? "");
    await expect(kept.getByTestId("ticket-grid")).toHaveCount(2);
    await expect(kept.getByTestId("ticket-number")).toHaveText(initialNumbers);
    const fresh = mine.locator("li").nth(1);
    await expect(fresh).toBeVisible();
    const freshId = await fresh.getAttribute("data-ticket-id");
    expect(freshId).toBeTruthy();
    expect(freshId).not.toBe(initialTicketId);
    await expect(fresh.getByTestId("ticket-grid")).toHaveCount(2);
    await expect(fresh.getByTestId("ticket-number")).toHaveCount(30);
    await expect(previousRow).toHaveAttribute("data-used", "true");
    await expect(previousRow).toHaveAttribute("data-selected", "true");
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeDisabled();

    await openHostTab(page, "tickets");
    await page
      .getByTestId("player-row")
      .filter({ hasText: "Mai" })
      .getByTestId("assign-tickets-button")
      .click();
    const lowerDialog = page.getByTestId("assign-tickets-dialog");
    await expect(lowerDialog).toBeVisible();
    const currentTickets = lowerDialog.getByTestId("assign-current-tickets");
    await expect(
      currentTickets.getByTestId("assign-current-ticket"),
    ).toHaveCount(2);
    await expect(currentTickets.getByTestId("ticket-grid")).toHaveCount(4);
    await lowerDialog.getByTestId("assign-cancel").click();
    await expect(lowerDialog).toHaveCount(0);

    await assignTickets(page, "Mai", 0);
    await expect(mai.getByTestId("my-tickets")).toHaveCount(0);
    await expect(previousRow).toHaveCount(1);
    await expect(previousRow).toHaveAttribute("data-used", "false");
    await expect(previousRow).toHaveAttribute("data-selected", "true");
    await expect(toggle).toBeChecked();
    await expect(toggle).toBeEnabled();

    await assignTickets(page, "Mai", 1);
    await expect(mine.locator("li")).toHaveCount(1);
    await expect(kept).toHaveAttribute("data-ticket-id", initialTicketId ?? "");
    await expect(kept.getByTestId("ticket-number")).toHaveText(initialNumbers);
    await expect(previousRow).toHaveAttribute("data-used", "true");

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByTestId("host-panel-play")).toBeVisible();
    const game = mai.getByTestId("player-game");
    await expect(game.getByTestId("player-ticket")).toHaveCount(1);
    const firstCell = game.getByTestId("overview-cell").first();
    await firstCell.click();
    await expect(firstCell).toHaveAttribute("aria-pressed", "true");

    await assignTickets(page, "Mai", 0);
    await expect(game.getByTestId("player-ticket")).toHaveCount(0);
    await expect(game).toContainText("You have no tickets.");
    await expect(mai.getByTestId("previous-tickets")).toHaveCount(0);
    await expect(mai.getByTestId("previous-ticket")).toHaveCount(0);

    await assignTickets(page, "Mai", 1);
    const playingTicket = game.getByTestId("player-ticket");
    await expect(playingTicket).toHaveCount(1);
    await expect(playingTicket.getByTestId("overview-cell")).toHaveCount(30);
    await expect(
      game.locator('[data-testid="overview-cell"][aria-pressed="true"]'),
    ).toHaveCount(0);
    const playingTicketId = await playingTicket.getAttribute("data-ticket-id");
    expect(playingTicketId).toBeTruthy();
    expect(playingTicketId).not.toBe(initialTicketId);
    await expect(mai.getByTestId("previous-tickets")).toHaveCount(0);
  } finally {
    await maiContext.close();
    await tuanContext.close();
  }
});
