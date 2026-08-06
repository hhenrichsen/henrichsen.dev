import { test, expect, type Page } from "@playwright/test";
import { parseSearchQuery } from "../src/search/query";

// Known fixtures asserted by INCLUSION, never by exact result counts —
// publishing new content must not break these specs.
const GUIDE_SLUGS = [
  "mini-posts-parse-env-rust",
  "motion-canvas-monorepo",
  "motion-canvas-on-github-actions",
  "motion-canvas-render-docker",
] as const;

const MOTION_CANVAS_TAGGED = [
  "motion-canvas-monorepo",
  "motion-canvas-on-github-actions",
  "motion-canvas-render-docker",
] as const;

const UNTAGGED_GUIDE = "mini-posts-parse-env-rust";
const CAST_HEAT_GUIDE = "mini-posts-parse-env-rust";
const DOCKER_GUIDE = "motion-canvas-render-docker";

interface PagefindFilters {
  [key: string]: string | string[];
}

interface PagefindSearchResult {
  id: string;
  data(): Promise<{ url: string }>;
}

interface PagefindSearchResponse {
  results: PagefindSearchResult[];
}

interface PagefindApi {
  init(): Promise<void>;
  search(
    query: string | null,
    options?: { filters?: PagefindFilters },
  ): Promise<PagefindSearchResponse>;
}

async function searchUrls(
  page: Page,
  query: string | null,
  filters: PagefindFilters,
): Promise<string[]> {
  const urls = await page.evaluate(
    async ({ query, filters }) => {
      // @ts-expect-error pagefind.js is a generated build artifact with no
      // published type declarations.
      const pagefind = (await import("/pagefind/pagefind.js")) as PagefindApi;
      await pagefind.init();
      const response = await pagefind.search(query, { filters });
      const entries = await Promise.all(response.results.map((r) => r.data()));
      return entries.map((e) => e.url);
    },
    { query, filters },
  );
  return urls.map((url) => new URL(url, "http://example.test").pathname);
}

function includesSlug(urls: string[], slug: string): boolean {
  return urls.some((url) => url.includes(`/${slug}`));
}

test.beforeEach(async ({ page }) => {
  // Any built page works as a host for driving the pagefind JS API — the
  // index has already been written to /pagefind/ by the time preview serves
  // the site.
  await page.goto("/");
});

test("type:guide returns guide URLs, including every known guide", async ({ page }) => {
  const { filters } = parseSearchQuery("type:guide");
  const urls = await searchUrls(page, null, filters);

  for (const url of urls) {
    expect(url).toMatch(/^\/guide\//);
  }
  for (const slug of GUIDE_SLUGS) {
    expect(includesSlug(urls, slug)).toBe(true);
  }
});

test("tag:<real tag> includes the tagged entries and excludes an untagged one", async ({
  page,
}) => {
  const { filters } = parseSearchQuery("tag:motion-canvas");
  const urls = await searchUrls(page, null, filters);

  for (const slug of MOTION_CANVAS_TAGGED) {
    expect(includesSlug(urls, slug)).toBe(true);
  }
  expect(includesSlug(urls, UNTAGGED_GUIDE)).toBe(false);
});

test("composed filters equal the intersection of the individual filters", async ({
  page,
}) => {
  const { filters } = parseSearchQuery("heat:cast type:guide");
  const combined = await searchUrls(page, null, filters);
  const heatOnly = await searchUrls(page, null, parseSearchQuery("heat:cast").filters);
  const typeOnly = await searchUrls(page, null, parseSearchQuery("type:guide").filters);

  const intersection = heatOnly.filter((url) => typeOnly.includes(url));
  expect([...combined].sort()).toEqual([...intersection].sort());
  expect(includesSlug(combined, CAST_HEAT_GUIDE)).toBe(true);
});

test("a plain-text query composes with a filter", async ({ page }) => {
  const { query, filters } = parseSearchQuery("Docker type:guide");
  expect(query).toBe("Docker");

  const urls = await searchUrls(page, query, filters);
  const typeOnly = await searchUrls(page, null, parseSearchQuery("type:guide").filters);

  expect(includesSlug(urls, DOCKER_GUIDE)).toBe(true);
  for (const url of urls) {
    expect(typeOnly).toContain(url);
  }
});
