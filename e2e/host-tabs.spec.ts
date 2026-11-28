import { expect, test } from "@playwright/test";
import { createHost, openHostTab, type HostTab } from "./host-session";

const TABS: HostTab[] = ["general", "participants", "tickets", "settings"];

test("each host tab has its own URL, panel and active state", async ({
  page,
  request,
}) => {
  const pin = await createHost(page, request);
  const credential = page.url().split("/host/")[1] ?? "";
  expect(credential).toBeTruthy();

  for (const tab of TABS) {
    await page.goto(`/host/${credential}/${tab}`);
    await expect(page.getByTestId(`host-panel-${tab}`)).toBeVisible();
    await expect(page.getByTestId(`host-tab-${tab}`)).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.locator('[data-testid^="host-tab-"][aria-current="page"]'),
    ).toHaveCount(1);
  }

  await page.goto(`/host/${credential}`);
  await expect(page.getByTestId("host-panel-general")).toBeVisible();
  await expect(page.getByTestId("host-tab-general")).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.goto(`/host/${credential}/tickets`);
  await page.reload();
  await expect(page.getByTestId("host-panel-tickets")).toBeVisible();
  await expect(page.getByTestId("host-tab-tickets")).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.goto(`/host/${credential}/unknown`);
  await expect(page.getByTestId("host-panel-general")).toBeVisible();
  await expect(page.getByTestId("host-tab-general")).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.goto(`/host/${credential}/general`);
  await expect(page.getByTestId("pin-display")).toHaveText(pin);
  await expect(page.getByTestId("settings-panel")).toHaveCount(0);

  await openHostTab(page, "settings");
  await expect(page.getByTestId("settings-panel")).toBeVisible();
  await expect(page.getByTestId("pin-display")).toHaveCount(0);
});
