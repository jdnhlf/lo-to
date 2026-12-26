import { expect, test } from "@playwright/test";
import { issueCredential, openHostTab } from "./host-session";

test.use({ storageState: { cookies: [], origins: [] } });

test("host sets the default language for players and the presentation screen", async ({
  browser,
  page,
  request,
}) => {
  const credential = await issueCredential(request);
  await page.goto(`/h/${credential}`);
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");

  await page.getByLabel("Nickname").fill("Chu Nha");
  await page.getByRole("button", { name: "Tạo phòng" }).click();
  const pin = page.getByTestId("pin-display");
  await expect(pin).toHaveText(/^\d{6}$/);
  const pinValue = (await pin.textContent()) ?? "";
  const presentationHref = await page
    .getByTestId("presentation-link")
    .getAttribute("href");

  await openHostTab(page, "settings");
  await expect(page.getByTestId("settings-language")).toHaveValue("vi");
  await page.getByTestId("settings-language").selectOption("en");
  await page.getByTestId("settings-save").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  const playerContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const playerPage = await playerContext.newPage();
  await playerPage.goto(`/j?pin=${pinValue}`);
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "vi");
  await playerPage.getByLabel("Nickname").fill("Mai");
  await playerPage.getByRole("button", { name: "Vào", exact: true }).click();
  await expect(playerPage.getByTestId("player-lobby")).toBeVisible();
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "en");
  await playerContext.close();

  const presentationContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const presentationPage = await presentationContext.newPage();
  await presentationPage.goto(presentationHref ?? "");
  await expect(presentationPage.getByTestId("present-pin")).toBeVisible();
  await expect(presentationPage.locator("html")).toHaveAttribute("lang", "en");
  await presentationContext.close();
});

test("device language overrides the host default", async ({
  browser,
  page,
  request,
}) => {
  const credential = await issueCredential(request);
  await page.goto(`/h/${credential}`);
  await page.getByLabel("Nickname").fill("Chu Nha");
  await page.getByRole("button", { name: "Tạo phòng" }).click();
  const pin = page.getByTestId("pin-display");
  await expect(pin).toHaveText(/^\d{6}$/);
  const pinValue = (await pin.textContent()) ?? "";

  await openHostTab(page, "settings");
  await page.getByTestId("settings-language").selectOption("en");
  await page.getByTestId("settings-save").click();

  const playerContext = await browser.newContext({
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:3000",
          localStorage: [{ name: "loto:language", value: "vi" }],
        },
      ],
    },
  });
  const playerPage = await playerContext.newPage();
  await playerPage.goto(`/j?pin=${pinValue}`);
  await playerPage.getByLabel("Nickname").fill("Mai");
  await playerPage.getByRole("button", { name: "Vào", exact: true }).click();
  await expect(playerPage.getByTestId("player-lobby")).toBeVisible();
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "vi");
  await playerContext.close();
});
