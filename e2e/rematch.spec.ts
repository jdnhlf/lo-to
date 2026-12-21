import { expect, test } from "@playwright/test";
import { claimFromLink, createHost, openHostTab } from "./host-session";

test("a rematch vote resets the session and the player can rename", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);

  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);
  const ticketToken = await page
    .getByTestId("ticket-row")
    .getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await claimFromLink(player, ticketToken ?? "", "Mai");

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await player.goto(`/j?pin=${pin}`);
    await expect(player.getByTestId("player-game")).toBeVisible();

    await page.getByRole("button", { name: "End game" }).click();
    await expect(page.getByTestId("end-game-confirm")).toBeVisible();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();

    const playerResult = player.getByTestId("player-result");
    await expect(playerResult).toContainText("The game has ended.");

    await player.getByTestId("play-again").click();
    await expect(player.getByTestId("vote-counted")).toHaveText("Vote counted");
    await expect(player.getByTestId("play-again")).toBeDisabled();

    await expect(page.getByTestId("rematch-votes")).toContainText("1");

    await page.getByTestId("rematch-button").click();
    await page.getByTestId("rematch-confirm").click();

    await expect(
      page.getByRole("button", { name: "Start game" }),
    ).toBeVisible();

    await openHostTab(page, "tickets");
    await expect(page.getByLabel("How many tickets")).toBeVisible();
    await expect(page.getByTestId("desk-counts").locator("dd")).toHaveText([
      "0",
      "0",
      "0",
      "0",
    ]);

    await expect(player.getByTestId("player-lobby")).toBeVisible();
    await expect(
      player.getByTestId("nickname-form").getByLabel("Nickname"),
    ).toHaveValue("Mai");
    await expect(player.getByTestId("lobby")).toHaveCount(0);
    await expect(player.getByTestId("ticket-code")).toHaveCount(0);

    const nicknameForm = player.getByTestId("nickname-form");
    await nicknameForm.getByLabel("Nickname").fill("Linh");
    await nicknameForm.getByRole("button", { name: "Save" }).click();

    await openHostTab(page, "participants");
    const hostLobby = page.getByTestId("lobby");
    await expect(hostLobby).toContainText("Linh");
    await expect(hostLobby).not.toContainText("Mai");
  } finally {
    await context.close();
  }
});
