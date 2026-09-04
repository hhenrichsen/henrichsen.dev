import { expect, test, type Page } from "@playwright/test";
import { SENTRY_INGEST } from "../playwright.sentry.config";

const CHUNK = /\/_astro\/lazy\.[^/]+\.js$/;

interface Traffic {
  chunkRequests: string[];
  envelopes: string[];
}

async function watch(page: Page): Promise<Traffic> {
  const traffic: Traffic = { chunkRequests: [], envelopes: [] };
  page.on("request", (request) => {
    if (CHUNK.test(new URL(request.url()).pathname)) traffic.chunkRequests.push(request.url());
  });
  await page.route(SENTRY_INGEST, async (route) => {
    traffic.envelopes.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, body: "{}" });
  });
  return traffic;
}

/** Throws from a timer, so the error reaches window.onerror rather than the test. */
async function throwUncaught(page: Page, message: string): Promise<void> {
  await page.evaluate((text) => {
    setTimeout(() => {
      throw new Error(text);
    }, 0);
  }, message);
}

test("a page carries the queue inline and fetches nothing until an error exists", async ({
  page,
}) => {
  const traffic = await watch(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  expect(await page.evaluate(() => typeof window.__sentry?.capture)).toBe("function");
  expect(traffic.chunkRequests).toHaveLength(0);
  expect(traffic.envelopes).toHaveLength(0);
});

test("the first error loads the chunk once and replays exactly one queued event", async ({
  page,
}) => {
  const traffic = await watch(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await throwUncaught(page, "sentry-e2e-first");
  await expect.poll(() => traffic.envelopes.length).toBe(1);

  expect(traffic.chunkRequests).toHaveLength(1);
  expect(traffic.envelopes[0]).toContain("sentry-e2e-first");
  expect(await page.evaluate(() => window.__sentry?.events.length)).toBe(0);
});

test("a second error reuses the loaded chunk", async ({ page }) => {
  const traffic = await watch(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await throwUncaught(page, "sentry-e2e-one");
  await expect.poll(() => traffic.envelopes.length).toBe(1);
  await throwUncaught(page, "sentry-e2e-two");
  await expect.poll(() => traffic.envelopes.length).toBe(2);

  expect(traffic.chunkRequests).toHaveLength(1);
  expect(traffic.envelopes[1]).toContain("sentry-e2e-two");
});

test("the handlers survive a client-side navigation", async ({ page }) => {
  const traffic = await watch(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await page.locator('a[href="/blog"]').first().click();
  await expect(page).toHaveURL(/\/blog/);

  await throwUncaught(page, "sentry-e2e-after-swap");
  await expect.poll(() => traffic.envelopes.length).toBe(1);
  expect(traffic.envelopes[0]).toContain("sentry-e2e-after-swap");
});

test("an unhandled rejection is captured too", async ({ page }) => {
  const traffic = await watch(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");

  await page.evaluate(() => {
    void Promise.reject(new Error("sentry-e2e-rejection"));
  });
  await expect.poll(() => traffic.envelopes.length).toBe(1);
  expect(traffic.envelopes[0]).toContain("sentry-e2e-rejection");
});
