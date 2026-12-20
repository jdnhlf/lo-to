import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";

const EVIDENCE_DIR = path.join("test-results", "evidence");

export async function captureEvidence(
  page: Page,
  testInfo: TestInfo,
  filename: string,
): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await mkdir(EVIDENCE_DIR, { recursive: true });
  const file = path.join(EVIDENCE_DIR, filename);
  await page.screenshot({
    path: file,
    fullPage: true,
    animations: "disabled",
  });
  await testInfo.attach(filename, { path: file, contentType: "image/png" });
}
