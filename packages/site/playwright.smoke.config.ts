import { defineConfig, devices } from "@playwright/test";

// The only suite that reads the REAL corpus. It asserts content-agnostic
// invariants, so owner authoring can add, move, or retire any entry without
// touching a test. Everything content-shaped belongs in the fixture suite.
export default defineConfig({
  testDir: "./e2e-smoke",
  fullyParallel: true,
  timeout: 30000,
  workers: 4,
  webServer: {
    command: "bun run build && bun run preview -- --port 4324",
    url: "http://localhost:4324",
    reuseExistingServer: !process.env.CI,
    timeout: 300000,
  },
  use: {
    baseURL: "http://localhost:4324",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } },
    },
  ],
});
