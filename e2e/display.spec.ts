import { expect, test } from "@playwright/test";

test("toggles large text and keeps it after reload", async ({ page }) => {
  await page.goto("/");

  const toggle = page.getByRole("button", { name: "Large text" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-large-text", "true");
  await expect
    .poll(() =>
      page.evaluate(() => getComputedStyle(document.documentElement).fontSize),
    )
    .toBe("20px");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-large-text", "true");
  expect(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).fontSize,
    ),
  ).toBe("20px");
  await expect(
    page.getByRole("button", { name: "Large text" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("switches the join page to Vietnamese", async ({ page }) => {
  await page.goto("/join");

  await expect(page.getByRole("button", { name: "Large text" })).toBeVisible();
  await page.getByRole("button", { name: "VI", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
});
