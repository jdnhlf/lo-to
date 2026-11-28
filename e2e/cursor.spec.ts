import { expect, test } from "@playwright/test";

test("buttons show a pointer cursor", async ({ page }) => {
  await page.goto("/join");

  const join = page.getByRole("button", { name: "Join", exact: true });
  await expect(join).toBeVisible();
  expect(
    await join.evaluate((element) => getComputedStyle(element).cursor),
  ).toBe("pointer");
});
