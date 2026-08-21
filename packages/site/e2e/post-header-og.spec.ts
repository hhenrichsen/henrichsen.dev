import { test, expect } from "@playwright/test";

// Fixture posts (phase 5 run E2): the demo draft is the only entry with all
// four plate fields (kicker, subtitle, hero, hero caption) set — real
// content has no reason to carry every field at once. The 2025 post has
// none of them, and is real committed content, not draft-only.
const DEMO_DRAFT = "/blog/2026/code-frames-demo";
const NO_FIELDS_POST = "/blog/2025/building-a-new-site-in-may";

test.describe("post header plate", () => {
  test("demo draft renders kicker, title, subtitle, hero, and caption", async ({ page }) => {
    await page.goto(DEMO_DRAFT);

    const plate = page.locator(".post-plate");
    await expect(plate.locator(".post-plate__type")).toHaveText(/blog/i);
    await expect(plate.locator("h1.p-name")).toHaveText("Code Frames Demo");
    await expect(plate.locator(".post-plate__subtitle")).toContainText("e2e suite");
    await expect(plate.locator(".post-plate__hero img")).toHaveCount(1);
    await expect(plate.locator(".post-plate__hero-caption")).toContainText(
      "Not a real hero image",
    );
  });

  test("the hero frame reserves its box before the image loads, so the article can't be shoved down", async ({
    page,
  }) => {
    // The hero is a plain <img> with no width/height attributes, so without a
    // ratio on the frame the plate lays out at text height and jumps when the
    // image decodes. Blocking the request is the cheapest way to observe the
    // pre-decode layout: the frame should already be its full size.
    await page.route("**/img/og.png", (route) => route.abort());
    await page.goto(DEMO_DRAFT);

    const frame = page.locator(".post-plate__hero-frame");
    await expect(frame).toBeVisible();
    const box = (await frame.boundingBox())!;
    expect(box.width).toBeGreaterThan(100);
    // Desktop viewport: the frame's declared 21/9.
    expect(box.width / box.height).toBeCloseTo(21 / 9, 1);

    const ratio = await frame.evaluate((el) => getComputedStyle(el).aspectRatio);
    expect(ratio.replace(/\s/g, "")).toBe("21/9");
  });

  test("a post with none of the optional fields renders no subtitle or hero, with zero reserved space", async ({
    page,
  }) => {
    await page.goto(NO_FIELDS_POST);

    const plate = page.locator(".post-plate");
    await expect(plate.locator(".post-plate__subtitle")).toHaveCount(0);
    await expect(plate.locator(".post-plate__hero")).toHaveCount(0);
    await expect(plate.locator(".post-plate__hero-caption")).toHaveCount(0);
    // Title still renders — the plate just shrinks to fit what's present.
    await expect(plate.locator("h1.p-name")).toBeVisible();
  });

  test("the plate and the flat body are sibling regions inside the article", async ({ page }) => {
    await page.goto(NO_FIELDS_POST);

    const article = page.locator("article.h-entry");
    const children = await article.evaluate((el) =>
      Array.from(el.children).map((c) => c.className),
    );
    const plateIndex = children.findIndex((c) => c.includes("post-plate"));
    const bodyIndex = children.findIndex((c) => c.includes("post-body"));
    expect(plateIndex).toBeGreaterThanOrEqual(0);
    expect(bodyIndex).toBeGreaterThan(plateIndex);

    // No rounded card left over from the pre-redesign layout.
    await expect(page.locator("article .container.shadow")).toHaveCount(0);
  });
});

test.describe("index row thumbnails", () => {
  test("a row with a hero image shows an <img>; a row without shows the stripe placeholder; rows match height", async ({
    page,
  }) => {
    await page.goto("/blog");

    const withHero = page.locator(".index-row", { hasText: "Code Frames Demo" });
    const withoutHero = page.locator(".index-row", { hasText: "Building a new site in May" });

    await expect(withHero.locator(".index-thumb img")).toHaveCount(1);
    await expect(withoutHero.locator(".index-thumb img")).toHaveCount(0);
    await expect(withoutHero.locator(".index-thumb .stripe-fill")).toHaveCount(1);

    const [heroBox, placeholderBox] = await Promise.all([
      withHero.locator(".index-thumb").boundingBox(),
      withoutHero.locator(".index-thumb").boundingBox(),
    ]);
    expect(heroBox?.height).toBeCloseTo(placeholderBox?.height ?? -1, 0);
  });

  test("guide index rows render a thumbnail column for every row", async ({ page }) => {
    await page.goto("/guide");
    const rows = page.locator(".index-row");
    const count = await rows.count();
    expect(count).toBeGreaterThan(0);
    await expect(page.locator(".index-row .index-thumb")).toHaveCount(count);
  });
});

test.describe("OG card generation", () => {
  test("the generated card is a real PNG", async ({ request, baseURL }) => {
    const res = await request.get(`${baseURL}/og${DEMO_DRAFT}.png`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("image/png");
    const body = await res.body();
    expect(body.byteLength).toBeGreaterThan(0);
  });

  test("the post's og:image points at the generated card with an absolute URL, and canonical == og:url == the page URL", async ({
    page,
  }) => {
    await page.goto(DEMO_DRAFT);

    // Absolute URLs are always built from astro.config's `site`
    // (https://henrichsen.dev), never the preview server's own origin —
    // that's the whole point of deriving them from Astro.site instead of
    // Astro.url.
    const SITE = "https://henrichsen.dev";
    const [ogImage, ogUrl, canonical] = await Promise.all([
      page.locator('meta[property="og:image"]').getAttribute("content"),
      page.locator('meta[property="og:url"]').getAttribute("content"),
      page.locator('link[rel="canonical"]').getAttribute("href"),
    ]);

    expect(ogImage).toBe(`${SITE}/og${DEMO_DRAFT}.png`);
    expect(ogUrl).toBe(`${SITE}${DEMO_DRAFT}`);
    expect(canonical).toBe(`${SITE}${DEMO_DRAFT}`);
  });
});
