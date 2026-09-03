import { test, expect } from "@playwright/test";
import {
  DEMO_PATH,
  FOOTNOTE_CHUNK_PATTERN,
  GARDEN_CHUNK_PATTERN,
  GARDEN_SHARD_PATTERN,
} from "./helpers";

// The "Connections" section on the code-frames demo post exercises the whole
// garden run — wikilinks, both transclusion plates, and the edge that puts a
// "Linked from" row on the other testbed (see
// packages/site/src/fixtures/content/blog/2026/code-frames-demo.mdx and
// packages/site/src/fixtures/content/guides/garden-demo.mdx).

const GARDEN_PATH = "/guide/garden-demo";

// Bare external prose links on the demo post. The fetch stage's committed
// cache describes both (src/data/external/link-metadata.fixture.json), and
// the site's own transclusion also quotes the second one.
const INDIEWEB_LINK = '.e-content a[href="https://indieweb.org/Webmention"]';
const JVNS_LINK =
  '.e-content p a[href^="https://jvns.ca/blog/2021/06/08/reasons"]';

test.describe("wikilinks", () => {
  test("a resolved link carries the target's title and navigates to it", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const link = page.locator("#connections + p a.garden-link").first();
    await expect(link).toHaveText("Garden Demo");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${GARDEN_PATH}$`));
    await expect(page.locator("h1")).toHaveText("Garden Demo");
  });

  test("a heading link reads as its section and lands on that heading's id", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const link = page.locator('#connections + p a.garden-link[href$="#pruning"]');
    await expect(link).toHaveText("§ Pruning");
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${GARDEN_PATH}#pruning$`));
    await expect(page.locator("h2#pruning")).toBeInViewport();
  });

  test("an aliased link says what the sentence needs", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await expect(page.getByRole("link", { name: "the other testbed" })).toBeVisible();
  });

  test("an unresolved link is visible in the prose and is not a link", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const broken = page.locator(".garden-link--broken");
    await expect(broken).toHaveText("no-such-entry");
    await expect(broken).toHaveCount(1);
    expect(await broken.evaluate((el) => el.tagName)).toBe("SPAN");
    // A treatment of its own, not the resolved link's color.
    const [brokenColor, linkColor] = await Promise.all([
      broken.evaluate((el) => getComputedStyle(el).color),
      page.locator("a.garden-link").first().evaluate((el) => getComputedStyle(el).color),
    ]);
    expect(brokenColor).not.toBe(linkColor);
  });
});

test.describe("transclusion plates", () => {
  test("the internal plate carries the source, the pulled prose, and a version chip", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const plate = page.locator(".transclude--internal");
    await expect(plate).toBeVisible();
    await expect(plate.locator(".transclude__tag")).toHaveText("FROM THIS SITE");
    await expect(plate.locator(".transclude__source")).toHaveText("Garden Demo § Grafting");
    await expect(plate.locator(".transclude__open")).toHaveAttribute(
      "href",
      `${GARDEN_PATH}#grafting`,
    );
    await expect(plate.locator(".transclude__body")).toContainText("A graft takes a cutting");
    await expect(plate.locator(".transclude__version")).toHaveText(/^V[0-9A-F]{4}$/);
    await expect(plate.locator(".transclude__asof")).toContainText("AS OF");
  });

  test("an embed inside the pulled section is a plain link, not a nested plate", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const body = page.locator(".transclude--internal .transclude__body");
    await expect(body.locator(".transclude")).toHaveCount(0);
    await expect(body.locator("a.garden-link")).toHaveText("§ Pruning");
  });

  test("the external plate carries the domain, the excerpt, and the retrieved date", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const plate = page.locator(".transclude--external");
    await expect(plate.locator(".transclude__tag")).toHaveText("EXTERNAL");
    await expect(plate.locator(".transclude__source")).toHaveText("jvns.ca");
    await expect(plate.locator(".transclude__open")).toHaveAttribute(
      "href",
      /^https:\/\/jvns\.ca\//,
    );
    await expect(plate.locator(".transclude__body")).toContainText("mental");
    await expect(plate.locator(".transclude__retrieved")).toHaveText("RETRIEVED 2026.08.14");
  });

  test("both plates are REF figures with anchors and caption lines", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await expect(page.locator("#ref-01.transclude--internal")).toBeVisible();
    await expect(page.locator("#ref-02.transclude--external")).toBeVisible();
    await expect(page.locator('a.figure-number[href="#ref-01"]')).toHaveText("REF 01");
    await expect(page.locator('a.figure-number[href="#ref-02"]')).toHaveText("REF 02");
    await expect(page.locator("#ref-02 .figure-number-line__caption")).toHaveText(
      "External: attribution, excerpt, retrieved date.",
    );
  });

  test("a plate body is excluded from the search index, so its source owns that prose", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await expect(page.locator(".transclude--internal .transclude__body")).toHaveAttribute(
      "data-pagefind-ignore",
      "",
    );
  });
});

test.describe("backlinks", () => {
  test("the section names the source, its collection color, and the sentence that links here", async ({
    page,
  }) => {
    await page.goto(GARDEN_PATH);
    const section = page.locator(".backlinks");
    await expect(section.locator("h2#linked-from")).toContainText("Linked from");
    await expect(section.locator(".backlinks__count")).toHaveText("01");

    const row = section.locator(".backlinks__row");
    await expect(row).toHaveCount(1);
    await expect(row.locator(".backlinks__title")).toHaveText("Code Frames Demo");
    await expect(row.locator(".backlinks__title")).toHaveAttribute("href", DEMO_PATH);
    await expect(row.locator(".backlinks__type")).toHaveText("blog");
    await expect(row.locator(".backlinks__quote")).toContainText("A bare slug takes the target");
    await expect(row.locator(".backlinks__mark")).toHaveText("Garden Demo");

    const [border, peach] = await Promise.all([
      row.evaluate((el) => getComputedStyle(el).borderLeftColor),
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--peach").trim(),
      ),
    ]);
    expect(border).not.toBe("rgba(0, 0, 0, 0)");
    expect(peach).not.toBe("");
  });

  test("the section is absent entirely on a page nothing links to", async ({ page }) => {
    await page.goto("/blog/2025/building-a-new-site-in-may");
    await expect(page.locator(".backlinks")).toHaveCount(0);
    await expect(page.locator("#linked-from")).toHaveCount(0);
  });

  test("it follows the footnotes the article generated, and leads the mentions", async ({
    page,
  }) => {
    await page.goto(GARDEN_PATH);
    const order = await page.evaluate(() =>
      [...document.querySelectorAll(".e-content h2")].map((h) => h.id),
    );
    expect(order.slice(-3)).toEqual(["footnotes", "linked-from", "from-around-the-web"]);
  });

  test("the seam rail lists it like any other section", async ({ page }) => {
    await page.goto(GARDEN_PATH);
    await expect(
      page.locator('.seam-rail__panel .seam-rail__link[href="#linked-from"]'),
    ).toHaveText("Linked from");
  });
});

test.describe("mentions", () => {
  test("each plate names its source, its date, and how the mention arrived", async ({ page }) => {
    await page.goto(GARDEN_PATH);
    const section = page.locator(".mentions");
    await expect(section.locator("h2#from-around-the-web")).toContainText("From around the web");
    await expect(section.locator(".mentions__count")).toHaveText("02");

    const plates = section.locator(".mentions__plate");
    await expect(plates).toHaveCount(2);
    const bridgy = plates.first();
    await expect(bridgy.locator(".mentions__source")).toHaveText("EXAMPLE.SOCIAL/@FIXTURE");
    await expect(bridgy.locator(".mentions__source")).toHaveAttribute(
      "href",
      "https://example.social/@fixture/1",
    );
    await expect(bridgy.locator(".mentions__date")).toHaveText("2026.08.02");
    await expect(bridgy.locator(".mentions__kind")).toHaveText("VIA BRIDGY · MASTODON");
    await expect(bridgy.locator(".mentions__quote")).toContainText("came in over Bridgy");
    await expect(plates.nth(1).locator(".mentions__kind")).toHaveText("MENTION");

    // The dot takes the source's own colour, not the section header's.
    const [tick, peach] = await Promise.all([
      bridgy.locator(".mentions__tick").evaluate((el) => getComputedStyle(el).backgroundColor),
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--peach").trim(),
      ),
    ]);
    expect(tick).not.toBe("rgba(0, 0, 0, 0)");
    expect(peach).not.toBe("");
  });

  test("another site's prose is that site's to index, not this one's", async ({ page }) => {
    await page.goto(GARDEN_PATH);
    await expect(page.locator(".mentions")).toHaveAttribute("data-pagefind-ignore", "");
  });

  test("the seam rail lists it like any other section", async ({ page }) => {
    await page.goto(GARDEN_PATH);
    await expect(
      page.locator('.seam-rail__panel .seam-rail__link[href="#from-around-the-web"]'),
    ).toHaveText("From around the web");
  });

  test("the section is absent entirely on a page nothing mentions", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await expect(page.locator(".mentions")).toHaveCount(0);
    await expect(page.locator("#from-around-the-web")).toHaveCount(0);
  });
});

test("everything above is static HTML — no script needed, and none added", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();

  await page.goto(DEMO_PATH);
  await expect(page.locator("a.garden-link").first()).toBeVisible();
  await expect(page.locator(".garden-link--broken")).toBeVisible();
  await expect(page.locator(".transclude--internal .transclude__body")).toContainText(
    "A graft takes a cutting",
  );
  await expect(page.locator(".transclude--external .transclude__body")).toContainText("mental");

  await page.goto(GARDEN_PATH);
  await expect(page.locator(".backlinks__quote")).toBeVisible();
  await expect(page.locator(".mentions__quote").first()).toBeVisible();

  await context.close();
});

test("the garden adds no chunk of its own to a page that carries it", async ({ page }) => {
  const scripts: string[] = [];
  page.on("request", (req) => {
    if (req.resourceType() === "script") scripts.push(req.url());
  });

  await page.goto("/blog/2025/building-a-new-site-in-may");
  await page.waitForLoadState("networkidle");
  const baseline = new Set(scripts.map((url) => url.replace(/\.[^./]+\.js$/, ".js")));

  scripts.length = 0;
  await page.goto(GARDEN_PATH);
  await page.waitForLoadState("networkidle");
  // The footnote-card chunk (and the popover core it imports) is the aside's,
  // not the garden's — this page carries one so the Footnotes/Linked-from
  // order has something to order.
  const withGarden = scripts
    .filter((url) => !FOOTNOTE_CHUNK_PATTERN.test(url))
    .map((url) => url.replace(/\.[^./]+\.js$/, ".js"));

  expect(withGarden.filter((url) => !baseline.has(url))).toEqual([]);
});

test.describe("hover cards", () => {
  const card = ".garden-card";

  test("a resolved link previews the entry it points at", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator("#connections + p a.garden-link").first().hover();

    const preview = page.locator(`${card}--internal`);
    await expect(preview).toBeVisible();
    await expect(preview.locator(".garden-card__kicker")).toHaveText(/GUIDE.*2026\.08\.20.*MIN/);
    await expect(preview.locator(".garden-card__title")).toHaveText("Garden Demo");
    await expect(preview.locator(".garden-card__excerpt")).toContainText("Second testbed");
  });

  test("a heading link previews the section, with what that section holds", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator('#connections + p a.garden-link[href$="#pruning"]').hover();

    const preview = page.locator(`${card}--heading`);
    await expect(preview).toBeVisible();
    await expect(preview.locator(".garden-card__kicker")).toHaveText(/GARDEN DEMO.*§ PRUNING/);
    await expect(preview.locator(".garden-card__excerpt")).toContainText("Cuts that remove");
    await expect(preview.locator(".garden-card__meta")).toHaveText(/^H2 · \d+ [A-Z]/);
    // A section preview is the section, not the whole entry.
    await expect(preview.locator(".garden-card__title")).toHaveCount(0);
  });

  test("a bare external link previews what the fetch stage read there", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator(INDIEWEB_LINK).hover();

    const preview = page.locator(`${card}--external`);
    await expect(preview).toBeVisible();
    await expect(preview.locator(".garden-card__kicker")).toHaveText(/INDIEWEB\.ORG.*EXTERNAL/);
    await expect(preview.locator(".garden-card__dot")).toBeVisible();
    await expect(preview.locator(".garden-card__title")).toHaveText("Webmention");
    await expect(preview.locator(".garden-card__excerpt")).toContainText("web standard");
    await expect(preview.locator(".garden-card__meta")).toHaveText("RETRIEVED 2026.08.29");
    // Another site's sentence takes the quotation rail.
    const rail = await preview
      .locator(".garden-card__excerpt")
      .evaluate((el) => getComputedStyle(el).borderLeftWidth);
    expect(rail).toBe("2px");
  });

  test("a quote this site chose outranks the destination's own blurb", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator(JVNS_LINK).hover();

    const preview = page.locator(`${card}--external`);
    await expect(preview).toBeVisible();
    await expect(preview.locator(".garden-card__excerpt")).toContainText("mental model");
    await expect(preview.locator(".garden-card__title")).toHaveText(/productivity and velocity/);
    await expect(preview.locator(".garden-card__meta")).toHaveText("RETRIEVED 2026.08.14");
  });

  test("an external link nothing was fetched for stays a plain link", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator('.e-content a[href="https://example.test/black-hat-2026"]').hover();
    await expect(page.locator(card)).toHaveCount(0);
  });

  test("chrome that already names its destination gets no card", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // The plate header's own link: the content it points at is already on
    // the page, right underneath it.
    await page.locator(".transclude--external .transclude__open").hover();
    await expect(page.locator(card)).toHaveCount(0);

    // A footnote row is chrome too, so its links are not triggers either.
    await page.locator('.footnotes a[href="https://example.test/rehype-typeset"]').hover();
    await expect(page.locator(card)).toHaveCount(0);
  });

  test("no chunk reaches the page before a reader shows intent", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (req) => requests.push(req.url()));

    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");
    expect(requests.filter((url) => GARDEN_CHUNK_PATTERN.test(url))).toEqual([]);

    await page.locator("#connections + p a.garden-link").first().hover();
    await expect(page.locator(card)).toBeVisible();
    expect(requests.filter((url) => GARDEN_CHUNK_PATTERN.test(url))).toHaveLength(1);
  });

  test("Escape dismisses it, and so does a click elsewhere", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const link = page.locator("#connections + p a.garden-link").first();

    await link.hover();
    await expect(page.locator(card)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(card)).toHaveCount(0);

    // A dismissed card stays dismissed until the pointer leaves and comes
    // back, so this is a fresh hover rather than a re-assertion of the old one.
    await page.locator("h1").hover();
    await link.hover();
    await expect(page.locator(card)).toBeVisible();
    await page.locator("h1").click();
    await expect(page.locator(card)).toHaveCount(0);
  });

  test("the card never gets between the reader and the link", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const link = page.locator("#connections + p a.garden-link").first();
    await link.hover();
    await expect(page.locator(card)).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${GARDEN_PATH}$`));
  });

  test("the seam is the tell, and it follows the theme", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const seam = page.locator(`${card}__seam`);
    const gradient = () => seam.evaluate((el) => getComputedStyle(el).backgroundImage);

    const setTheme = (theme: "mocha" | "latte") =>
      page.evaluate((t) => document.documentElement.classList.toggle("light", t === "latte"), theme);

    await setTheme("mocha");
    await page.locator("#connections + p a.garden-link").first().hover();
    await expect(page.locator(`${card}--internal`)).toBeVisible();
    const internal = await gradient();

    await page.locator(INDIEWEB_LINK).hover();
    await expect(page.locator(`${card}--external`)).toBeVisible();
    const external = await gradient();
    expect(external).not.toBe(internal);

    await setTheme("latte");
    expect(await gradient()).not.toBe(external);
  });
});

test.describe("hover-card shards", () => {
  // A guide with prose, and nothing in it the garden can describe: no
  // wikilinks, and no external link the fetch stage has metadata for.
  const TRIGGERLESS_PATH = "/guide/motion-canvas-monorepo";

  test("the page fetches its own shard, once, and nothing else garden-shaped", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (req) => requests.push(req.url()));

    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");

    const shard = await page.locator("body").getAttribute("data-garden");
    expect(shard).toMatch(/^\/garden\/blog\/2026\/code-frames-demo-[0-9a-f]{16}\.json$/);
    expect(
      requests.filter((url) => GARDEN_SHARD_PATTERN.test(url)).map((url) => new URL(url).pathname),
    ).toEqual([shard]);
  });

  test("it waits for the load event, so it never competes with the render", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");

    const timing = await page.evaluate(() => {
      const [navigation] = performance.getEntriesByType(
        "navigation",
      ) as PerformanceNavigationTiming[];
      const shard = performance
        .getEntriesByType("resource")
        .find((entry) => /\/garden\/\S+\.json$/.test(entry.name));
      return shard ? { started: shard.startTime, loaded: navigation.loadEventEnd } : null;
    });

    expect(timing).not.toBeNull();
    expect(timing!.loaded).toBeGreaterThan(0);
    expect(timing!.started).toBeGreaterThanOrEqual(timing!.loaded);
  });

  test("a hover that beats the prefetch joins it, rather than fetching twice", async ({ page }) => {
    const requests: string[] = [];
    await page.route(/\/garden\/\S+\.json$/, async (route) => {
      requests.push(route.request().url());
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });

    await page.goto(DEMO_PATH);
    await page.locator("#connections + p a.garden-link").first().hover();
    await expect(page.locator(".garden-card")).toBeVisible();
    expect(requests).toHaveLength(1);
  });

  test("a page the garden can say nothing about carries no shard and fetches none", async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (req) => requests.push(req.url()));

    await page.goto(TRIGGERLESS_PATH);
    await page.waitForLoadState("networkidle");

    await expect(page.locator("body")).not.toHaveAttribute("data-garden");
    expect(
      requests.filter((url) => GARDEN_SHARD_PATTERN.test(url) || GARDEN_CHUNK_PATTERN.test(url)),
    ).toEqual([]);
  });
});

test.describe("hover cards — reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("the card arrives without an entrance", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.locator("#connections + p a.garden-link").first().hover();
    const card = page.locator(".garden-card");
    await expect(card).toBeVisible();
    expect(await card.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  });
});

test.describe("hover cards — touch", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("the first tap opens the card and the second follows the link", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const link = page.locator("#connections + p a.garden-link").first();

    await link.tap();
    await expect(page.locator(".garden-card")).toBeVisible();
    expect(page.url()).toContain(DEMO_PATH);

    await link.tap();
    await expect(page).toHaveURL(new RegExp(`${GARDEN_PATH}$`));
  });
});
