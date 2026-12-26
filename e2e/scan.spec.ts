import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
import { createHost, joinPlayer, openHostTab } from "./host-session";
import { PHONE_VIEWPORT } from "./visual";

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

test("host scans a player QR to assign tickets and the QR hides at finish", async ({
  page,
  request,
  browser,
}, testInfo) => {
  const baseURL = testInfo.project.use.baseURL ?? "http://127.0.0.1:3000";
  const pin = await createHost(page, request);
  const context = await browser.newContext({
    viewport: PHONE_VIEWPORT,
  });
  const player = await context.newPage();

  try {
    await joinPlayer(player, pin, "Mai");
    await expect(player.getByTestId("player-qr")).toHaveAttribute(
      "src",
      /^data:image\/png/,
    );
    await expect(player.getByTestId("player-qr-section")).toContainText(
      "Show this to the host to get or change your tickets.",
    );

    await openHostTab(page, "tickets");
    const row = page.getByTestId("player-row").filter({ hasText: "Mai" });
    await expect(row).toBeVisible();
    const playerId = await row.getAttribute("data-player-id");
    expect(playerId).toBeTruthy();

    await showQrInCamera(page, `${baseURL}/j?pin=${pin}&player=${playerId}`);
    await page.reload();
    await expect(page.getByTestId("host-panel-tickets")).toBeVisible();

    await page.getByTestId("scan-player-qr").click();
    const dialog = page.getByTestId("assign-tickets-dialog");
    await expect(dialog).toBeVisible({ timeout: 15000 });
    await expect(dialog).toContainText("Tickets for Mai");
    await dialog.getByTestId("assign-count").fill("1");
    await dialog.getByTestId("assign-save").click();
    await expect(dialog).toHaveCount(0);

    const mine = player.getByTestId("my-tickets");
    await expect(mine.locator("li")).toHaveCount(1);
    await expect(mine.getByTestId("ticket-grid")).toHaveCount(1);

    await openHostTab(page, "general");
    await page.getByRole("button", { name: "Start game" }).click();
    await expect(player.getByTestId("player-game")).toBeVisible();
    await expect(player.getByTestId("player-qr")).toBeVisible();

    await openHostTab(page, "play");
    await page.getByRole("button", { name: "End game" }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(player.getByTestId("player-result")).toBeVisible();
    await expect(player.getByTestId("player-qr")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
