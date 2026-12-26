import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
} from "@playwright/test";
import { captureEvidence } from "./evidence";
import { createHost, openHostTab } from "./host-session";
import { PHONE_VIEWPORT, visualContext } from "./visual";

const HOST_JOIN_LINK_STYLE =
  'a[href*="/j?pin="] { display: block; width: 16rem; white-space: nowrap; }';

test.use(visualContext());

async function joinPlayer(page: Page, pin: string, nickname: string) {
  await page.goto(`/j?pin=${pin}`);
  await page.getByLabel("Nickname").fill(nickname);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(page.getByTestId("player-lobby")).toBeVisible();
  await expect(
    page.getByTestId("nickname-form").getByLabel("Nickname"),
  ).toHaveValue(nickname);
}

async function newPlayerPage(
  browser: Browser,
  options?: BrowserContextOptions,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext(options);
  return { context, page: await context.newPage() };
}

test(
  "creates a session from an owner credential and shows the host lobby",
  { tag: "@visual" },
  async ({ page, request }, testInfo) => {
    const pin = await createHost(page, request, "Chu Nha");

    expect(pin).toMatch(/^\d{6}$/);
    await expect(page.getByTestId("pin-display")).toHaveText(pin);
    await expect(page.getByTestId("presentation-link")).toHaveAttribute(
      "target",
      "_blank",
    );
    await expect(page.getByTestId("host-join-qr")).toHaveAttribute(
      "src",
      /^data:image\/png/,
    );
    await page.addStyleTag({ content: HOST_JOIN_LINK_STYLE });
    await expect(page).toHaveScreenshot("host-lobby.png", {
      fullPage: true,
      mask: [
        page.getByTestId("pin-display"),
        page.locator('a[href*="/j?pin="]'),
        page.getByTestId("host-join-qr"),
      ],
    });
    await captureEvidence(page, testInfo, "02-host-lobby.png");

    await openHostTab(page, "participants");
    await expect(page.getByTestId("lobby")).toContainText("Host");
    await expect(page.getByTestId("lobby")).toContainText("Connected");
  },
);

test(
  "rejects a duplicate nickname case-insensitively",
  { tag: "@visual" },
  async ({ page, request, browser }, testInfo) => {
    const pin = await createHost(page, request);

    const first = await newPlayerPage(browser);
    const second = await newPlayerPage(browser);

    try {
      await joinPlayer(first.page, pin, "Mai");

      await second.page.goto(`/j?pin=${pin}`);
      await second.page.getByLabel("Nickname").fill("mAI");
      await second.page
        .getByRole("button", { name: "Join", exact: true })
        .click();

      await expect(second.page.getByTestId("error-message")).toHaveText(
        "That nickname is taken. Try another.",
      );

      await second.page.getByLabel("Nickname").fill("Tuan");
      await second.page
        .getByRole("button", { name: "Join", exact: true })
        .click();
      await expect(second.page.getByTestId("player-lobby")).toBeVisible();
      await expect(
        second.page.getByTestId("nickname-form").getByLabel("Nickname"),
      ).toHaveValue("Tuan");
      await expect(second.page.getByTestId("lobby")).toHaveCount(0);

      await openHostTab(page, "participants");
      const lobby = page.getByTestId("lobby");
      await expect(lobby).toContainText("Mai");
      await expect(lobby).toContainText("Tuan");
      await expect(lobby.getByTestId("player-row")).toHaveCount(3);
      await expect(page).toHaveScreenshot("host-participants.png", {
        fullPage: true,
      });
      await captureEvidence(page, testInfo, "03-host-participants.png");
    } finally {
      await first.context.close();
      await second.context.close();
    }
  },
);

test("shows the presentation link on the join screen before joining", async ({
  page,
  request,
}, testInfo) => {
  const pin = await createHost(page, request);
  const hostPresentationHref = await page
    .getByTestId("presentation-link")
    .getAttribute("href");
  const hostPresentationUrl = new URL(hostPresentationHref ?? "");
  const presentationPath = `${hostPresentationUrl.pathname}${hostPresentationUrl.search}`;

  await page.goto("/j");
  const presentationLink = page.getByTestId("player-presentation-link");
  await expect(presentationLink).toHaveCount(0);

  await page.getByLabel("PIN").fill(pin);
  await expect(presentationLink).toHaveAttribute("href", presentationPath);
  await expect(presentationLink).toHaveAttribute("target", "_blank");

  await page.setViewportSize(PHONE_VIEWPORT);
  await page.goto(`/j?pin=${pin}`);
  await expect(presentationLink).toHaveAttribute("href", presentationPath);
  await captureEvidence(page, testInfo, "13-join-screen.png");
});

test(
  "keeps a player's nickname and seat after reload",
  { tag: "@visual" },
  async ({ page, request, browser }, testInfo) => {
    const pin = await createHost(page, request, "Chu Nha", "");
    const player = await newPlayerPage(browser, visualContext(PHONE_VIEWPORT));

    try {
      await player.page.goto("/j");
      await player.page.getByLabel("PIN").fill(pin);
      await player.page.getByLabel("Nickname").fill("Mai");
      await player.page
        .getByRole("button", { name: "Join", exact: true })
        .click();

      await expect(player.page.getByTestId("player-lobby")).toBeVisible();
      await expect(
        player.page.getByTestId("nickname-form").getByLabel("Nickname"),
      ).toHaveValue("Mai");
      await expect(player.page.getByTestId("lobby")).toHaveCount(0);
      const presentationLink = player.page.getByRole("link", {
        name: "Presentation screen",
      });
      await expect(presentationLink).toHaveAttribute(
        "href",
        /^\/p\?pin=\d{6}$/,
      );
      await expect(presentationLink).toHaveAttribute("target", "_blank");
      await expect(player.page).toHaveURL(`/j?pin=${pin}`);
      await expect(player.page.getByTestId("player-session-title")).toHaveText(
        "In the session",
      );

      await openHostTab(page, "settings");
      await page.getByTestId("settings-name").fill("Saturday night");
      await page.getByTestId("settings-save").click();
      await expect(player.page.getByTestId("player-session-title")).toHaveText(
        "Saturday night",
      );
      await expect(player.page).toHaveScreenshot("player-lobby.png", {
        fullPage: true,
      });
      await captureEvidence(player.page, testInfo, "04-player-lobby.png");

      await openHostTab(page, "participants");
      const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
      const playerId = await row.getAttribute("data-player-id");

      await player.page.reload();

      await expect(player.page.getByTestId("player-lobby")).toBeVisible();
      await expect(
        player.page.getByTestId("nickname-form").getByLabel("Nickname"),
      ).toHaveValue("Mai");
      await expect(player.page.getByLabel("PIN")).toHaveCount(0);
      await expect(page.getByTestId("player-row")).toHaveCount(2);
      await expect(
        page.getByTestId("player-row").filter({ hasText: "Mai" }),
      ).toHaveAttribute("data-player-id", playerId ?? "");
    } finally {
      await player.context.close();
    }
  },
);
