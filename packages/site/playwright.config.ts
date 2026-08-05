import { defineConfig, devices } from "@playwright/test";

// The suite runs against the BUILT site (astro preview), not the dev server:
// dev has cache-fragility failure modes this suite exists to catch. The build
// includes the draft-only demo post via INCLUDE_DRAFTS=1 (see
// content.config.ts's getPublishedCollection) so its motion-canvas scenes are
// reachable; a normal `bun run build` (no env var) still excludes it.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  timeout: 30000,
  // Every test drives real canvas rendering (rAF-driven scene playback); too
  // much worker parallelism starves each page of frames and makes
  // "does the clock advance" assertions flaky under CPU contention.
  workers: 4,
  webServer: {
    // A dedicated port (not astro dev's default 4321) so this never mistakes
    // an already-running dev server for the preview server it needs.
    command: "bun run build && bun run preview -- --port 4322",
    url: "http://localhost:4322",
    reuseExistingServer: !process.env.CI,
    timeout: 180000,
    env: { INCLUDE_DRAFTS: "1" },
  },
  use: {
    baseURL: "http://localhost:4322",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
    },
  ],
});
