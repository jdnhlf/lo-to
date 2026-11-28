import { expect, type APIRequestContext, type Page } from "@playwright/test";

const WORKER_URL = "http://127.0.0.1:8787";
const ADMIN_HEADERS = { authorization: "Bearer test-admin" };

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

  await page.goto(`/host/${credential}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByRole("button", { name: "Create session" }).click();

  const pin = page.getByTestId("pin-display");
  await expect(pin).toHaveText(/^\d{6}$/);
  await expect(page.getByTestId("lobby")).toContainText(name);

  return (await pin.textContent()) ?? "";
}

export async function setDrawMode(
  page: Page,
  mode: "game" | "physical",
): Promise<void> {
  await page.getByTestId("settings-draw-mode").selectOption(mode);
  await page.getByTestId("settings-save").click();

  if (mode === "physical") {
    await expect(page.getByLabel("Physical number")).toBeVisible();
  } else {
    await expect(page.getByRole("button", { name: "Draw" })).toBeVisible();
  }
}
