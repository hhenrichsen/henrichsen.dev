import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { expect, test } from "@playwright/test";

// DRAFT_SERVE=1 over the fixture corpus: drafts render at their real URLs,
// and nothing a public reader can fetch says so. The corpus carries exactly
// one draft per draftable collection, so these counts are exact.

const DIST = fileURLToPath(new URL("../dist-fixtures/", import.meta.url));

const DRAFT_PAGES = [
  "/blog/2026/held-back-post",
  "/enchiridion/held-back-note",
  "/guide/held-back-guide",
  "/lecture/sb04/99-held-back-lecture",
  "/recipes/held-back-loaf",
  "/snippets/held-back-snippet",
];

interface DraftManifest {
  version: number;
  mode: string;
  drafts: Record<string, { assets: string[] }>;
}

const manifest = JSON.parse(readFileSync(path.join(DIST, "draft-manifest.json"), "utf8")) as
  DraftManifest;

const draftPaths = Object.keys(manifest.drafts);
const draftAssets = Object.values(manifest.drafts).flatMap((draft) => draft.assets);

function distFiles(directory = DIST): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    return statSync(full).isDirectory() ? distFiles(full) : [full];
  });
}

/** Served path of a file in dist, `.html` dropped the way the site links it. */
function servedPath(file: string): string {
  const rest = path.relative(DIST, file).replaceAll(path.sep, "/");
  return `/${rest.replace(/\.html$/, "")}`;
}

const gated = new Set([...draftPaths, ...draftAssets, "/draft-manifest.json"]);

const publicHtml = distFiles()
  .filter((file) => file.endsWith(".html"))
  .filter((file) => !gated.has(servedPath(file)));

/** A draft's own title, as a public page would have to spell it. */
function titleOf(draft: string): string {
  const source = readFileSync(path.join(DIST, `${draft.slice(1)}.html`), "utf8");
  return /<h1[^>]*class="[^"]*post-plate__title[^"]*"[^>]*>([^<]*)<\/h1>/
    .exec(source)?.[1]
    .trim() ?? "";
}

const draftTitles = draftPaths.map(titleOf);

test.describe("draft-serve build", () => {
  test("every draftable collection contributes exactly one gated page", () => {
    expect(draftPaths.sort()).toEqual(DRAFT_PAGES);
  });

  test("no public page names a draft", () => {
    expect(publicHtml).toHaveLength(36);
    for (const file of publicHtml) {
      const html = readFileSync(file, "utf8");
      for (const draft of draftPaths) {
        expect(html, `${servedPath(file)} names ${draft}`).not.toContain(draft);
      }
      for (const title of draftTitles) {
        expect(html, `${servedPath(file)} names "${title}"`).not.toContain(title);
      }
    }
  });

  test("no garden shard a public page fetches names a draft", () => {
    const shards = distFiles()
      .filter((file) => file.endsWith(".json") && servedPath(file).startsWith("/garden/"))
      .filter((file) => !gated.has(servedPath(file)));
    for (const file of shards) {
      const body = readFileSync(file, "utf8");
      for (const draft of draftPaths) {
        expect(body, `${servedPath(file)} names ${draft}`).not.toContain(draft);
      }
    }
  });

  test("the sitemap lists no draft", () => {
    const sitemap = readFileSync(path.join(DIST, "sitemap-0.xml"), "utf8");
    for (const draft of draftPaths) expect(sitemap).not.toContain(draft);
  });

  test("pagefind indexes no draft", () => {
    const index = distFiles()
      .filter((file) => servedPath(file).startsWith("/pagefind/"))
      .map((file) => readFileSync(file, "latin1"))
      .join("\n");
    for (const draft of draftPaths) expect(index).not.toContain(draft.slice(1));
    for (const title of draftTitles) expect(index).not.toContain(title);
  });

  test("the manifest gates every draft, its assets, and the drafts it embeds", () => {
    expect(manifest.version).toBe(1);
    expect(manifest.mode).toBe("serve");
    for (const [draft, { assets }] of Object.entries(manifest.drafts)) {
      expect(assets).toContain(`/og${draft}.png`);
      for (const asset of assets) {
        const file = asset.startsWith("/og/") || asset.startsWith("/garden/")
          ? asset.slice(1)
          : `${asset.slice(1)}.html`;
        expect(() => statSync(path.join(DIST, file)), `${asset} is built`).not.toThrow();
      }
    }
    // The transclusion fixture: this draft embeds a section of another draft,
    // so that draft's page travels with it.
    expect(manifest.drafts["/blog/2026/held-back-post"].assets).toContain("/guide/held-back-guide");
  });

  test("a draft page renders whole, with its garden features", async ({ page }) => {
    await page.goto("/guide/held-back-guide");
    await expect(page.locator("h1.post-plate__title")).toHaveText("Held Back Guide");
    await expect(page.locator("body[data-garden]")).toHaveCount(1);
    // The draft that links this one is a draft too, and it is on the row.
    await expect(page.locator("#linked-from")).toBeVisible();
    await expect(
      page.locator('.backlinks a.backlinks__title[href="/blog/2026/held-back-post"]'),
    ).toBeVisible();
  });

  test("the enchiridion listing ships its published notes and holds back its draft", async ({
    page,
  }) => {
    const assets = manifest.drafts["/enchiridion/held-back-note"].assets;
    expect(assets).toContain("/og/enchiridion/held-back-note.png");
    const sitemap = readFileSync(path.join(DIST, "sitemap-0.xml"), "utf8");
    expect(sitemap).toContain("/enchiridion</loc>");

    await page.goto("/enchiridion");
    await expect(page.locator(".index-list .index-row")).toHaveCount(1);
    await expect(
      page.locator('.index-list .index-row[href="/enchiridion/held-back-note"]'),
    ).toHaveCount(0);
  });

  test("the recipes listing ships its published recipes and holds back its draft", async ({
    page,
  }) => {
    const assets = manifest.drafts["/recipes/held-back-loaf"].assets;
    expect(assets).toContain("/og/recipes/held-back-loaf.png");
    const sitemap = readFileSync(path.join(DIST, "sitemap-0.xml"), "utf8");
    expect(sitemap).toContain("/recipes</loc>");

    await page.goto("/recipes");
    await expect(page.locator(".index-list .index-row")).toHaveCount(2);
    await expect(
      page.locator('.index-list .index-row[href="/recipes/held-back-loaf"]'),
    ).toHaveCount(0);
  });

  test("the gallery lists every published piece and no draft one", async ({ page }) => {
    // A piece has no page of its own, so nothing about it belongs in the
    // manifest — the public grid simply never lists it.
    const sitemap = readFileSync(path.join(DIST, "sitemap-0.xml"), "utf8");
    expect(sitemap).toContain("/about</loc>");

    const dir = fileURLToPath(new URL("../src/fixtures/content/gallery/", import.meta.url));
    const pieces = readdirSync(dir)
      .filter((name) => name.endsWith(".yaml"))
      .map((name) => parseYaml(readFileSync(path.join(dir, name), "utf8")) as {
        title: string;
        draft?: boolean;
      });
    const published = pieces.filter((piece) => piece.draft !== true);
    expect(published).toHaveLength(2);

    await page.goto("/about");
    await expect(page.locator(".gallery__item")).toHaveCount(published.length);
    const html = await page.content();
    for (const piece of pieces) {
      if (piece.draft === true) expect(html).not.toContain(piece.title);
    }
  });

  test("a draft recipe still renders its table whole", async ({ page }) => {
    await page.goto("/recipes/held-back-loaf");
    await expect(page.locator("h1.post-plate__title")).toHaveText("Held Back Loaf");
    await expect(page.locator(".recipe-table tbody tr")).toHaveCount(3);
  });

  test("a draft resolves its links and embeds into another draft", async ({ page }) => {
    await page.goto("/blog/2026/held-back-post");
    await expect(page.locator(".transclude--internal").first()).toBeVisible();
    await expect(page.locator('a.garden-link[href^="/guide/held-back-guide"]').first()).toBeVisible();
  });
});
