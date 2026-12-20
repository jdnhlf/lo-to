import { expect, test, type Browser } from "@playwright/test";
import { captureEvidence } from "./evidence";
import {
  createHost,
  drawPhysical,
  joinPlayer,
  openHostTab,
} from "./host-session";

const HOST_VIEWPORT = { width: 1280, height: 900 };
const PHONE_VIEWPORT = { width: 390, height: 844 };
const PRESENTATION_VIEWPORT = { width: 1280, height: 800 };

function openEvidenceContext(
  browser: Browser,
  viewport: { width: number; height: number },
) {
  return browser.newContext({
    viewport,
    locale: "en-US",
    colorScheme: "light",
    reducedMotion: "reduce",
  });
}

test("captures the journey evidence screenshots", async ({
  page,
  request,
  browser,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.setViewportSize(HOST_VIEWPORT);

  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Vietnamese fairground bingo, played live with friends",
  );
  await captureEvidence(page, testInfo, "01-home.png");

  const pin = await createHost(page, request, "Chu Nha");
  await openHostTab(page, "settings");
  await page.getByTestId("settings-name").fill("Saturday night");
  await page.getByTestId("settings-save").click();
  await openHostTab(page, "general");
  await expect(page.getByTestId("host-session-title")).toHaveText(
    "Saturday night",
  );
  await expect(page.getByTestId("pin-display")).toHaveText(pin);
  await expect(page.getByTestId("host-join-qr")).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );
  await expect(page.getByTestId("presentation-link")).toHaveAttribute(
    "href",
    /\/p\//,
  );
  await captureEvidence(page, testInfo, "02-host-lobby.png");

  const maiContext = await openEvidenceContext(browser, PHONE_VIEWPORT);
  const tuanContext = await openEvidenceContext(browser, PHONE_VIEWPORT);
  const presentationContext = await openEvidenceContext(
    browser,
    PRESENTATION_VIEWPORT,
  );
  const mai = await maiContext.newPage();
  const tuan = await tuanContext.newPage();
  const presentation = await presentationContext.newPage();

  try {
    await joinPlayer(mai, pin, "Mai");
    await joinPlayer(tuan, pin, "Tuan");

    await openHostTab(page, "participants");
    const hostLobby = page.getByTestId("lobby");
    await expect(hostLobby.getByTestId("player-row")).toHaveCount(3);
    await expect(hostLobby).toContainText("Mai");
    await expect(hostLobby).toContainText("Tuan");
    await captureEvidence(page, testInfo, "03-host-participants.png");

    await expect(mai.getByTestId("player-session-title")).toHaveText(
      "Saturday night",
    );
    await expect(mai.getByTestId("lobby")).toContainText("Mai");
    await expect(mai.getByTestId("lobby")).toContainText("Tuan");
    await captureEvidence(mai, testInfo, "04-player-lobby.png");

    await openHostTab(page, "tickets");
    await page.getByLabel("How many tickets").fill("2");
    await page.getByRole("button", { name: "Generate" }).click();
    const ticketRows = page.getByTestId("ticket-row");
    await expect(ticketRows).toHaveCount(2);
    await expect(page.getByTestId("desk-counts").locator("dd")).toHaveText([
      "2",
      "0",
      "2",
      "0",
    ]);
    await captureEvidence(page, testInfo, "05-ticket-desk.png");

    const firstTicket = ticketRows.first();
    const ticketToken = await firstTicket.getAttribute("data-ticket-token");
    const ticketCode =
      (await firstTicket.getByTestId("ticket-code").textContent()) ?? "";
    expect(ticketToken).toBeTruthy();
    expect(ticketCode).toMatch(/^[A-Z0-9]{6}$/);

    await mai.goto(`/t/${ticketToken}`);
    const preview = mai.getByTestId("ticket-preview");
    await expect(preview).toContainText("Claim this ticket?");
    await expect(preview).toContainText(ticketCode);
    await mai.getByTestId("claim-button").click();
    await expect(mai).toHaveURL(`/j?pin=${pin}`);

    const myTickets = mai.getByTestId("my-tickets");
    await expect(myTickets).toContainText(ticketCode);
    const numbers = await myTickets
      .getByTestId("ticket-number")
      .allTextContents();
    expect(numbers).toHaveLength(20);
    const firstRow = numbers.slice(0, 5);
    await captureEvidence(mai, testInfo, "06-player-claimed.png");

    await openHostTab(page, "general");
    const presentationHref = await page
      .getByTestId("presentation-link")
      .getAttribute("href");
    expect(presentationHref).toBeTruthy();

    await presentation.goto(presentationHref ?? "");
    await expect(presentation.getByTestId("presentation")).toBeVisible();
    await expect(presentation.getByTestId("present-pin")).toHaveText(pin);
    await expect(presentation.getByTestId("present-session-name")).toHaveText(
      "Saturday night",
    );
    await expect(presentation.getByTestId("present-joined")).toContainText(
      "2 joined",
    );
    await expect(presentation.getByTestId("present-qr")).toHaveAttribute(
      "src",
      /^data:image\/png/,
    );
    await captureEvidence(presentation, testInfo, "07-presentation-lobby.png");

    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );
    await expect(page.getByTestId("host-panel-play")).toBeVisible();
    await expect(mai.getByTestId("player-game")).toBeVisible();

    await drawPhysical(page, "7");
    await drawPhysical(page, "34");
    await expect(page.getByTestId("current-number")).toHaveText("34");
    await expect(page.getByTestId("drawn-chip")).toHaveText(["7", "34"]);
    await captureEvidence(page, testInfo, "08-host-play.png");

    for (const number of firstRow) {
      if (number === "7" || number === "34") continue;
      await drawPhysical(page, number);
    }

    const game = mai.getByTestId("player-game");
    for (const number of firstRow) {
      const cell = game.locator(
        `[data-testid="overview-cell"][data-number="${number}"]`,
      );
      await cell.click();
      await expect(cell).toHaveAttribute("aria-pressed", "true");
    }
    await expect(game.getByTestId("uncalled-warning")).toHaveCount(0);
    await expect(mai.getByTestId("kinh-button")).toBeEnabled();
    await captureEvidence(mai, testInfo, "09-player-game.png");

    await mai.getByTestId("kinh-button").click();
    const playerResult = mai.getByTestId("player-result");
    await expect(playerResult).toBeVisible();
    await expect(playerResult).toContainText("Your claim won");
    await expect(playerResult.getByTestId("winning-row")).toHaveText(
      firstRow.join(", "),
    );
    const hostResult = page.getByTestId("host-result");
    await expect(hostResult).toBeVisible();
    await expect(hostResult).toContainText("A claim was verified");
    await expect(hostResult.getByTestId("winning-row")).toHaveText(
      firstRow.join(", "),
    );
    await expect(
      presentation.getByText("Someone has claimed the win!"),
    ).toBeVisible();
    await expect(presentation.getByText("Checking the claim")).toBeVisible();
    await expect(presentation.getByTestId("winning-row")).toHaveText(
      firstRow.join(", "),
    );

    await captureEvidence(mai, testInfo, "10-player-win.png");
    await captureEvidence(page, testInfo, "11-host-win.png");
    await captureEvidence(presentation, testInfo, "12-presentation-win.png");
  } finally {
    await presentationContext.close();
    await tuanContext.close();
    await maiContext.close();
  }
});
