import { expect, test } from "@playwright/test";
import { createHost } from "./host-session";

test("saves the host settings, keeps them after a reload and auto-draws", async ({
  page,
  request,
}) => {
  await createHost(page, request);

  await page.getByTestId("settings-name").fill("Saturday night");
  await page.getByTestId("settings-range").fill("60");
  await page.getByTestId("settings-draw-mode").selectOption("physical");
  await page.getByTestId("settings-pace").selectOption("fast");
  await page.getByTestId("settings-max-tickets").fill("4");
  await page.getByTestId("settings-penalty").selectOption("sit-out");
  await page.getByTestId("settings-penalty-draws").fill("5");
  await page.getByTestId("settings-cohost-play").check();
  await page.getByTestId("settings-save").click();

  await page.reload();

  await expect(page.getByTestId("settings-name")).toHaveValue("Saturday night");
  await expect(page.getByTestId("settings-range")).toHaveValue("60");
  await expect(page.getByTestId("settings-draw-mode")).toHaveValue("physical");
  await expect(page.getByTestId("settings-pace")).toHaveValue("fast");
  await expect(page.getByTestId("settings-max-tickets")).toHaveValue("4");
  await expect(page.getByTestId("settings-penalty")).toHaveValue("sit-out");
  await expect(page.getByTestId("settings-penalty-draws")).toHaveValue("5");
  await expect(page.getByTestId("settings-cohost-play")).toBeChecked();

  await page.getByTestId("settings-draw-mode").selectOption("game");
  await page.getByTestId("settings-auto-draw").check();
  await page.getByTestId("settings-save").click();

  await page.getByRole("button", { name: "Start game" }).click();
  await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(0);

  await expect(page.getByTestId("auto-draw-note")).toHaveText(
    "Auto-draw is on at Fast pace.",
  );
  await expect(page.getByTestId("current-number")).toHaveText(/^\d+$/, {
    timeout: 20_000,
  });
});
