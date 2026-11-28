import { expect, test } from "@playwright/test";

test("opens and closes the in-app QR scanner from the join form", async ({
  page,
}) => {
  await page.goto("/join");

  const scanButton = page.getByRole("button", {
    name: "Scan QR",
    exact: true,
  });
  await expect(scanButton).toBeVisible();
  await scanButton.click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Scan a QR code" }),
  ).toBeVisible();

  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
});
