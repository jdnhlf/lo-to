import { expect, test } from "@playwright/test";
import { createHost } from "./host-session";

test("starts, records a physical draw, draws, pauses and resumes", async ({
  page,
  request,
}) => {
  await createHost(page, request);

  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);

  await page.getByRole("button", { name: "Start game" }).click();

  await expect(page.getByRole("button", { name: "Start game" })).toHaveCount(0);
  await expect(page.getByLabel("How many tickets")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Revoke" })).toHaveCount(0);
  await expect(page.getByTestId("ticket-row")).toHaveCount(1);

  await expect(page.getByTestId("current-number")).toHaveText("-");
  await expect(page.getByTestId("drawn-count")).toHaveText("0 drawn");

  await page.getByLabel("Physical number").fill("34");
  await page.getByRole("button", { name: "Record" }).click();

  await expect(page.getByTestId("physical-confirm")).toContainText("34");
  await expect(page.getByTestId("current-number")).toHaveText("-");

  await page.getByRole("button", { name: "Confirm" }).click();

  await expect(page.getByTestId("current-number")).toHaveText("34");
  await expect(page.getByTestId("drawn-chip")).toHaveCount(1);
  await expect(page.getByTestId("drawn-chip").first()).toHaveText("34");
  await expect(page.getByTestId("drawn-count")).toHaveText("1 drawn");

  await page.getByRole("button", { name: "Draw" }).click();

  const chips = page.getByTestId("drawn-chip");
  await expect(chips).toHaveCount(2);
  const second = (await chips.nth(1).textContent()) ?? "";
  expect(second).not.toBe("34");
  await expect(page.getByTestId("current-number")).toHaveText(second);
  await expect(page.getByTestId("drawn-count")).toHaveText("2 drawn");

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("button", { name: "Draw" })).toBeDisabled();

  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByRole("button", { name: "Draw" })).toBeEnabled();
});
