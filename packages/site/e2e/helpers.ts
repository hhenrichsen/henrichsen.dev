import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import type { Locator, Page } from "@playwright/test";

// The demo post is draft-only (see content.config.ts) and only reachable
// because playwright.config.ts builds with INCLUDE_DRAFTS=1.
export const DEMO_PATH = "/blog/2026/code-frames-demo";

// Read from source instead of hardcoding: this must match whatever
// engine-version.ts currently pins, or the "cached engine" fast path this
// suite exercises will never engage.
export function readEngineVersion(): string {
  const path = fileURLToPath(
    new URL("../src/motion-canvas/engine-version.ts", import.meta.url),
  );
  const source = readFileSync(path, "utf8");
  const match = source.match(/ENGINE_VERSION\s*=\s*"([^"]+)"/);
  if (!match) {
    throw new Error(`Could not read ENGINE_VERSION from ${path}`);
  }
  return match[1]!;
}

// Stamps the same localStorage key the runtime module stamps on load, so a
// fresh page load takes BaseLayout's eager fast path without first performing
// a real activation in-test.
export async function primeCachedEngineFlag(page: Page): Promise<void> {
  const version = readEngineVersion();
  await page.addInitScript((v) => {
    window.localStorage.setItem("mc-engine", v);
  }, version);
}

export function motionCanvasFigures(page: Page): Locator {
  return page.locator("[data-motion-canvas]");
}

// Requests whose URL would only be issued once the motion-canvas engine
// chunk (or the isolated canvas-commons vendor chunk, see astro.config.mjs's
// manualChunks) has been imported.
export const ENGINE_CHUNK_PATTERN = /\/_astro\/.*(canvas-commons|runtime)\S*\.js/i;
