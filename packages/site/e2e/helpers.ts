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

export function fiddleFigures(page: Page): Locator {
  return page.locator("[data-fiddle]");
}

// Reads the live-instance array fiddle-runtime.ts exposes unconditionally
// (unlike runtime.ts's DEV-only window.__mcInstances — this suite runs
// against a production build, where import.meta.env.DEV is always false, so
// a DEV-gated signal would never be observable here). -1 means the runtime
// chunk never loaded at all, distinct from "loaded and disposed" (0).
export async function fiddleInstanceCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __fiddleInstances?: unknown[] }).__fiddleInstances
        ?.length ?? -1,
  );
}

// Requests whose URL would only be issued once the motion-canvas engine
// chunk (or the isolated canvas-commons vendor chunk, see astro.config.mjs's
// manualChunks) has been imported.
export const ENGINE_CHUNK_PATTERN = /\/_astro\/.*(canvas-commons|runtime)\S*\.js/i;

// Requests only issued once a fiddle actually activates: the site-side
// activation chunk (editor + splitter + host inline into one
// "fiddle-runtime" chunk — none of them has enough other consumers to split
// out on its own), the compile worker (babel/standalone inlines into it the
// same way), and the vendor dir a real activation fetches from (manifest,
// frame.html, the canvas-commons pre-bundle, the harness). Anchored to
// "fiddle-runtime"/"worker" at the start of the _astro filename so it can't
// accidentally match the plain motion-canvas "runtime.<hash>.js" engine
// chunk ENGINE_CHUNK_PATTERN already covers.
export const FIDDLE_CHUNK_PATTERN =
  /\/_astro\/(fiddle-runtime|worker)[.-]\S*\.js|\/fiddle\/(manifest\.json|[^/]+\/\S+)/i;
