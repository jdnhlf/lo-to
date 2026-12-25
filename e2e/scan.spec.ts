import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
import { createHost, openHostTab } from "./host-session";

async function showQrInCamera(page: Page, value: string): Promise<void> {
  const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const modules = Array.from(qr.modules.data);

  await page.addInitScript(
    ({ modules, size }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 560;
      canvas.height = 560;
      const context = canvas.getContext("2d");
      if (!context) return;
      const ctx = context;

      const quiet = 4;
      const scale = Math.floor(520 / (size + quiet * 2));
      let tick = 0;

      function draw() {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#000";
        for (let row = 0; row < size; row += 1) {
          for (let col = 0; col < size; col += 1) {
            if (!modules[row * size + col]) continue;
            ctx.fillRect(
              80 + (col + quiet) * scale,
              80 + (row + quiet) * scale,
              scale,
              scale,
            );
          }
        }
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, 30);
        ctx.fillStyle = "#000";
        ctx.font = "20px monospace";
        ctx.fillText(String(tick++), 10, 22);
        requestAnimationFrame(draw);
      }

      draw();
      const stream = canvas.captureStream(15);
      navigator.mediaDevices.getUserMedia = async () => stream;
    },
    { modules, size },
  );
}

test("keeps the player seat after scanning and claiming a ticket", async ({
  page,
  request,
  browser,
}, testInfo) => {
  const baseURL = testInfo.project.use.baseURL ?? "http://127.0.0.1:3000";
  const pin = await createHost(page, request);
  await openHostTab(page, "tickets");
  await page.getByLabel("How many tickets").fill("1");
  await page.getByRole("button", { name: "Generate" }).click();

  const row = page.getByTestId("ticket-row").first();
  await expect(row).toBeVisible();
  const token = await row.getAttribute("data-ticket-token");
  const code =
    (await row.getByTestId("ticket-code").textContent())?.trim() ?? "";
  expect(token).toBeTruthy();

  const context = await browser.newContext();
  const player = await context.newPage();
  await showQrInCamera(player, `${baseURL}/t/${token}`);

  try {
    await player.goto(`/j?pin=${pin}`);
    await player.getByLabel("Nickname").fill("Mai");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await expect(player.getByTestId("player-lobby")).toBeVisible();
    await expect(
      player.getByTestId("nickname-form").getByLabel("Nickname"),
    ).toHaveValue("Mai");

    await player
      .getByRole("button", { name: "Scan ticket QR", exact: true })
      .click();
    await player.waitForURL(`/t/${token}`, { timeout: 15000 });
    await expect(player.getByTestId("ticket-preview")).toContainText(code);
    await player.getByTestId("claim-button").click();
    await expect(player).toHaveURL(`/j?pin=${pin}`);
    await expect(player.getByTestId("my-tickets")).toContainText(code);
    await expect(player.getByTestId("player-lobby")).toBeVisible();
    await expect(
      player.getByTestId("nickname-form").getByLabel("Nickname"),
    ).toHaveValue("Mai");
    await expect(player.getByTestId("lobby")).toHaveCount(0);
    await expect(player.getByTestId("error-message")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
