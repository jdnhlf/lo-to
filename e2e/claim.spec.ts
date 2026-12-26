import { expect, test } from "@playwright/test";
import { captureEvidence } from "./evidence";
import { createHost, openHostTab } from "./host-session";
import { PHONE_VIEWPORT } from "./visual";

test("claims the ticket in a link and lands in the lobby", async ({
  page,
  request,
  browser,
}, testInfo) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("2");
  await page.getByRole("button", { name: "Generate" }).click();

  const rows = page.getByTestId("ticket-row");
  await expect(rows).toHaveCount(2);

  const first = rows.first();
  const ticketToken = await first.getAttribute("data-ticket-token");
  const ticketCode =
    (await first.getByTestId("ticket-code").textContent()) ?? "";
  expect(ticketToken).toBeTruthy();
  expect(ticketCode).toMatch(/^[A-Z0-9]{6}$/);

  const context = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const player = await context.newPage();

  try {
    await player.goto(`/t/${ticketToken}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();

    const preview = player.getByTestId("ticket-preview");
    await expect(preview).toContainText("Claim this ticket?");
    await expect(preview.getByTestId("ticket-code")).toHaveText(ticketCode);
    await expect(player.getByTestId("claim-ticket")).toHaveCount(0);

    await player.getByTestId("claim-button").click();

    await expect(player).toHaveURL(`/j?pin=${pin}`);
    const mine = player.getByTestId("my-tickets");
    await expect(mine).toContainText("My tickets");
    await expect(mine).toContainText(ticketCode);
    await captureEvidence(player, testInfo, "06-player-claimed.png");

    await player.goto(`/t/${ticketToken}`);
    const card = player.getByTestId("claim-ticket");
    await expect(card).toContainText("This ticket is yours");
    await expect(card).toContainText(ticketCode);

    const lobbyLink = card.getByRole("link", { name: "Go to the lobby" });
    await expect(lobbyLink).toHaveAttribute("href", `/j?pin=${pin}`);
    await lobbyLink.click();

    await expect(player).toHaveURL(`/j?pin=${pin}`);
    await expect(player.getByTestId("my-tickets")).toContainText(ticketCode);
  } finally {
    await context.close();
  }
});

test("claims a ticket by typing its code in the lobby", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();

  const row = page.getByTestId("ticket-row").first();
  await expect(row).toBeVisible();
  const code =
    (await row.getByTestId("ticket-code").textContent())?.trim() ?? "";
  expect(code).toMatch(/^[A-Z0-9]{6}$/);

  const context = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const player = await context.newPage();

  try {
    await player.goto(`/j?pin=${pin}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("player-lobby")).toBeVisible();
    await expect(
      player.getByTestId("nickname-form").getByLabel("Nickname"),
    ).toHaveValue("Mai");

    await player.getByLabel("OR have a ticket code?").fill(code);
    await player.getByRole("button", { name: "Find ticket" }).click();

    const preview = player.getByTestId("ticket-code-preview");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText(code);
    await preview.getByTestId("ticket-code-claim").click();

    const mine = player.getByTestId("my-tickets");
    await expect(mine).toContainText(code);
    await expect(preview).toHaveCount(0);
    await expect(player.getByLabel("OR have a ticket code?")).toHaveValue("");
    await expect(player.getByTestId("lobby")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("claims tickets after the game has started", async ({
  page,
  request,
  browser,
}, testInfo) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("2");
  await page.getByRole("button", { name: "Generate" }).click();

  const rows = page.getByTestId("ticket-row");
  await expect(rows).toHaveCount(2);

  const first = rows.first();
  const second = rows.nth(1);
  const firstCode =
    (await first.getByTestId("ticket-code").textContent())?.trim() ?? "";
  const secondCode =
    (await second.getByTestId("ticket-code").textContent())?.trim() ?? "";
  expect(firstCode).toMatch(/^[A-Z0-9]{6}$/);
  expect(secondCode).toMatch(/^[A-Z0-9]{6}$/);

  const earlyContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const lateContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const early = await earlyContext.newPage();
  const late = await lateContext.newPage();

  try {
    await early.goto(`/j?pin=${pin}`);
    await early.getByLabel("Nickname").fill("Mai");
    await early.getByRole("button", { name: "Join", exact: true }).click();
    await expect(early.getByTestId("player-lobby")).toBeVisible();

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await openHostTab(page, "tickets");
    await page.getByLabel("How many tickets").fill("1");
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(rows).toHaveCount(3);
    const lateRow = rows.last();
    const lateToken = await lateRow.getAttribute("data-ticket-token");
    const lateCode =
      (await lateRow.getByTestId("ticket-code").textContent())?.trim() ?? "";
    expect(lateToken).toBeTruthy();
    expect(lateCode).toMatch(/^[A-Z0-9]{6}$/);

    const game = early.getByTestId("player-game");
    await expect(game).toBeVisible();
    await early.getByLabel("OR have a ticket code?").fill(secondCode);
    await early.getByRole("button", { name: "Find ticket" }).click();
    const codePreview = early.getByTestId("ticket-code-preview");
    await expect(codePreview).toContainText(secondCode);
    await codePreview.getByTestId("ticket-code-claim").click();
    await expect(game.getByTestId("player-ticket")).toContainText(secondCode);

    await late.goto(`/t/${lateToken}`);
    await late.getByLabel("Nickname").fill("Tuan");
    await late.getByRole("button", { name: "Join", exact: true }).click();
    const linkPreview = late.getByTestId("ticket-preview");
    await expect(linkPreview).toContainText(lateCode);
    await late.getByTestId("claim-button").click();
    await expect(late).toHaveURL(`/j?pin=${pin}`);
    const lateGame = late.getByTestId("player-game");
    await expect(lateGame).toBeVisible();
    await expect(lateGame.getByTestId("player-ticket")).toContainText(lateCode);
    await captureEvidence(late, testInfo, "07-player-claimed-during-game.png");
  } finally {
    await earlyContext.close();
    await lateContext.close();
  }
});

test("shows a claimed ticket error in the lobby without listing other tickets", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("2");
  await page.getByRole("button", { name: "Generate" }).click();

  const rows = page.getByTestId("ticket-row");
  await expect(rows).toHaveCount(2);

  const first = rows.first();
  const ticketToken = await first.getAttribute("data-ticket-token");
  const ticketCode =
    (await first.getByTestId("ticket-code").textContent()) ?? "";
  const otherCode =
    (await rows.nth(1).getByTestId("ticket-code").textContent()) ?? "";
  expect(ticketToken).toBeTruthy();

  const ownerContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const otherContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });

  try {
    const owner = await ownerContext.newPage();
    await owner.goto(`/t/${ticketToken}`);
    await owner.getByLabel("Nickname").fill("Mai");
    await owner.getByRole("button", { name: "Join", exact: true }).click();
    await expect(owner.getByTestId("ticket-preview")).toContainText(ticketCode);
    await owner.getByTestId("claim-button").click();
    await expect(owner).toHaveURL(`/j?pin=${pin}`);
    await expect(owner.getByTestId("my-tickets")).toContainText(ticketCode);

    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(otherCode);
    await expect(rows.first()).not.toContainText(ticketCode);

    const other = await otherContext.newPage();
    await other.goto(`/t/${ticketToken}`);
    await other.getByLabel("Nickname").fill("Tuan");
    await other.getByRole("button", { name: "Join", exact: true }).click();

    await expect(other).toHaveURL(`/j?pin=${pin}`);
    await expect(other.getByTestId("player-lobby")).toBeVisible();
    await expect(
      other.getByText("Already claimed by Mai. Pick another ticket."),
    ).toBeVisible();
    await expect(other.getByTestId("unclaimed-option")).toHaveCount(0);

    await other.getByLabel("OR have a ticket code?").fill(otherCode);
    await other.getByRole("button", { name: "Find ticket" }).click();
    const preview = other.getByTestId("ticket-code-preview");
    await expect(preview).toContainText(otherCode);
    await preview.getByTestId("ticket-code-claim").click();
    await expect(other.getByTestId("my-tickets")).toContainText(otherCode);

    await expect(page.getByTestId("ticket-row")).toHaveCount(0);
    await expect(page.getByTestId("desk-all-claimed")).toBeVisible();
  } finally {
    await ownerContext.close();
    await otherContext.close();
  }
});

test("claims a set and adds every ticket in it to the player", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  await openHostTab(page, "settings");
  await page.getByTestId("settings-set-size").selectOption("2");
  await page.getByTestId("settings-save").click();

  await openHostTab(page, "tickets");
  await page.getByLabel("How many sets").fill("2");
  await page.getByRole("button", { name: "Generate" }).click();

  const counts = page.getByTestId("desk-counts");
  await expect(counts.locator("dd")).toHaveText(["4", "0", "4", "0"]);
  const rows = page.getByTestId("ticket-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("2 tickets");

  const ticketToken = await rows.first().getAttribute("data-ticket-token");
  const ticketCode =
    (await rows.first().getByTestId("ticket-code").textContent()) ?? "";
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await player.goto(`/t/${ticketToken}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();

    const preview = player.getByTestId("ticket-preview");
    await expect(preview).toContainText(ticketCode);
    await expect(preview).toContainText("2 tickets in this set");
    await preview.getByTestId("claim-button").click();

    await expect(player).toHaveURL(`/j?pin=${pin}`);
    const mine = player.getByTestId("my-tickets");
    await expect(mine.locator("li")).toHaveCount(2);
    await expect(mine).toContainText(ticketCode);

    await expect(counts.locator("dd")).toHaveText(["4", "2", "2", "0"]);
    await expect(rows).toHaveCount(1);
  } finally {
    await context.close();
  }
});
