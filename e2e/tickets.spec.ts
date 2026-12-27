import { expect, test } from "@playwright/test";
import { captureEvidence } from "./evidence";
import {
  assignTickets,
  createHost,
  joinAndAssign,
  joinPlayer,
  openHostTab,
} from "./host-session";
import { PHONE_VIEWPORT, visualContext } from "./visual";

test.use(visualContext());

test(
  "assigns tickets to players from the tickets tab",
  { tag: "@visual" },
  async ({ page, request, browser }, testInfo) => {
    const pin = await createHost(page, request);
    const maiContext = await browser.newContext();
    const tuanContext = await browser.newContext();
    const mai = await maiContext.newPage();
    const tuan = await tuanContext.newPage();

    try {
      await joinPlayer(mai, pin, "Mai");
      await joinPlayer(tuan, pin, "Tuan");
      await assignTickets(page, "Mai", 2);
      await assignTickets(page, "Tuan", 1);

      const rows = page.getByTestId("player-row");
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: "Mai" })).toContainText("2 tickets");
      await expect(rows.filter({ hasText: "Tuan" })).toContainText("1 ticket");

      await expect(page).toHaveScreenshot("ticket-desk.png", {
        fullPage: true,
      });
      await captureEvidence(page, testInfo, "05-ticket-desk.png");
    } finally {
      await maiContext.close();
      await tuanContext.close();
    }
  },
);

test(
  "shows three fixed sections on a new ticket without a grids control",
  { tag: "@visual" },
  async ({ page, request, browser }, testInfo) => {
    const pin = await createHost(page, request, "Chu Nha", "");
    await openHostTab(page, "settings");
    await expect(page.getByTestId("settings-grids-per-ticket")).toHaveCount(0);
    await expect(page.getByLabel("Grids per ticket")).toHaveCount(0);

    const context = await browser.newContext({
      ...visualContext(PHONE_VIEWPORT),
      storageState: {
        cookies: [],
        origins: [
          {
            origin: "http://127.0.0.1:3000",
            localStorage: [{ name: "loto:language", value: "en" }],
          },
        ],
      },
    });
    const player = await context.newPage();

    try {
      await joinAndAssign(page, player, pin, "Mai", 1);
      const myTickets = player.getByTestId("my-tickets");
      await expect(myTickets.locator("li")).toHaveCount(1);
      await expect(myTickets.getByTestId("ticket-grid")).toHaveCount(3);
      for (let index = 0; index < 3; index += 1) {
        const section = myTickets.getByTestId("ticket-grid").nth(index);
        await expect(section).toHaveCSS("border-top-width", "2px");
        await expect(section).toHaveCSS("border-top-style", "dashed");
      }
      await expect(myTickets.getByTestId("ticket-divider")).toHaveCount(0);
      await expect(myTickets.getByTestId("ticket-number")).toHaveCount(45);
      await expect(
        page.getByTestId("player-row").filter({ hasText: "Mai" }),
      ).toContainText("1 ticket");

      await captureEvidence(player, testInfo, "06-player-tickets.png");
      await player.addStyleTag({
        content: '[data-testid="ticket-number"] { color: transparent; }',
      });
      await expect(player).toHaveScreenshot("player-tickets.png", {
        fullPage: true,
        mask: [player.getByTestId("player-qr")],
      });
    } finally {
      await context.close();
    }
  },
);
