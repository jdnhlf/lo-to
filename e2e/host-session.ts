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
  sessionName = "Saturday night",
  gridsPerTicket: string | null = "1",
): Promise<string> {
  const credential = await issueCredential(request);

  await page.goto(`/h/${credential}`);
  await page.getByLabel("Nickname").fill(name);
  await page.getByRole("button", { name: "Create session" }).click();

  const pin = page.getByTestId("pin-display");
  await expect(pin).toHaveText(/^\d{6}$/);

  if (sessionName || gridsPerTicket !== null) {
    await openHostTab(page, "settings");
    if (sessionName) {
      await page.getByTestId("settings-name").fill(sessionName);
    }
    if (gridsPerTicket !== null) {
      await page
        .getByTestId("settings-grids-per-ticket")
        .selectOption(gridsPerTicket);
    }
    await page.getByTestId("settings-save").click();
    await openHostTab(page, "general");
    if (sessionName) {
      await expect(page.getByTestId("host-session-title")).toHaveText(
        sessionName,
      );
    }
  }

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
  await expect(page.getByTestId("player-lobby")).toBeVisible();
  await expect(
    page.getByTestId("nickname-form").getByLabel("Nickname"),
  ).toHaveValue(nickname);
}

export async function addTickets(
  host: Page,
  nickname: string,
  count: number,
): Promise<void> {
  await openHostTab(host, "tickets");
  const row = host.getByTestId("player-row").filter({ hasText: nickname });
  await expect(row).toBeVisible();
  const rowText = (await row.textContent()) ?? "";
  const current = Number(rowText.match(/(\d+)\s+tickets?/)?.[1] ?? "0");
  await row.getByTestId("add-tickets-button").click();

  const dialog = host.getByTestId("add-tickets-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("add-count").fill(String(count));
  await dialog.getByTestId("add-save").click();
  await expect(dialog).toHaveCount(0);
  const total = current + count;
  await expect(row).toContainText(
    total === 1 ? "1 ticket" : `${total} tickets`,
  );
}

export async function joinAndAddTickets(
  host: Page,
  player: Page,
  pin: string,
  nickname: string,
  count = 1,
): Promise<void> {
  await joinPlayer(player, pin, nickname);
  await addTickets(host, nickname, count);
  await expect(player.getByTestId("player-lobby")).toBeVisible();
  await expect(player.getByTestId("my-tickets").locator("li")).toHaveCount(
    count,
  );
}
