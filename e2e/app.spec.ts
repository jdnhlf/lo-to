import { expect, test } from "@playwright/test";
import { captureEvidence } from "./evidence";
import { visualContext } from "./visual";

test.use(visualContext());

test.describe("home in Vietnamese", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("home renders the game in Vietnamese", async ({ page }) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Lô tô hội chợ Việt Nam, chơi trực tiếp cùng bạn bè",
    );
  });
});

test(
  "home renders the game in English",
  { tag: "@visual" },
  async ({ page }, testInfo) => {
    const response = await page.goto("/");

    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Vietnamese fairground bingo, played live with friends",
    );
    await expect(page).toHaveScreenshot("home.png", { fullPage: true });
    await captureEvidence(page, testInfo, "01-home.png");
  },
);
