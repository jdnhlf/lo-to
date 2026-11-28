import { expect, test } from "@playwright/test";
import { createHost, openHostTab } from "./host-session";

test("generates, lists, revokes and prints tickets", async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    window.print = () => {
      document.body.dataset.printed = "1";
    };
  });

  await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("3");
  await page.getByRole("button", { name: "Generate" }).click();

  const counts = page.getByTestId("desk-counts");
  await expect(counts.locator("dd")).toHaveText(["3", "0", "3", "0"]);

  const rows = page.getByTestId("ticket-row");
  await expect(rows).toHaveCount(3);

  const codes = page.getByTestId("ticket-code");
  await expect(codes).toHaveCount(3);
  for (const text of await codes.allTextContents()) {
    expect(text).toMatch(/^[A-Z0-9]{6}$/);
  }

  const first = rows.first();
  await first.getByRole("button", { name: "Revoke" }).click();
  await expect(counts.locator("dd")).toHaveText(["3", "0", "2", "1"]);
  await expect(first).toContainText("revoked");

  const second = rows.nth(1);
  const secondCode =
    (await second.getByTestId("ticket-code").textContent()) ?? "";
  await second.getByRole("button", { name: "Show QR" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(secondCode);
  await expect(page.getByTestId("ticket-qr")).toHaveAttribute(
    "src",
    /^data:image\/png/,
  );

  await dialog.getByRole("button", { name: "Print" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "1");

  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
});
