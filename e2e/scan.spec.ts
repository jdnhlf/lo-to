import { expect, test } from "@playwright/test";
import { createHost } from "./host-session";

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

test("opens the in-app QR scanner from the player lobby", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);
  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await player.goto(`/join?pin=${pin}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("lobby")).toContainText("Mai");

    const scanButton = player.getByRole("button", {
      name: "Scan QR",
      exact: true,
    });
    await expect(scanButton).toBeVisible();
    await scanButton.click();

    const dialog = player.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Scan a QR code" }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
  } finally {
    await context.close();
  }
});
