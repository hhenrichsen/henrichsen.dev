import { defineConfig, devices } from "@playwright/test";

// Both the preview server and the test process itself read the fixture
// corpus: several specs derive their expectation from the same source the
// build does (search vocabulary, the gallery yaml).
process.env.SITE_CONTENT_ROOT = "fixtures";

// The suite runs against a BUILT site (astro preview), not the dev server:
// dev has cache-fragility failure modes this suite exists to catch. It builds
// the FIXTURE corpus (src/fixtures/content, see src/util/contentRoot.ts) into
// its own dist-fixtures, so every count here is exact and authoring in
// src/content cannot move it. e2e-smoke covers the real site.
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
    env: { SITE_CONTENT_ROOT: "fixtures" },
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
