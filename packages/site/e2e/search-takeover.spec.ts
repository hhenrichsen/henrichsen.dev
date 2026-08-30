import { test, expect, type Page } from "@playwright/test";
import { buildVocabulary } from "../src/search/vocabulary";
import { contentFrontmatter } from "../src/util/contentIndex";

// playwright.config.ts builds with INCLUDE_DRAFTS=1, so the vocabulary the
// served overlay carries is the drafts-included one.
const vocabulary = buildVocabulary(contentFrontmatter(), true);

async function openSearch(page: Page): Promise<void> {
  await page.goto("/");
  await page.locator(".shell-header__prompt").click();
  await expect(page.locator(".shell-header")).toHaveClass(/shell-header--searching/);
}

/** The rgb() string the browser computes for a theme role. */
function resolveRole(page: Page, role: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  }, role);
}

test("the takeover band, its seam and the results run edge to edge", async ({ page }) => {
  // Wider than --container-max, so a band still capped at the shell column
  // would be visibly narrower than the viewport.
  const viewport = 1600;
  await page.setViewportSize({ width: viewport, height: 900 });
  await openSearch(page);

  await expect(page.locator(".shell-header__searching-label")).toBeVisible();
  await expect(page.locator(".shell-header__esc-chip")).toBeVisible();
  await expect(page.locator(".shell-header__tick").first()).toBeHidden();

  const inner = (await page.locator(".shell-header__inner").boundingBox())!;
  expect(inner.width).toBeCloseTo(viewport, 0);

  const seam = (await page.locator(".shell-header__hairline").boundingBox())!;
  expect(seam.width).toBeCloseTo(viewport, 0);

  await page.locator("[data-search-input]").fill("rust");
  const panel = (await page.locator(".search-overlay__panel").boundingBox())!;
  expect(panel.width).toBeCloseTo(viewport, 0);
  // The seam is the band's last row; the panel starts underneath it.
  expect(panel.y).toBeGreaterThanOrEqual(seam.y + seam.height - 1);

  const column = (await page.locator(".search-overlay__column").boundingBox())!;
  expect(column.width).toBeLessThanOrEqual(860);
  expect(column.x + column.width / 2).toBeCloseTo(viewport / 2, 0);
});

test("the ESC chip closes the takeover", async ({ page }) => {
  await openSearch(page);
  await page.locator(".shell-header__esc-chip").click();
  await expect(page.locator(".shell-header")).not.toHaveClass(/shell-header--searching/);
});

test("the status line prints the count beside the build's filter vocabulary", async ({ page }) => {
  await openSearch(page);
  await page.locator("[data-search-input]").fill("rust type:guide");

  await expect(page.locator(".search-overlay__count")).toContainText(
    /\d+ match(es)? in \d+\.\d+s/,
    { timeout: 10000 },
  );

  const vocab = page.locator(".search-overlay__vocab");
  await expect(vocab.locator(".search-overlay__token--type")).toHaveText(
    vocabulary.values.type.join("|"),
  );
  await expect(vocab.locator(".search-overlay__token--heat")).toHaveText(
    vocabulary.values.heat.join("|"),
  );
  await expect(vocab.locator(".search-overlay__token--tag")).toHaveText("…");
});

test("the hint footer names the keys and stamps the index", async ({ page }) => {
  await openSearch(page);
  const footer = page.locator(".search-overlay__footer");
  await expect(footer).toContainText("↑↓ MOVE · ⏎ OPEN · → COMPLETE · ⌫ CLEAR");
  await expect(footer.locator(".search-overlay__index")).toHaveText(
    `INDEX ${vocabulary.indexDate} · ${vocabulary.documents} DOCUMENTS`,
  );
  expect(vocabulary.documents).toBeGreaterThan(0);
  expect(vocabulary.indexDate).toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
});

test("filter tokens paint in their own colour and the mirror never drifts from the input", async ({
  page,
}) => {
  await openSearch(page);
  const input = page.locator("[data-search-input]");
  await input.fill("rust type:guide heat:cast tag:motion-canvas facet:how-to");

  const mirror = page.locator("[data-search-mirror]");
  await expect(mirror).toHaveText(await input.inputValue());

  for (const [key, role] of [
    ["type", "--yellow-text"],
    ["heat", "--peach-text"],
    ["tag", "--mauve-text"],
    ["facet", "--green-text"],
  ] as const) {
    await expect(mirror.locator(`.search-overlay__token--${key}`)).toHaveCSS(
      "color",
      await resolveRole(page, role),
    );
  }

  // Painted glyphs have to sit on the real ones: same metrics, same scroll.
  const metrics = await page.evaluate(() => {
    const read = (el: Element) => {
      const style = getComputedStyle(el);
      return [style.fontFamily, style.fontSize, style.fontWeight, style.letterSpacing].join("|");
    };
    return {
      input: read(document.querySelector("[data-search-input]")!),
      mirror: read(document.querySelector(".shell-header__mirror")!),
    };
  });
  expect(metrics.mirror).toBe(metrics.input);

  // A query wider than the field scrolls the input; the mirror follows.
  await page.setViewportSize({ width: 900, height: 900 });
  await input.fill(
    "type:guide tag:motion-canvas heat:cast facet:how-to rust parsing environment " +
      "variables in a docker container on github actions with a long tail of free text",
  );
  await expect(mirror).toHaveText(await input.inputValue());
  await expect
    .poll(() =>
      page.evaluate(() => {
        const field = document.querySelector<HTMLInputElement>("[data-search-input]")!;
        const painted = document.querySelector<HTMLElement>(".shell-header__mirror")!;
        return field.scrollLeft > 0 && painted.scrollLeft === field.scrollLeft;
      }),
    )
    .toBe(true);
});

test("the ghost completion is taken with ArrowRight and shows a chip while it stands", async ({
  page,
}) => {
  await openSearch(page);
  const input = page.locator("[data-search-input]");
  const ghost = page.locator("[data-search-ghost]");
  const complete = page.locator("[data-search-complete]");

  await expect(complete).toBeHidden();
  await input.fill("hea");
  await expect(ghost).toHaveText("t:cast");
  await expect(complete).toBeVisible();

  await input.press("ArrowRight");
  await expect(input).toHaveValue("heat:cast");
  await expect(ghost).toHaveText("");
  await expect(complete).toBeHidden();
});

test("Escape leaves search rather than taking the ghost", async ({ page }) => {
  await openSearch(page);
  const input = page.locator("[data-search-input]");
  await input.fill("hea");
  await expect(page.locator("[data-search-ghost]")).toHaveText("t:cast");

  await input.press("Escape");
  await expect(page.locator(".shell-header")).not.toHaveClass(/shell-header--searching/);
  await expect(input).toHaveValue("hea");
});

test("ArrowRight mid-query moves the caret instead of completing", async ({ page }) => {
  await openSearch(page);
  const input = page.locator("[data-search-input]");
  await input.fill("heat:cast rust");
  await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));

  await input.press("ArrowRight");
  await expect(input).toHaveValue("heat:cast rust");
  expect(await input.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(5);
});

test("Backspace clears out of search only from an empty query", async ({ page }) => {
  await openSearch(page);
  const input = page.locator("[data-search-input]");
  await input.fill("hea");
  await input.press("Backspace");
  await expect(input).toHaveValue("he");
  await expect(page.locator(".shell-header")).toHaveClass(/shell-header--searching/);

  await input.press("Backspace");
  await input.press("Backspace");
  await expect(input).toHaveValue("");
  await input.press("Backspace");
  await expect(page.locator(".shell-header")).not.toHaveClass(/shell-header--searching/);
});

test("the active row gets the bordered plate and the peach accent", async ({ page }) => {
  await openSearch(page);
  await page.locator("[data-search-input]").fill("type:guide");
  const active = page.locator('.search-overlay__row[data-active="true"]');
  await expect(active).toHaveCount(1);
  await expect(active).toHaveCSS("border-left-color", await resolveRole(page, "--peach"));
  await expect(active).toHaveCSS("background-color", await resolveRole(page, "--mantle"));
  await expect(page.locator(".search-overlay__row").nth(1)).toHaveCSS(
    "border-left-color",
    "rgba(0, 0, 0, 0)",
  );
});

test.describe("search takeover — light theme", () => {
  test.use({ colorScheme: "light" });

  test("filter tokens take the light theme's darkened roles", async ({ page }) => {
    await openSearch(page);
    await expect(page.locator("html")).toHaveClass(/light/);
    await page.locator("[data-search-input]").fill("type:guide tag:motion-canvas");

    const mirror = page.locator("[data-search-mirror]");
    await expect(mirror.locator(".search-overlay__token--type")).toHaveCSS(
      "color",
      await resolveRole(page, "--yellow-text"),
    );
    await expect(mirror.locator(".search-overlay__token--tag")).toHaveCSS(
      "color",
      await resolveRole(page, "--mauve-text"),
    );
  });
});

test.describe("search takeover — reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("the panel and the dim appear without animating", async ({ page }) => {
    await openSearch(page);
    await page.locator("[data-search-input]").fill("rust");
    const panel = page.locator(".search-overlay__panel");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("animation-name", "none");
    await expect(page.locator(".search-overlay__dim")).toHaveCSS("transition-duration", "0s");
  });
});
