import { expect, test, type Page } from "@playwright/test";
import { createHost } from "./host-session";

type ArchiveEntry = {
  id: string;
  sessionId: string;
  pin: string;
  outcome: string;
  finishedAt: number;
};

async function readArchive(page: Page): Promise<ArchiveEntry[]> {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem("loto:archive");
    return raw ? JSON.parse(raw) : [];
  });
}

async function endGame(host: Page) {
  await host.getByRole("button", { name: "End game" }).click();
  await expect(host.getByTestId("end-game-confirm")).toBeVisible();
  await host.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(host.getByTestId("host-result")).toBeVisible();
}

test("finished games stay in the host archive across reload, rematch and session loss", async ({
  page,
  request,
  browser,
}) => {
  const pin = await createHost(page, request);

  const presentationLink = await page
    .getByTestId("presentation-link")
    .getAttribute("href");
  const sessionId = presentationLink?.split("/present/")[1] ?? "";
  expect(sessionId).toBeTruthy();

  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);
  const ticketToken = await page
    .getByTestId("ticket-row")
    .getAttribute("data-ticket-token");
  expect(ticketToken).toBeTruthy();

  const context = await browser.newContext();
  const player = await context.newPage();

  try {
    await player.goto(`/t/${ticketToken}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("claim-ticket")).toContainText(
      "This ticket is yours",
    );

    await page.getByRole("button", { name: "Start game" }).click();
    await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(
      0,
    );

    await endGame(page);

    const first = await readArchive(page);
    expect(first).toHaveLength(1);
    expect(first[0].sessionId).toBe(sessionId);
    expect(first[0].outcome).toBe("draw");
    expect(first[0].pin).toBe(pin);
    expect(typeof first[0].finishedAt).toBe("number");

    await page.reload();
    await expect(page.getByTestId("host-result")).toBeVisible();

    const afterReload = await readArchive(page);
    expect(afterReload).toHaveLength(1);
    expect(afterReload[0].id).toBe(first[0].id);

    await page.getByTestId("rematch-button").click();
    await page.getByTestId("rematch-confirm").click();
    await expect(
      page.getByRole("button", { name: "Start game" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Start game" }).click();
    await endGame(page);

    const afterRematch = await readArchive(page);
    expect(afterRematch).toHaveLength(2);
    expect(new Set(afterRematch.map((entry) => entry.id)).size).toBe(2);
    expect(afterRematch.every((entry) => entry.sessionId === sessionId)).toBe(
      true,
    );

    const credential = page.url().split("/host/")[1] ?? "";
    expect(credential).toBeTruthy();
    await page.evaluate(
      (key) => window.localStorage.removeItem(key),
      `loto:host:${credential}`,
    );

    await page.reload();
    await expect(page.getByLabel("Your name")).toBeVisible();

    const afterSessionLoss = await readArchive(page);
    expect(afterSessionLoss).toHaveLength(2);
    expect(
      afterSessionLoss.every((entry) => entry.sessionId === sessionId),
    ).toBe(true);
  } finally {
    await context.close();
  }
});
