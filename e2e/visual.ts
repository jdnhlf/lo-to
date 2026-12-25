import type { BrowserContextOptions, ViewportSize } from "@playwright/test";

const HOST_VIEWPORT: ViewportSize = { width: 1280, height: 900 };
export const PHONE_VIEWPORT: ViewportSize = { width: 390, height: 844 };

export function visualContext(
  viewport: ViewportSize = HOST_VIEWPORT,
): BrowserContextOptions {
  return {
    viewport,
    locale: "en-US",
    colorScheme: "light",
    reducedMotion: "reduce",
  };
}
