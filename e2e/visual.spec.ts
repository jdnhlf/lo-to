import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import {
  createHost,
  drawPhysical,
  joinPlayer,
  openHostTab,
} from "./host-session";

const HOST_VIEWPORT = { width: 1280, height: 900 };
const PHONE_VIEWPORT = { width: 390, height: 844 };
const PRESENTATION_VIEWPORT = { width: 1280, height: 800 };
const SESSION_NAME = "Saturday night";
const HOST_NAME = "Chu Nha";
const HOST_JOIN_LINK_STYLE =
  'a[href*="/j?pin="] { display: block; width: 16rem; white-space: nowrap; }';
const PRESENTATION_JOIN_LINK_STYLE =
  '[data-testid="presentation"] p.break-all { width: 30rem; white-space: nowrap; }';

function openStableContext(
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

async function stabiliseHost(page: Page) {
  await page.emulateMedia({
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  await page.setViewportSize(HOST_VIEWPORT);
}

async function setupHost(
  page: Page,
  request: APIRequestContext,
): Promise<string> {
  const pin = await createHost(page, request, HOST_NAME);
  await openHostTab(page, "settings");
  await page.getByTestId("settings-name").fill(SESSION_NAME);
  await page.getByTestId("settings-save").click();
  await openHostTab(page, "general");
  await expect(page.getByTestId("host-session-title")).toHaveText(SESSION_NAME);
  await expect(page.getByTestId("pin-display")).toHaveText(pin);
  return pin;
}

async function expectLobbyPlayers(page: Page, names: string[]) {
  const lobby = page.getByTestId("lobby");
  await expect(lobby.getByTestId("player-row")).toHaveCount(names.length);
  for (const name of names) {
    await expect(
      lobby.getByTestId("player-row").filter({ hasText: name }),
    ).toContainText("Connected");
  }
}

test("home page", async ({ page }) => {
  await stabiliseHost(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Vietnamese fairground bingo, played live with friends",
  );
  await expect(page).toHaveScreenshot("01-home.png", { fullPage: true });
});

test("host general lobby", async ({ page, request }) => {
  await stabiliseHost(page);
  await setupHost(page, request);
  await expect(page.getByTestId("host-join-qr")).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );
  await page.addStyleTag({ content: HOST_JOIN_LINK_STYLE });
  await expect(page).toHaveScreenshot("02-host-lobby.png", {
    fullPage: true,
    mask: [
      page.getByTestId("pin-display"),
      page.locator('a[href*="/j?pin="]'),
      page.getByTestId("host-join-qr"),
    ],
  });
});

test("host participants with fixed players", async ({
  page,
  request,
  browser,
}) => {
  await stabiliseHost(page);
  const pin = await setupHost(page, request);
  const maiContext = await openStableContext(browser, PHONE_VIEWPORT);
  const tuanContext = await openStableContext(browser, PHONE_VIEWPORT);

  try {
    const mai = await maiContext.newPage();
    const tuan = await tuanContext.newPage();
    await joinPlayer(mai, pin, "Mai");
    await joinPlayer(tuan, pin, "Tuan");

    await openHostTab(page, "participants");
    await expectLobbyPlayers(page, [HOST_NAME, "Mai", "Tuan"]);
    await expect(page).toHaveScreenshot("03-host-participants.png", {
      fullPage: true,
    });
  } finally {
    await tuanContext.close();
    await maiContext.close();
  }
});

test("ticket desk", async ({ page, request }) => {
  await stabiliseHost(page);
  await setupHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("2");
  await page.getByRole("button", { name: "Generate" }).click();
  const rows = page.getByTestId("ticket-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("desk-counts").locator("dd")).toHaveText([
    "2",
    "0",
    "2",
    "0",
  ]);
  await expect(page).toHaveScreenshot("04-ticket-desk.png", {
    fullPage: true,
    mask: [page.getByTestId("ticket-code"), rows.locator(".ticket-paper")],
  });
});

test("player lobby", async ({ page, request, browser }) => {
  await stabiliseHost(page);
  const pin = await setupHost(page, request);
  const maiContext = await openStableContext(browser, PHONE_VIEWPORT);
  const tuanContext = await openStableContext(browser, PHONE_VIEWPORT);

  try {
    const mai = await maiContext.newPage();
    const tuan = await tuanContext.newPage();
    await joinPlayer(mai, pin, "Mai");
    await joinPlayer(tuan, pin, "Tuan");

    await expect(mai.getByTestId("player-session-title")).toHaveText(
      SESSION_NAME,
    );
    await expectLobbyPlayers(mai, [HOST_NAME, "Mai", "Tuan"]);
    await expect(mai).toHaveScreenshot("05-player-lobby.png", {
      fullPage: true,
    });
  } finally {
    await tuanContext.close();
    await maiContext.close();
  }
});

test("presentation lobby", async ({ page, request, browser }) => {
  await stabiliseHost(page);
  const pin = await setupHost(page, request);
  const maiContext = await openStableContext(browser, PHONE_VIEWPORT);
  const tuanContext = await openStableContext(browser, PHONE_VIEWPORT);
  const presentationContext = await openStableContext(
    browser,
    PRESENTATION_VIEWPORT,
  );

  try {
    const mai = await maiContext.newPage();
    const tuan = await tuanContext.newPage();
    await joinPlayer(mai, pin, "Mai");
    await joinPlayer(tuan, pin, "Tuan");

    const href = await page
      .getByTestId("presentation-link")
      .getAttribute("href");
    expect(href).toBeTruthy();

    const presentation = await presentationContext.newPage();
    await presentation.goto(href ?? "");
    await expect(presentation.getByTestId("presentation")).toBeVisible();
    await expect(presentation.getByTestId("present-pin")).toHaveText(pin);
    await expect(presentation.getByTestId("present-session-name")).toHaveText(
      SESSION_NAME,
    );
    await expect(presentation.getByTestId("present-joined")).toContainText(
      "2 joined",
    );
    await expect(presentation.getByTestId("present-qr")).toHaveAttribute(
      "src",
      /^data:image\/png/,
    );
    await presentation.addStyleTag({ content: PRESENTATION_JOIN_LINK_STYLE });
    await expect(presentation).toHaveScreenshot("06-presentation-lobby.png", {
      fullPage: true,
      mask: [
        presentation.getByTestId("present-pin"),
        presentation.locator("p", { hasText: /\/j\?pin=\d{6}/ }),
        presentation.getByTestId("present-qr"),
      ],
    });
  } finally {
    await presentationContext.close();
    await tuanContext.close();
    await maiContext.close();
  }
});

test("host play panel after fixed draws", async ({ page, request }) => {
  await stabiliseHost(page);
  await setupHost(page, request);
  await page.getByRole("button", { name: "Start game" }).click();
  await expect(page.getByTestId("host-panel-play")).toBeVisible();
  await drawPhysical(page, "7");
  await drawPhysical(page, "34");
  await expect(page.getByTestId("current-number")).toHaveText("34");
  await expect(page.getByTestId("drawn-chip")).toHaveText(["7", "34"]);
  await expect(page).toHaveScreenshot("07-host-play.png", { fullPage: true });
});
