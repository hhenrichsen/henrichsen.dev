import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll } from "../e2e/helpers";

// The real corpus, asserted only on invariants no authoring choice can move.
// Anything that counts entries, names a slug, or pins a figure census belongs
// in the fixture suite (playwright.config.ts).

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));

function distFiles(directory = DIST): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    return statSync(full).isDirectory() ? distFiles(full) : [full];
  });
}

function servedPath(file: string): string {
  const rest = path.relative(DIST, file).replaceAll(path.sep, "/");
  return `/${rest.replace(/\.html$/, "")}`;
}

// The fiddle's sandbox frame is a vendored asset served from dist, not a page
// the site routes to.
const htmlFiles = distFiles().filter(
  (file) => file.endsWith(".html") && !servedPath(file).startsWith("/fiddle/"),
);

/** The entry pages: a listing, a feed, and the search page carry no post plate. */
const entryPages = htmlFiles.filter((file) =>
  /^\/(blog|guide|lecture|snippets|enchiridion|recipes)\//.test(servedPath(file)),
);

test("the build emits pages, and every one of them carries its head", () => {
  expect(htmlFiles.length).toBeGreaterThan(50);
  for (const file of htmlFiles) {
    const html = readFileSync(file, "utf8");
    const where = servedPath(file);
    expect(html, `${where} has no <title>`).toMatch(/<title>[^<]+<\/title>/);
    expect(html, `${where} has no canonical link`).toMatch(
      /<link rel="canonical" href="https:\/\/henrichsen\.dev[^"]*">/,
    );
    // A `static:` shortcut is a noindex redirect stub to its canonical page,
    // which carries the cards.
    if (/name="robots" content="noindex"/.test(html)) continue;
    expect(html, `${where} has no og:title`).toMatch(/property="og:title"/);
    expect(html, `${where} has no og:url`).toMatch(/property="og:url"/);
  }
});

test("every entry page mints its OG card", () => {
  expect(entryPages.length).toBeGreaterThan(20);
  for (const file of entryPages) {
    const card = path.join(DIST, "og", `${path.relative(DIST, file).replace(/\.html$/, ".png")}`);
    if (servedPath(file).endsWith("/slides")) continue;
    expect(() => statSync(card), `${servedPath(file)} has no OG card`).not.toThrow();
  }
});

test("the sitemap lists every entry page it built and nothing it did not", () => {
  const sitemap = readFileSync(path.join(DIST, "sitemap-0.xml"), "utf8");
  const listed = new Set(
    Array.from(sitemap.matchAll(/<loc>https:\/\/henrichsen\.dev([^<]*)<\/loc>/g), (m) =>
      m[1].replace(/\/$/, ""),
    ),
  );
  expect(listed.size).toBeGreaterThan(50);

  const built = new Set(htmlFiles.map(servedPath));
  for (const url of listed) {
    if (url === "") continue;
    expect(built, `the sitemap lists ${url}, which the build never emitted`).toContain(url);
  }
  // A deck is a second view of the notes page it names as canonical, so it is
  // the one entry page kept off the sitemap.
  for (const page of entryPages.map(servedPath)) {
    if (page.endsWith("/slides")) continue;
    expect(listed, `${page} is built but missing from the sitemap`).toContain(page);
  }
});

test("pagefind indexes the corpus", () => {
  const fragments = distFiles().filter((file) =>
    servedPath(file).startsWith("/pagefind/fragment/"),
  );
  // One fragment per indexed page: the index has to cover the entry pages,
  // whatever the listings and the search page do.
  expect(fragments.length).toBeGreaterThanOrEqual(
    entryPages.filter((file) => !servedPath(file).endsWith("/slides")).length,
  );
});

test("no draft path reaches the public build", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(DIST, "draft-manifest.json"), "utf8"),
  ) as { version: number; mode: string; drafts: Record<string, unknown> };
  expect(manifest.version).toBe(1);
  expect(manifest.mode).toBe("exclude");
  // A plain build renders no draft at all, so it has nothing to gate.
  expect(Object.keys(manifest.drafts)).toEqual([]);
});

const SAMPLE_WIDTHS = [375, 768, 1024];

test("a sample of the real corpus never scrolls sideways", async ({ page }) => {
  const sample = ["/", "/about", "/blog", "/lecture", "/recipes", "/search"];
  for (const target of sample) {
    for (const width of SAMPLE_WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(target);
      await expectNoHorizontalScroll(page, target);
    }
  }
});

test("one entry page from every collection holds the viewport", async ({ page }) => {
  const first = new Map<string, string>();
  for (const served of entryPages.map(servedPath).sort()) {
    if (served.endsWith("/slides")) continue;
    const collection = served.split("/")[1]!;
    if (!first.has(collection)) first.set(collection, served);
  }
  expect(first.size).toBeGreaterThan(2);
  await page.setViewportSize({ width: 375, height: 800 });
  for (const target of first.values()) {
    await page.goto(target);
    await expectNoHorizontalScroll(page, target);
  }
});
