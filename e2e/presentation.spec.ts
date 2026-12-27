import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { captureEvidence } from "./evidence";
import { addTickets, createHost, openHostTab } from "./host-session";
import { visualContext } from "./visual";

const PRESENTATION_VIEWPORT = { width: 1280, height: 800 };
const PRESENTATION_JOIN_LINK_STYLE =
  '[data-testid="present-player-link"] { display: block; width: 22rem; white-space: nowrap; }';
const PRESENTATION_PLAYERS = [
  "Mai",
  "Tuan",
  "Linh",
  "Bao",
  "Ngoc Anh",
  "Phuong",
];

test.use(visualContext());

async function drawPhysical(host: Page, number: string, reveal = true) {
  await host.getByLabel("Physical number").fill(number);
  await host.getByRole("button", { name: "Record", exact: true }).click();
  await expect(host.getByTestId("physical-confirm")).toContainText(number);
  await host.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(host.getByTestId("current-number")).toHaveText(number);
  if (reveal) {
    await host.getByTestId("reveal-button").click();
    await expect(host.getByTestId("reveal-button")).toHaveCount(0);
  }
}

test(
  "the presentation shows the PIN, live numbers and the anonymous result",
  { tag: "@visual" },
  async ({ page, request, browser }, testInfo) => {
    const pin = await createHost(page, request);

    await openHostTab(page, "settings");
    await page.getByTestId("settings-name").fill("Saturday night");
    await page.getByTestId("settings-save").click();
    await openHostTab(page, "general");
    await expect(page.getByTestId("host-session-title")).toHaveText(
      "Saturday night",
    );

    const href = await page
      .getByTestId("presentation-link")
      .getAttribute("href");
    expect(href).toBeTruthy();
    const presentationUrl = new URL(href ?? "");
    const presentationPath = `${presentationUrl.pathname}${presentationUrl.search}`;

    const presentationContext = await browser.newContext(
      visualContext(PRESENTATION_VIEWPORT),
    );
    const presentation = await presentationContext.newPage();
    const playerContexts: BrowserContext[] = [];

    try {
      await presentation.goto(href ?? "");

      await expect(
        presentation.getByTestId("presentation").filter({ visible: true }),
      ).toBeVisible();
      await expect(presentation.getByTestId("present-pin")).toHaveText(pin);
      await expect(presentation.getByTestId("present-session-name")).toHaveText(
        "Saturday night",
      );
      await expect(presentation.getByTestId("present-qr")).toBeVisible();
      await expect(presentation.getByTestId("present-qr")).toHaveAttribute(
        "src",
        /^data:image\/png/,
      );
      await expect(presentation.getByTestId("present-joined")).toContainText(
        "0 joined",
      );
      const playerLink = presentation.getByTestId("present-player-link");
      await expect(playerLink).toHaveAttribute(
        "href",
        new RegExp(`/j\\?pin=${pin}$`),
      );

      const wordCloud = presentation.getByTestId("player-word-cloud");
      for (const [index, name] of PRESENTATION_PLAYERS.entries()) {
        const playerContext = await browser.newContext();
        playerContexts.push(playerContext);
        const player = await playerContext.newPage();
        await player.goto(`/j?pin=${pin}`);
        await player.getByLabel("Nickname").fill(name);
        await player.getByRole("button", { name: "Join", exact: true }).click();
        await expect(player.getByTestId("player-lobby")).toBeVisible();
        await expect(
          player.getByTestId("nickname-form").getByLabel("Nickname"),
        ).toHaveValue(name);
        if (index === 0) {
          await expect(player.getByTestId("lobby")).toHaveCount(0);
          await expect(player.getByTestId("player-session-title")).toHaveText(
            "Saturday night",
          );
          const playerPresentationLink = player.getByTestId(
            "player-presentation-link",
          );
          await expect(playerPresentationLink).toHaveAttribute(
            "href",
            presentationPath,
          );
          await expect(playerPresentationLink).toHaveAttribute(
            "target",
            "_blank",
          );
          await expect(
            presentation.getByTestId("present-joined"),
          ).toContainText("1 joined");
          await expect(wordCloud).toBeVisible();
          await expect(wordCloud.getByTestId("word-cloud-name")).toHaveText([
            name,
          ]);
        }
      }

      await expect(presentation.getByTestId("present-joined")).toContainText(
        `${PRESENTATION_PLAYERS.length} joined`,
      );
      await expect(wordCloud.getByTestId("word-cloud-name")).toHaveText(
        PRESENTATION_PLAYERS,
      );
      await captureEvidence(
        presentation,
        testInfo,
        "07-presentation-lobby.png",
      );
      await presentation.addStyleTag({ content: PRESENTATION_JOIN_LINK_STYLE });
      await expect(presentation).toHaveScreenshot("presentation-lobby.png", {
        fullPage: true,
        mask: [
          presentation.getByTestId("present-pin"),
          playerLink,
          presentation.getByTestId("present-qr"),
        ],
      });

      await addTickets(page, "Mai", 1);
      const maiId = await page
        .getByTestId("player-row")
        .filter({ hasText: "Mai" })
        .getAttribute("data-player-id");
      expect(maiId).toBeTruthy();

      await openHostTab(page, "general");
      await page.getByRole("button", { name: "Start game" }).click();
      await expect(
        page.getByRole("button", { name: "Start game" }),
      ).toHaveCount(0);
      await drawPhysical(page, "7", false);

      await expect(page.getByTestId("reveal-button")).toBeVisible();
      await expect(presentation.getByTestId("drawing")).toBeVisible();
      await expect(presentation.getByTestId("current-number")).toHaveCount(0);
      await expect(presentation.getByTestId("pending-chip")).toHaveText("?");
      await expect(presentation.getByTestId("drawn-chip")).toHaveCount(0);

      const currentCard = presentation.getByTestId("current-card");
      await expect(currentCard).toHaveCSS("text-align", "center");
      const drawingHeight = (await currentCard.boundingBox())?.height ?? 0;
      expect(drawingHeight).toBeGreaterThan(0);

      await page.getByTestId("reveal-button").click();

      await expect(presentation.getByTestId("current-number")).toHaveText("7");
      await expect(presentation.getByTestId("drawing")).toHaveCount(0);
      expect((await currentCard.boundingBox())?.height).toBe(drawingHeight);
      await expect(presentation.getByTestId("present-session-name")).toHaveText(
        "Saturday night",
      );
      await expect(presentation.getByTestId("drawn-chip")).toHaveCount(1);
      await expect(presentation.getByTestId("drawn-chip")).toHaveText("7");
      const header = presentation.locator("header");
      await expect(header.getByTestId("current-card")).toHaveCount(1);
      await expect(presentation.getByTestId("present-stat")).toHaveCount(2);
      const liveStats = header.getByTestId("present-stat");
      await expect(liveStats).toHaveCount(2);
      const almostWinStat = liveStats.filter({ hasText: "Almost win" });
      await expect(almostWinStat).toHaveCount(1);
      const completedRowsStat = liveStats.filter({
        hasText: "Tickets with a completed row",
      });
      await expect(completedRowsStat).toHaveCount(1);
      await expect(header.getByText("Current number")).toHaveCSS(
        "white-space",
        "nowrap",
      );
      const headerBox = await header.boundingBox();
      const currentCardBox = await currentCard.boundingBox();
      const almostWinBox = await almostWinStat.boundingBox();
      const completedRowsBox = await completedRowsStat.boundingBox();
      const statsColumn = liveStats.first().locator("..");
      const statsColumnBox = await statsColumn.boundingBox();
      const columnGap = await statsColumn
        .locator("..")
        .evaluate((element) =>
          Number.parseFloat(getComputedStyle(element).columnGap),
        );
      expect(headerBox).not.toBeNull();
      expect(currentCardBox).not.toBeNull();
      expect(almostWinBox).not.toBeNull();
      expect(completedRowsBox).not.toBeNull();
      expect(statsColumnBox).not.toBeNull();
      if (
        headerBox &&
        currentCardBox &&
        almostWinBox &&
        completedRowsBox &&
        statsColumnBox
      ) {
        const leftSectionStart = headerBox.x;
        const leftSectionEnd = statsColumnBox.x - columnGap;
        const leftSectionCenter = (leftSectionStart + leftSectionEnd) / 2;
        const currentCardCenter = currentCardBox.x + currentCardBox.width / 2;
        expect(
          Math.abs(currentCardCenter - leftSectionCenter),
        ).toBeLessThanOrEqual(1);
        const leftColumnRatio =
          (leftSectionEnd - leftSectionStart) / headerBox.width;
        expect(leftColumnRatio).toBeGreaterThanOrEqual(0.63);
        expect(leftColumnRatio).toBeLessThanOrEqual(0.68);
        expect(almostWinBox.x).toBeGreaterThanOrEqual(
          currentCardBox.x + currentCardBox.width,
        );
        expect(completedRowsBox.x).toBeGreaterThanOrEqual(
          currentCardBox.x + currentCardBox.width,
        );
        expect(almostWinBox.x).toBeGreaterThanOrEqual(statsColumnBox.x - 1);
        expect(almostWinBox.x + almostWinBox.width).toBeLessThanOrEqual(
          statsColumnBox.x + statsColumnBox.width + 1,
        );
        expect(completedRowsBox.x).toBeGreaterThanOrEqual(statsColumnBox.x - 1);
        expect(completedRowsBox.x + completedRowsBox.width).toBeLessThanOrEqual(
          statsColumnBox.x + statsColumnBox.width + 1,
        );
        expect(
          Math.abs(almostWinBox.x - completedRowsBox.x),
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs(almostWinBox.width - completedRowsBox.width),
        ).toBeLessThanOrEqual(1);
        expect(completedRowsBox.y).toBeGreaterThanOrEqual(
          almostWinBox.y + almostWinBox.height,
        );
        const columnRatio = statsColumnBox.width / headerBox.width;
        expect(columnRatio).toBeGreaterThanOrEqual(0.28);
        expect(columnRatio).toBeLessThanOrEqual(0.38);
      }
      await expect(presentation.getByTestId("presentation")).not.toContainText(
        "Tickets in play",
      );
      await expect(page).toHaveScreenshot("host-play.png", { fullPage: true });
      await captureEvidence(page, testInfo, "08-host-play.png");
      await captureEvidence(presentation, testInfo, "14-presentation-play.png");
      await expect(presentation).toHaveScreenshot("presentation-play.png", {
        fullPage: true,
      });

      await presentation.getByRole("button", { name: "VI" }).click();
      await expect(presentation.getByText("Số hiện tại")).toBeVisible();
      await expect(
        presentation.getByRole("heading", { name: "Các số đã rút" }),
      ).toBeVisible();
      await presentation.getByRole("button", { name: "EN" }).click();
      await expect(presentation.getByText("Current number")).toBeVisible();

      await page.getByRole("button", { name: "Pause", exact: true }).click();
      const pausedBadge = header.getByTestId("present-paused");
      await expect(pausedBadge).toHaveText("Game paused");
      const pausedBox = await pausedBadge.boundingBox();
      const pausedCardBox = await currentCard.boundingBox();
      const pausedAlmostBox = await almostWinStat.boundingBox();
      const pausedCompletedBox = await completedRowsStat.boundingBox();
      const pausedHeaderBox = await header.boundingBox();
      expect(pausedBox).not.toBeNull();
      expect(pausedCardBox).not.toBeNull();
      expect(pausedAlmostBox).not.toBeNull();
      expect(pausedCompletedBox).not.toBeNull();
      expect(pausedHeaderBox).not.toBeNull();
      if (
        pausedBox &&
        pausedCardBox &&
        pausedAlmostBox &&
        pausedCompletedBox &&
        pausedHeaderBox
      ) {
        const upperRowBottom = Math.max(
          pausedCardBox.y + pausedCardBox.height,
          pausedAlmostBox.y + pausedAlmostBox.height,
          pausedCompletedBox.y + pausedCompletedBox.height,
        );
        expect(pausedBox.y).toBeGreaterThanOrEqual(upperRowBottom);
        const headerCenter = pausedHeaderBox.x + pausedHeaderBox.width / 2;
        const badgeCenter = pausedBox.x + pausedBox.width / 2;
        expect(Math.abs(badgeCenter - headerCenter)).toBeLessThanOrEqual(1);
      }
      await page.getByRole("button", { name: "Resume", exact: true }).click();
      await expect(pausedBadge).toHaveCount(0);

      const body = presentation.locator("body");
      await expect(body).not.toContainText("Mai");
      await expect(body).not.toContainText(maiId ?? "");
      await expect(body).not.toContainText("player=");
      await expect(
        presentation.getByRole("button", { name: "Draw", exact: true }),
      ).toHaveCount(0);
      await expect(
        presentation.getByRole("button", { name: "Start game", exact: true }),
      ).toHaveCount(0);
      await expect(
        presentation.getByRole("button", { name: "End game", exact: true }),
      ).toHaveCount(0);

      await page.getByRole("button", { name: "End game" }).click();
      await expect(page.getByTestId("end-game-confirm")).toBeVisible();
      await page.getByRole("button", { name: "Confirm", exact: true }).click();

      await expect(
        presentation.getByText("The game ended in a draw"),
      ).toBeVisible();
      await expect(presentation.getByTestId("present-session-name")).toHaveText(
        "Saturday night",
      );
      await expect(presentation.getByTestId("present-stat")).toHaveCount(3);
      await expect(
        presentation
          .getByTestId("present-stat")
          .filter({ hasText: "Tickets in play" }),
      ).toContainText("1");
    } finally {
      await presentationContext.close();
      await Promise.all(playerContexts.map((context) => context.close()));
    }
  },
);

test("fits the presentation on a phone and centers the drawn number", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const href = await page.getByTestId("presentation-link").getAttribute("href");

  const presentationContext = await browser.newContext(
    visualContext({ width: 390, height: 844 }),
  );
  const presentation = await presentationContext.newPage();
  const horizontalOverflow = () =>
    presentation.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );

  try {
    await presentation.goto(href ?? "");
    await expect(presentation.getByTestId("present-pin")).toHaveText(pin);
    await expect(presentation.getByTestId("present-qr")).toBeVisible();
    expect(await horizontalOverflow()).toBeLessThanOrEqual(0);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await drawPhysical(page, "42");

    await expect(presentation.getByTestId("current-number")).toHaveText("42");
    expect(await horizontalOverflow()).toBeLessThanOrEqual(0);

    const viewport = presentation.viewportSize();
    const numberBox = await presentation
      .getByTestId("current-number")
      .boundingBox();
    expect(numberBox).not.toBeNull();
    if (viewport && numberBox) {
      const center = numberBox.x + numberBox.width / 2;
      expect(Math.abs(center - viewport.width / 2)).toBeLessThanOrEqual(1);
    }

    const mobileHeader = presentation.locator("header");
    await expect(presentation.getByTestId("present-stat")).toHaveCount(2);
    const mobileStats = mobileHeader.getByTestId("present-stat");
    await expect(mobileStats).toHaveCount(2);
    const mobileCard = mobileHeader.getByTestId("current-card");
    const mobileCardBox = await mobileCard.boundingBox();
    const firstStatBox = await mobileStats.nth(0).boundingBox();
    const secondStatBox = await mobileStats.nth(1).boundingBox();
    expect(mobileCardBox).not.toBeNull();
    expect(firstStatBox).not.toBeNull();
    expect(secondStatBox).not.toBeNull();
    if (viewport && mobileCardBox && firstStatBox && secondStatBox) {
      expect(firstStatBox.y).toBeGreaterThanOrEqual(
        mobileCardBox.y + mobileCardBox.height,
      );
      expect(secondStatBox.y).toBeGreaterThanOrEqual(
        mobileCardBox.y + mobileCardBox.height,
      );
      expect(Math.abs(firstStatBox.y - secondStatBox.y)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(firstStatBox.height - secondStatBox.height),
      ).toBeLessThanOrEqual(1);
      expect(firstStatBox.x + firstStatBox.width).toBeLessThanOrEqual(
        secondStatBox.x,
      );
      for (const box of [firstStatBox, secondStatBox]) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      }
    }

    await page.getByRole("button", { name: "End game" }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(
      presentation.getByText("The game ended in a draw"),
    ).toBeVisible();
    expect(await horizontalOverflow()).toBeLessThanOrEqual(0);
  } finally {
    await presentationContext.close();
  }
});

test("plays a different reveal sound on each draw", async ({
  page,
  request,
  browser,
}) => {
  const sounds = [
    "/sounds/sparkle.mp3",
    "/sounds/siren.mp3",
    "/sounds/ticking-clock.mp3",
    "/sounds/level-up.mp3",
    "/sounds/glitch.mp3",
    "/sounds/heartbeat.mp3",
  ];
  for (const sound of sounds) {
    const response = await request.get(sound);
    expect(response.ok()).toBe(true);
  }

  await createHost(page, request);
  const href = await page.getByTestId("presentation-link").getAttribute("href");
  const presentationContext = await browser.newContext();
  const presentation = await presentationContext.newPage();
  const playedSounds = () =>
    presentation.evaluate(
      () =>
        (window as unknown as { __playedSounds: string[] }).__playedSounds ??
        [],
    );

  await presentation.addInitScript(() => {
    const played: string[] = [];
    (window as unknown as { __playedSounds: string[] }).__playedSounds = played;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      played.push(new URL(this.currentSrc || this.src, location.href).pathname);
      return play.call(this);
    };
  });

  try {
    await presentation.goto(href ?? "");
    await expect(
      presentation.getByTestId("presentation").filter({ visible: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Start game" }).click();
    await drawPhysical(page, "7", false);
    await expect.poll(playedSounds).toHaveLength(1);
    const first = (await playedSounds())[0];
    expect(sounds).toContain(first);

    await page.getByTestId("reveal-button").click();
    await expect(page.getByTestId("reveal-button")).toHaveCount(0);
    await drawPhysical(page, "8", false);
    await expect.poll(playedSounds).toHaveLength(2);
    const second = (await playedSounds())[1];
    expect(sounds).toContain(second);
    expect(second).not.toBe(first);
  } finally {
    await presentationContext.close();
  }
});

test("shows the first digit and spins the rest until reveal", async ({
  page,
  request,
  browser,
}) => {
  await createHost(page, request);

  const href = await page.getByTestId("presentation-link").getAttribute("href");
  const presentationContext = await browser.newContext();
  const presentation = await presentationContext.newPage();

  try {
    await presentation.goto(href ?? "");
    await expect(
      presentation.getByTestId("presentation").filter({ visible: true }),
    ).toBeVisible();

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await drawPhysical(page, "42", false);

    const drawing = presentation.getByTestId("drawing");
    await expect(drawing).toHaveText(/^4\d$/);
    const initial = await drawing.textContent();
    await expect.poll(() => drawing.textContent()).not.toBe(initial);
    await expect(drawing).toHaveText(/^4\d$/);

    await page.getByTestId("reveal-button").click();
    await expect(presentation.getByTestId("current-number")).toHaveText("42");
    await expect(drawing).toHaveCount(0);
  } finally {
    await presentationContext.close();
  }
});

test("pads a single-digit draw with a leading zero and spins until reveal", async ({
  page,
  request,
  browser,
}) => {
  await createHost(page, request);

  const href = await page.getByTestId("presentation-link").getAttribute("href");
  const presentationContext = await browser.newContext();
  const presentation = await presentationContext.newPage();

  try {
    await presentation.goto(href ?? "");
    await expect(
      presentation.getByTestId("presentation").filter({ visible: true }),
    ).toBeVisible();

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await drawPhysical(page, "7", false);

    const drawing = presentation.getByTestId("drawing");
    await expect(drawing).toHaveText(/^0\d$/);
    const initial = await drawing.textContent();
    await expect.poll(() => drawing.textContent()).not.toBe(initial);
    await expect(drawing).toHaveText(/^0\d$/);

    await page.getByTestId("reveal-button").click();
    await expect(presentation.getByTestId("current-number")).toHaveText("7");
    await expect(drawing).toHaveCount(0);
  } finally {
    await presentationContext.close();
  }
});

test("sorts drawn numbers ascending on the presentation", async ({
  page,
  request,
  browser,
}) => {
  await createHost(page, request);

  const href = await page.getByTestId("presentation-link").getAttribute("href");
  const presentationContext = await browser.newContext();
  const presentation = await presentationContext.newPage();

  try {
    await presentation.goto(href ?? "");
    await expect(
      presentation.getByTestId("presentation").filter({ visible: true }),
    ).toBeVisible();

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await drawPhysical(page, "42");
    await drawPhysical(page, "7");
    await drawPhysical(page, "15");

    await expect(presentation.getByTestId("drawn-chip")).toHaveText([
      "7",
      "15",
      "42",
    ]);
    await expect(
      presentation.locator('[data-testid="drawn-chip"][data-latest="true"]'),
    ).toHaveText("15");
  } finally {
    await presentationContext.close();
  }
});

test("reveals automatically after five seconds when the button is off", async ({
  page,
  request,
  browser,
}) => {
  await createHost(page, request);

  await openHostTab(page, "settings");
  await page.getByTestId("settings-reveal").uncheck();
  await page.getByTestId("settings-save").click();
  await openHostTab(page, "general");

  const href = await page.getByTestId("presentation-link").getAttribute("href");
  const presentationContext = await browser.newContext();
  const presentation = await presentationContext.newPage();

  try {
    await presentation.goto(href ?? "");
    await expect(
      presentation.getByTestId("presentation").filter({ visible: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Start game" }).click();
    await page.getByLabel("Physical number").fill("7");
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await expect(page.getByTestId("physical-confirm")).toContainText("7");
    await page.getByRole("button", { name: "Confirm", exact: true }).click();

    await expect(page.getByTestId("auto-reveal")).toBeVisible();
    await expect(presentation.getByTestId("drawing")).toBeVisible();
    await expect(presentation.getByTestId("current-number")).toHaveText("7", {
      timeout: 8000,
    });
  } finally {
    await presentationContext.close();
  }
});
