import { expect, test } from "@playwright/test";
import {
  addTickets,
  createHost,
  joinPlayer,
  openHostTab,
} from "./host-session";
import { PHONE_VIEWPORT } from "./visual";

test("host adds tickets, keeps previous tickets and locks ticket settings", async ({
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
    const maiAddButton = maiHostRow.getByTestId("add-tickets-button");
    await expect(maiAddButton).toHaveText("Add tickets");
    await maiAddButton.click();
    const dialog = page.getByTestId("add-tickets-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Add tickets for Mai");
    await expect(dialog).toContainText("Player can have up to 4 tickets.");
    await expect(dialog.getByTestId("add-count")).toHaveValue("1");
    await dialog.getByTestId("add-count").fill("");
    await dialog.getByTestId("add-save").click();
    await expect(dialog.getByTestId("add-error")).toHaveText(
      "Enter a whole number from 1 to 4.",
    );
    await expect(dialog).toBeVisible();
    await expect(maiHostRow).toContainText("0 tickets");
    await expect(mai.getByTestId("my-tickets")).toHaveCount(0);
    await dialog.getByTestId("add-count").fill("0");
    await dialog.getByTestId("add-save").click();
    await expect(dialog.getByTestId("add-error")).toHaveText(
      "Enter a whole number from 1 to 4.",
    );
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("add-count").fill("5");
    await dialog.getByTestId("add-save").click();
    await expect(dialog.getByTestId("add-error")).toHaveText(
      "Enter a whole number from 1 to 4.",
    );
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("add-count").fill("1");
    await dialog.getByTestId("add-save").click();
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

    await maiAddButton.click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("add-count")).toHaveValue("1");
    await expect(dialog.getByTestId("add-current-tickets")).toBeVisible();
    await expect(dialog.getByTestId("add-current-ticket")).toHaveCount(1);
    await dialog.getByTestId("add-count").fill("1");
    await dialog.getByTestId("add-save").click();
    await expect(dialog).toHaveCount(0);
    await expect(maiHostRow).toContainText("2 tickets");
    await expect(maiMine.locator("li")).toHaveCount(2);
    const afterExistingAdd = maiMine.locator("li");
    await expect(afterExistingAdd.first()).toHaveAttribute(
      "data-ticket-id",
      initialTicketId ?? "",
    );
    await expect(
      afterExistingAdd.first().getByTestId("ticket-number"),
    ).toHaveText(initialNumbers);
    const secondTicketId = await afterExistingAdd
      .nth(1)
      .getAttribute("data-ticket-id");
    expect(secondTicketId).toBeTruthy();
    expect(secondTicketId).not.toBe(initialTicketId);

    await joinPlayer(tuan, pin, "Tuan");
    await openHostTab(page, "participants");
    const tuanRow = page.getByTestId("player-row").filter({ hasText: "Tuan" });
    const tuanAddButton = tuanRow.getByTestId("add-tickets-button");
    await expect(tuanAddButton).toHaveText("Add tickets");
    await tuanAddButton.click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("add-count").fill("1");
    await dialog.getByTestId("add-save").click();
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
    await expect(page.getByTestId("add-tickets-button").first()).toBeDisabled();
    await expect(page.getByTestId("host-panel-tickets")).toContainText(
      "Tickets cannot be added after the game finishes.",
    );
    await openHostTab(page, "participants");
    await expect(page.getByTestId("add-tickets-button").first()).toBeDisabled();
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
    const previousTickets = mai.getByTestId("previous-ticket");
    await expect(previousTickets).toHaveCount(2);
    const previousRow = mai.locator(
      `[data-testid="previous-ticket"][data-previous-ticket-id="${
        initialTicketId ?? ""
      }"]`,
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

    await addTickets(page, "Mai", 2);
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
      .getByTestId("add-tickets-button")
      .click();
    const existingDialog = page.getByTestId("add-tickets-dialog");
    await expect(existingDialog).toBeVisible();
    const currentTickets = existingDialog.getByTestId("add-current-tickets");
    await expect(currentTickets.getByTestId("add-current-ticket")).toHaveCount(
      2,
    );
    await expect(currentTickets.getByTestId("ticket-grid")).toHaveCount(4);
    await existingDialog.getByTestId("add-cancel").click();
    await expect(existingDialog).toHaveCount(0);

    await addTickets(page, "Tuan", 2);
    const tuanRowAfterRematch = page
      .getByTestId("player-row")
      .filter({ hasText: "Tuan" });
    await openHostTab(page, "tickets");
    await tuanRowAfterRematch.getByTestId("add-tickets-button").click();
    const tuanDialog = page.getByTestId("add-tickets-dialog");
    await expect(tuanDialog).toBeVisible();
    await tuanDialog.getByTestId("add-count").fill("3");
    await tuanDialog.getByTestId("add-save").click();
    await expect(tuanDialog.getByTestId("add-error")).toHaveText(
      "Enter a whole number from 1 to 2.",
    );
    await tuanDialog.getByTestId("add-count").fill("2");
    await tuanDialog.getByTestId("add-save").click();
    await expect(tuanDialog).toHaveCount(0);
    await expect(tuanRowAfterRematch).toContainText("4 tickets");

    await tuanRowAfterRematch.getByTestId("add-tickets-button").click();
    const maxedDialog = page.getByTestId("add-tickets-dialog");
    await expect(maxedDialog).toBeVisible();
    await expect(maxedDialog.getByTestId("add-maxed-hint")).toHaveText(
      "This player already has the maximum number of tickets.",
    );
    await expect(maxedDialog.getByTestId("add-count")).toBeDisabled();
    await expect(maxedDialog.getByTestId("add-count")).toHaveValue("0");
    await expect(maxedDialog.getByTestId("add-save")).toBeDisabled();
    await maxedDialog.getByTestId("add-cancel").click();
    await expect(maxedDialog).toHaveCount(0);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByTestId("host-panel-play")).toBeVisible();
    const game = mai.getByTestId("player-game");
    await expect(game.getByTestId("player-ticket")).toHaveCount(2);
    const firstTicket = game.getByTestId("player-ticket").first();
    await expect(firstTicket).toHaveAttribute(
      "data-ticket-id",
      initialTicketId ?? "",
    );
    const firstCell = firstTicket.getByTestId("overview-cell").first();
    await firstCell.click();
    await expect(firstCell).toHaveAttribute("aria-pressed", "true");

    await addTickets(page, "Mai", 1);
    await expect(game.getByTestId("player-ticket")).toHaveCount(3);
    const playingTickets = game.getByTestId("player-ticket");
    await expect(playingTickets.nth(0)).toHaveAttribute(
      "data-ticket-id",
      initialTicketId ?? "",
    );
    await expect(playingTickets.nth(1)).toHaveAttribute(
      "data-ticket-id",
      freshId ?? "",
    );
    const addedTicket = playingTickets.nth(2);
    const addedTicketId = await addedTicket.getAttribute("data-ticket-id");
    expect(addedTicketId).toBeTruthy();
    expect(addedTicketId).not.toBe(initialTicketId);
    expect(addedTicketId).not.toBe(freshId);
    await expect(
      playingTickets.nth(0).getByTestId("overview-cell").first(),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      game.locator('[data-testid="overview-cell"][aria-pressed="true"]'),
    ).toHaveCount(1);
    await expect(addedTicket.getByTestId("overview-cell")).toHaveCount(30);
    await expect(
      addedTicket.locator('[data-testid="overview-cell"][aria-pressed="true"]'),
    ).toHaveCount(0);
    await expect(mai.getByTestId("previous-tickets")).toHaveCount(0);
  } finally {
    await maiContext.close();
    await tuanContext.close();
  }
});

test("shows the maxed state when the per-player cap is lowered below existing tickets", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const playerContext = await browser.newContext({ viewport: PHONE_VIEWPORT });
  const player = await playerContext.newPage();

  try {
    await joinPlayer(player, pin, "Mai");
    await addTickets(page, "Mai", 2);
    await openHostTab(page, "settings");
    await page.getByTestId("settings-max-tickets").fill("1");
    await page.getByTestId("settings-save").click();
    await page.reload();
    await expect(page.getByTestId("settings-max-tickets")).toHaveValue("1");

    await openHostTab(page, "tickets");
    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await expect(row).toContainText("2 tickets");
    await row.getByTestId("add-tickets-button").click();
    const dialog = page.getByTestId("add-tickets-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("add-maxed-hint")).toHaveText(
      "This player already has the maximum number of tickets.",
    );
    await expect(dialog.getByTestId("add-count")).toBeDisabled();
    await expect(dialog.getByTestId("add-count")).toHaveValue("0");
    await expect(dialog.getByTestId("add-save")).toBeDisabled();
  } finally {
    await playerContext.close();
  }
});
