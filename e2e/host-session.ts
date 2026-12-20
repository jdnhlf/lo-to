import { expect, type APIRequestContext, type Page } from "@playwright/test";

const WORKER_URL = "http://127.0.0.1:8787";
const ADMIN_HEADERS = { authorization: "Bearer test-admin" };

export type HostTab =
  "general" | "play" | "participants" | "tickets" | "settings";

export async function issueCredential(
  request: APIRequestContext,
): Promise<string> {
  const response = await request.post(`${WORKER_URL}/admin/credentials`, {
    headers: ADMIN_HEADERS,
    data: { action: "issue" },
  });

  expect(response.status()).toBe(201);
  const body = (await response.json()) as { token: string };
  return body.token;
}

export async function createHost(
  page: Page,
  request: APIRequestContext,
  name = "Chu Nha",
): Promise<string> {
  const credential = await issueCredential(request);

  await page.goto(`/h/${credential}`);
  await page.getByLabel("Nickname").fill(name);
  await page.getByRole("button", { name: "Create session" }).click();

  const pin = page.getByTestId("pin-display");
  await expect(pin).toHaveText(/^\d{6}$/);

  return (await pin.textContent()) ?? "";
}

export async function openHostTab(page: Page, tab: HostTab): Promise<void> {
  await page.getByTestId(`host-tab-${tab}`).click();
  await expect(page.getByTestId(`host-panel-${tab}`)).toBeVisible();
}

export async function joinPlayer(
  page: Page,
  pin: string,
  nickname: string,
): Promise<void> {
  await page.goto(`/j?pin=${pin}`);
  await page.getByLabel("Nickname").fill(nickname);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(page.getByTestId("lobby")).toContainText(nickname);
}

export async function drawPhysical(page: Page, number: string): Promise<void> {
  await page.getByLabel("Physical number").fill(number);
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByTestId("physical-confirm")).toContainText(number);
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByTestId("current-number")).toHaveText(number);
  await page.getByTestId("reveal-button").click();
  await expect(page.getByTestId("reveal-button")).toHaveCount(0);
}

export async function claimFromLink(
  page: Page,
  token: string,
  nickname: string,
): Promise<void> {
  await page.goto(`/t/${token}`);
  await page.getByLabel("Nickname").fill(nickname);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await page.getByTestId("claim-button").click();
  await expect(page).toHaveURL(/\/j\?pin=\d{6}$/);
  await expect(page.getByTestId("my-tickets")).toBeVisible();
}
