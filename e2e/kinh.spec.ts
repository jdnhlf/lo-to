import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { captureEvidence } from "./evidence";
import { claimFromLink, createHost, openHostTab } from "./host-session";
import { PHONE_VIEWPORT } from "./visual";

async function drawPhysical(host: Page, number: string) {
  await host.getByLabel("Physical number").fill(number);
  await host.getByRole("button", { name: "Record", exact: true }).click();
  await expect(host.getByTestId("physical-confirm")).toContainText(number);
  await host.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(host.getByTestId("current-number")).toHaveText(number);
  await host.getByTestId("reveal-button").click();
  await expect(host.getByTestId("reveal-button")).toHaveCount(0);
}

async function claimedTicket(
  host: Page,
  browser: Browser,
  request: APIRequestContext,
) {
  const pin = await createHost(host, request);

  await openHostTab(host, "tickets");
  await host.getByLabel("How many tickets").fill("1");
  await host.getByRole("button", { name: "Generate" }).click();
  await expect(host.getByTestId("ticket-row")).toHaveCount(1);
  const ticketToken = await host
    .getByTestId("ticket-row")
    .getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const player = await context.newPage();

  await claimFromLink(player, ticketToken ?? "", "Mai");

  const claimed = player.getByTestId("my-tickets");
  await expect(claimed).toContainText("My tickets");
  const numbers = await claimed.getByTestId("ticket-number").allTextContents();
  expect(numbers).toHaveLength(15);

  await openHostTab(host, "general");
  await host.getByRole("button", { name: "Start game" }).click();
  await expect(host.getByRole("button", { name: "Start game" })).toHaveCount(0);

  await player.goto(`/j?pin=${pin}`);
  await expect(player.getByTestId("player-game")).toBeVisible();

  return {
    context,
    player,
    pin,
    firstRow: numbers.slice(0, 5),
    secondRow: numbers.slice(5, 10),
  };
}

test("a Kinh claim with a complete row wins and shows the anonymous result", async ({
  page,
  request,
  browser,
}, testInfo) => {
  const { context, player, firstRow } = await claimedTicket(
    page,
    browser,
    request,
  );
  await openHostTab(page, "general");
  const presentationHref = await page
    .getByTestId("presentation-link")
    .getAttribute("href");
  await openHostTab(page, "play");
  const presentationContext = await browser.newContext();
  const presentation = await presentationContext.newPage();

  try {
    await presentation.goto(presentationHref ?? "");
    await expect(
      presentation.getByTestId("presentation").filter({ visible: true }),
    ).toBeVisible();

    for (const number of firstRow) {
      await drawPhysical(page, number);
    }

    const kinh = player.getByTestId("kinh-button");
    await expect(kinh).toBeEnabled();
    await kinh.click();
    await expect(player.getByTestId("kinh-confirm")).toBeVisible();
    await player.getByTestId("kinh-confirm").click();

    const result = player.getByTestId("player-result");
    await expect(result).toBeVisible();
    await expect(result).toContainText("Your claim won");
    await expect(result.getByTestId("winning-row")).toHaveText(
      firstRow.join(", "),
    );

    await expect(
      presentation.getByText("Someone has claimed the win!"),
    ).toBeVisible();
    await expect(presentation.getByText("Checking the claim")).toBeVisible();
    await expect(presentation.getByTestId("winning-row")).toHaveText(
      firstRow.join(", "),
    );
    await expect(presentation.locator("body")).not.toContainText("verified");

    const hostResult = page.getByTestId("host-result");
    await expect(hostResult).toBeVisible();
    await expect(hostResult).toContainText("A claim was verified");
    await expect(hostResult.getByTestId("winning-row")).toHaveText(
      firstRow.join(", "),
    );
    await expect(hostResult.getByTestId("result-stat").first()).toContainText(
      "5",
    );
    await expect(hostResult).toContainText("Draws taken");

    await captureEvidence(player, testInfo, "10-player-win.png");
    await captureEvidence(page, testInfo, "11-host-win.png");
    await captureEvidence(presentation, testInfo, "12-presentation-win.png");

    await page.getByTestId("reject-claim-button").click();
    await expect(page.getByTestId("reject-claim-confirm")).toBeVisible();
    await page.getByTestId("reject-claim-confirm").click();

    await expect(hostResult).toHaveCount(0);
    await expect(player.getByTestId("player-result")).toHaveCount(0);
    await expect(player.getByTestId("player-game")).toBeVisible();
    await expect(
      presentation.getByText("Someone has claimed the win!"),
    ).toHaveCount(0);
    await expect(
      presentation.getByRole("heading", { name: "Drawn numbers" }),
    ).toBeVisible();

    const nextNumber = Array.from({ length: 90 }, (_, index) => index + 1).find(
      (number) => !firstRow.includes(String(number)),
    );
    await drawPhysical(page, String(nextNumber));
  } finally {
    await presentationContext.close();
    await context.close();
  }
});

test("a false claim sits the player out until enough draws pass", async ({
  page,
  request,
  browser,
}) => {
  const { context, player, firstRow, secondRow } = await claimedTicket(
    page,
    browser,
    request,
  );

  try {
    for (const number of firstRow.slice(0, 4)) {
      await drawPhysical(page, number);
    }

    const kinh = player.getByTestId("kinh-button");
    await expect(kinh).toBeEnabled();
    await kinh.click();
    await expect(player.getByTestId("kinh-confirm")).toBeVisible();
    await player.getByTestId("kinh-cancel").click();
    await expect(player.getByTestId("kinh-confirm")).toHaveCount(0);
    await expect(player.getByTestId("sit-out")).toHaveCount(0);
    await kinh.click();
    await player.getByTestId("kinh-confirm").click();

    const sitOut = player.getByTestId("sit-out");
    await expect(sitOut).toContainText("3 more draws");
    await expect(kinh).toBeDisabled();
    await expect(player.getByTestId("player-result")).toHaveCount(0);
    await expect(player.getByTestId("player-game")).toBeVisible();

    await drawPhysical(page, firstRow[4]);
    for (const number of secondRow.slice(0, 3)) {
      await drawPhysical(page, number);
    }

    await expect(kinh).toBeEnabled();
    await expect(sitOut).toHaveCount(0);
    await kinh.click();
    await player.getByTestId("kinh-confirm").click();

    await expect(player.getByTestId("player-result")).toContainText(
      "Your claim won",
    );
    await expect(
      page.getByTestId("host-result").getByTestId("winning-row"),
    ).toHaveText(firstRow.join(", "));
  } finally {
    await context.close();
  }
});

test("ending the game without a claim finishes it as a draw", async ({
  page,
  request,
  browser,
}) => {
  const { context, player, pin } = await claimedTicket(page, browser, request);
  const lateContext = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const late = await lateContext.newPage();

  try {
    await page.getByRole("button", { name: "End game" }).click();
    await expect(page.getByTestId("end-game-confirm")).toBeVisible();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();

    const hostResult = page.getByTestId("host-result");
    await expect(hostResult).toBeVisible();
    await expect(hostResult).toContainText("The game ended in a draw");
    await expect(hostResult.getByTestId("result-stat").first()).toContainText(
      "0",
    );

    const playerResult = player.getByTestId("player-result");
    await expect(playerResult).toBeVisible();
    await expect(playerResult).toContainText("The game has ended.");

    await late.goto(`/j?pin=${pin}`);
    await late.getByLabel("Nickname").fill("Watcher");
    await late.getByRole("button", { name: "Join", exact: true }).click();
    const lateResult = late.getByTestId("player-result");
    await expect(lateResult).toBeVisible();
    await expect(lateResult).toContainText("The game has ended.");
    await expect(late.getByTestId("player-ticket")).toHaveCount(0);
  } finally {
    await lateContext.close();
    await context.close();
  }
});
