import { defineConfig, devices } from "@playwright/test";

// Both the preview server and the test process itself read the fixture
// corpus: several specs derive their expectation from the same source the
// build does (search vocabulary, the gallery yaml).
process.env.SITE_CONTENT_ROOT = "fixtures";

// The DRAFT_SERVE build mode over the fixture corpus, on its own port so it
// never shares a preview server with the ordinary suite
// (playwright.config.ts). This one asserts what a public reader can and
// cannot see; that one asserts the site itself, and neither mode changes for
// the other.
export default defineConfig({
  testDir: "./e2e-draft",
  fullyParallel: true,
  timeout: 30000,
  workers: 2,
  webServer: {
    command: "bun run build && bun run preview -- --port 4323",
    url: "http://localhost:4323",
    reuseExistingServer: !process.env.CI,
    timeout: 180000,
    env: { SITE_CONTENT_ROOT: "fixtures", DRAFT_SERVE: "1" },
  },
  use: {
    baseURL: "http://localhost:4323",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
    },
  ],
});
