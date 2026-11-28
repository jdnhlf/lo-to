import { expect, test, type Page } from "@playwright/test";

function rootFontSize(page: Page) {
  return page.evaluate(
    () => getComputedStyle(document.documentElement).fontSize,
  );
}

test("uses large text by default with no toggle", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("button", { name: "Large text" })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-large-text");
  expect(await rootFontSize(page)).toBe("20px");

  await page.reload();
  await expect(page.getByRole("button", { name: "Large text" })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-large-text");
  expect(await rootFontSize(page)).toBe("20px");
});

test("switches the join page to Vietnamese", async ({ page }) => {
  await page.goto("/join");

  await page.getByRole("button", { name: "VI", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
});
