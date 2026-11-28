import { expect, test, type Page } from "@playwright/test";

function storedCount(page: Page) {
  return page.locator('[aria-live="polite"]');
}

async function addOne(page: Page, times: number) {
  const button = page.getByRole("button", { name: "Add one" });
  for (let index = 0; index < times; index += 1) {
    await button.click();
  }
}

test("loads the counter from storage and increments it", async ({ page }) => {
  await page.goto("/");

  const count = storedCount(page);
  await expect(count).toHaveText(/^\d+$/);
  await addOne(page, 2);
  await expect(count).toHaveText("2");
});

test("keeps the count after reload", async ({ page }) => {
  await page.goto("/");
  await expect(storedCount(page)).toHaveText(/^\d+$/);

  await addOne(page, 2);
  const count = storedCount(page);
  await expect(count).toHaveText("2");
  await expect(page.getByRole("status")).toHaveText("Saved");

  await page.reload();
  await expect(count).toHaveText("2");
});

test("downloads the counter as JSON", async ({ page }) => {
  await page.goto("/");
  await expect(storedCount(page)).toHaveText(/^\d+$/);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export JSON" }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/\.json$/);
});

test("serves an installable manifest", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");

  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain(
    "application/manifest+json",
  );

  const manifest = await response.json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual([
    "192x192",
    "512x512",
  ]);
});

test("serves an uncached service worker that registers", async ({
  page,
  request,
}) => {
  const response = await request.get("/sw.js");

  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-store");

  await page.goto("/");
  const scope = await page.evaluate(() =>
    navigator.serviceWorker.ready.then((registration) => registration.scope),
  );

  expect(new URL(scope).pathname).toBe("/");
});
