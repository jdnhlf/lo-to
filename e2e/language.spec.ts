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

test("claim link and connected player follow live host language changes", async ({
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

  const playerContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const playerPage = await playerContext.newPage();
  await playerPage.goto(`/j?pin=${pinValue}`);
  await playerPage.getByLabel("Nickname").fill("Mai");
  await playerPage.getByRole("button", { name: "Vào", exact: true }).click();
  await expect(playerPage.getByTestId("player-lobby")).toBeVisible();
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "vi");

  await openHostTab(page, "settings");
  await page.getByTestId("settings-language").selectOption("en");
  await page.getByTestId("settings-save").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "en");
  await playerContext.close();

  await openHostTab(page, "tickets");
  await page.getByLabel("How many sets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  const row = page.getByTestId("ticket-row").first();
  await expect(row).toBeVisible();
  const ticketToken = await row.getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const claimContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const claimPage = await claimContext.newPage();
  await claimPage.goto(`/t/${ticketToken}`);
  await claimPage.getByLabel("Nickname").fill("Tuan");
  await claimPage.getByRole("button", { name: "Vào", exact: true }).click();
  await expect(claimPage.getByTestId("ticket-preview")).toContainText(
    "Claim this ticket?",
  );
  await expect(claimPage.locator("html")).toHaveAttribute("lang", "en");
  await claimContext.close();
});

test("leaving a session page restores the Vietnamese default", async ({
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
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  const playerContext = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const playerPage = await playerContext.newPage();
  await playerPage.goto("/");
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "vi");
  await playerPage.getByRole("link", { name: "Vào chơi" }).click();
  await expect(playerPage).toHaveURL("/j");
  await playerPage.getByLabel("Mã PIN").fill(pinValue);
  await playerPage.getByLabel("Nickname").fill("Mai");
  await playerPage.getByRole("button", { name: "Vào", exact: true }).click();
  await expect(playerPage.getByTestId("player-lobby")).toBeVisible();
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "en");

  await playerPage.goBack();
  await expect(playerPage).toHaveURL("/");
  await expect(playerPage.locator("html")).toHaveAttribute("lang", "vi");
  await expect(playerPage.getByRole("heading", { level: 1 })).toHaveText(
    "Lô tô hội chợ Việt Nam, chơi trực tiếp cùng bạn bè",
  );
  await playerContext.close();
});
