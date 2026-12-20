import { expect, test } from "@playwright/test";

test("home renders the game", async ({ page }) => {
  const response = await page.goto("/");

  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Vietnamese fairground bingo, played live with friends",
  );
});
