import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("home renders the game in Vietnamese", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Lô tô hội chợ Việt Nam, chơi trực tiếp cùng bạn bè",
  );
});
