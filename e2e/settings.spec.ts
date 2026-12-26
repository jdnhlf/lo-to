import { expect, test } from "@playwright/test";
import { createHost, openHostTab } from "./host-session";

test("saves every host setting and keeps them after a reload", async ({
  page,
  request,
}) => {
  await createHost(page, request);

  await openHostTab(page, "settings");
  await page.getByTestId("settings-name").fill("Saturday night");
  await expect(page.getByTestId("settings-range")).toHaveCount(0);
  await page.getByTestId("settings-language").selectOption("en");
  await page.getByTestId("settings-max-tickets").fill("4");
  await page.getByTestId("settings-set-size").selectOption("3");
  await page.getByTestId("settings-penalty").selectOption("sit-out");
  await page.getByTestId("settings-penalty-draws").fill("5");
  await page.getByTestId("settings-cohost-play").check();
  await page.getByTestId("settings-reveal").uncheck();
  await page.getByTestId("settings-save").click();

  await page.reload();

  await expect(page.getByTestId("settings-name")).toHaveValue("Saturday night");
  await expect(page.getByTestId("settings-range")).toHaveCount(0);
  await expect(page.getByTestId("settings-language")).toHaveValue("en");
  await expect(page.getByTestId("settings-max-tickets")).toHaveValue("4");
  await expect(page.getByTestId("settings-set-size")).toHaveValue("3");
  await expect(page.getByTestId("settings-penalty")).toHaveValue("sit-out");
  await expect(page.getByTestId("settings-penalty-draws")).toHaveValue("5");
  await expect(page.getByTestId("settings-cohost-play")).toBeChecked();
  await expect(page.getByTestId("settings-reveal")).not.toBeChecked();

  await openHostTab(page, "general");
  await page.getByRole("button", { name: "Start game" }).click();
  await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(0);

  await openHostTab(page, "settings");
  await expect(page.getByTestId("settings-draw-mode")).toHaveCount(0);

  await openHostTab(page, "play");
  await expect(
    page.getByRole("button", { name: "Draw", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Physical number")).toBeVisible();
});
