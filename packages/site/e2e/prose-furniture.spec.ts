import { test, expect } from "@playwright/test";
import { DEMO_PATH, FOOTNOTE_CHUNK_PATTERN } from "./helpers";

test("the footnote card chunk loads only on pages that carry markers", async ({ page }) => {
  const requestUrls: string[] = [];
  page.on("request", (req) => requestUrls.push(req.url()));

  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".footnote-marker")).toHaveCount(0);
  expect(requestUrls.some((url) => FOOTNOTE_CHUNK_PATTERN.test(url))).toBe(false);

  // Loading a page that does have markers is what pulls the chunk in —
  // confirms the assertion above is meaningful rather than the pattern
  // never matching anything.
  await page.goto(DEMO_PATH);
  await expect
    .poll(() => requestUrls.some((url) => FOOTNOTE_CHUNK_PATTERN.test(url)), { timeout: 10000 })
    .toBe(true);
});

// The "Prose furniture" section on the code-frames demo post exercises every
// component from packages/plugins/src/remark-margin-footnotes.ts, remark-admonition.ts,
// remark-quote-attribution.ts, remark-figure.ts, and remark-table-wrap.ts in
// one page (see packages/site/src/fixtures/content/blog/2026/code-frames-demo.mdx).

test.describe("footnotes — marker, margin note, tap card, collected section", () => {
  test("with JS disabled the marker is a plain anchor into the collected section, and back again", async ({
    browser,
  }) => {
    // reducedMotion swaps global.css's smooth scroll for an instant jump, so
    // the anchor lands without a mid-animation actionability race.
    const context = await browser.newContext({
      javaScriptEnabled: false,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto(DEMO_PATH);

    const marker = page.locator(".footnote-marker__link").first();
    await expect(marker).toHaveAttribute("href", "#footnote-1");

    await marker.click();
    await expect(page).toHaveURL(new RegExp("#footnote-1$"));
    const row = page.locator("#footnote-1");
    await expect(row).toBeVisible();
    await expect(row.locator(".footnote__body")).toContainText("the marker at the end of");

    await row.locator(".footnote__back").click();
    await expect(page).toHaveURL(new RegExp("#footnote-ref-1$"));
    await expect(page.locator("#footnote-ref-1")).toBeVisible();

    await context.close();
  });

  test("the collected section is a generated h2 that the seam rail lists like any other", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await expect(page.locator(".e-content h2#footnotes .heading-text")).toHaveText("Footnotes");
    await expect(page.locator(".footnotes .footnote")).toHaveCount(3);
    // Named notes carry the italic serif title; the unnamed one has none.
    await expect(page.locator("#footnote-1 .footnote__name")).toHaveText("On the margin form");
    await expect(page.locator("#footnote-2 .footnote__name")).toHaveCount(0);
    await expect(page.locator("#footnote-3 .footnote__name")).toHaveText("On copyright");
  });

  test.describe("wide viewport (>=1680px margin-note breakpoint)", () => {
    test.use({ viewport: { width: 1900, height: 1200 } });

    test("the note sets in the gutter outside the article column's right edge", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const note = page.locator(".footnote-note").first();
      const content = page.locator(".e-content");
      await expect(note).toBeVisible();

      const [noteBox, contentBox] = await Promise.all([note.boundingBox(), content.boundingBox()]);
      expect(noteBox).not.toBeNull();
      expect(contentBox).not.toBeNull();
      expect(noteBox!.x).toBeGreaterThanOrEqual(contentBox!.x + contentBox!.width - 1);
    });

    test("the note sits level with the paragraph its marker is in", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const marker = page.locator(".footnote-marker__link").first();
      const paragraph = page.locator(".e-content p", { has: marker }).first();
      const note = page.locator(".footnote-note").first();

      const [paragraphBox, noteBox] = await Promise.all([
        paragraph.boundingBox(),
        note.boundingBox(),
      ]);
      expect(paragraphBox).not.toBeNull();
      expect(noteBox).not.toBeNull();
      // Static position: the note lands where it would have in flow, i.e.
      // immediately after the paragraph carrying its marker.
      expect(noteBox!.y).toBeGreaterThanOrEqual(paragraphBox!.y - 1);
      expect(noteBox!.y).toBeLessThanOrEqual(paragraphBox!.y + paragraphBox!.height + 40);
    });

    test("two notes whose markers are close together stack rather than overlap", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const first = page.locator(".footnote-note").nth(0);
      const second = page.locator(".footnote-note").nth(1);
      const [firstBox, secondBox] = await Promise.all([first.boundingBox(), second.boundingBox()]);
      expect(firstBox).not.toBeNull();
      expect(secondBox).not.toBeNull();

      const overlapsY =
        firstBox!.y < secondBox!.y + secondBox!.height &&
        firstBox!.y + firstBox!.height > secondBox!.y;
      // Same horizontal column (both margin notes) — only the vertical
      // axis matters for the stacking pass.
      expect(overlapsY).toBe(false);
    });

    test("the collected section stays visible here too — it's the marker's link target at every width", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      await expect(page.locator("#footnote-1")).toBeVisible();
    });

    test("the marker keeps its plain-anchor behaviour where the note is already in the margin", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      await page.locator(".footnote-marker__link").first().click();
      await expect(page.locator(".footnote-note--card")).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp("#footnote-1$"));
    });
  });

  test.describe("narrow viewport (below the breakpoint) — tap card", () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test("the margin note is hidden until a marker opens it as a card", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const note = page.locator("#footnote-note-1");
      await expect(note).not.toBeVisible();

      const marker = page.locator(".footnote-marker__link").first();
      await marker.click();
      await expect(note).toBeVisible();
      await expect(note).toHaveClass(/footnote-note--card/);
      await expect(marker).toHaveAttribute("aria-expanded", "true");
      await expect(marker).toHaveAttribute("aria-controls", "footnote-note-1");
    });

    test("the card is anchored just below its marker", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const marker = page.locator(".footnote-marker__link").first();
      await marker.click();
      const note = page.locator("#footnote-note-1");
      await expect(note).toBeVisible();

      const [markerBox, noteBox] = await Promise.all([marker.boundingBox(), note.boundingBox()]);
      expect(markerBox).not.toBeNull();
      expect(noteBox).not.toBeNull();
      expect(noteBox!.y).toBeGreaterThan(markerBox!.y);
      expect(noteBox!.y - (markerBox!.y + markerBox!.height)).toBeLessThan(30);
      const markerCenter = markerBox!.x + markerBox!.width / 2;
      expect(markerCenter).toBeGreaterThanOrEqual(noteBox!.x - 1);
      expect(markerCenter).toBeLessThanOrEqual(noteBox!.x + noteBox!.width + 1);
    });

    test("the active marker inverts while its card is open", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const marker = page.locator(".footnote-marker__link").first();
      const resting = await marker.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(resting).toBe("rgba(0, 0, 0, 0)");

      await marker.click();
      await expect(page.locator("#footnote-note-1")).toBeVisible();
      const active = await marker.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(active).not.toBe(resting);
    });

    test("a tap outside, a second tap on the marker, and Escape each dismiss it", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const marker = page.locator(".footnote-marker__link").first();
      const note = page.locator("#footnote-note-1");

      await marker.click();
      await expect(note).toBeVisible();
      await page.locator(".post-plate__title").click();
      await expect(note).not.toBeVisible();
      await expect(marker).toHaveAttribute("aria-expanded", "false");

      await marker.click();
      await expect(note).toBeVisible();
      await marker.click();
      await expect(note).not.toBeVisible();

      await marker.click();
      await expect(note).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(note).not.toBeVisible();
      await expect(marker).toBeFocused();
    });

    test("the card's own TAP TO DISMISS control closes it, unlike any other tap inside", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const marker = page.locator(".footnote-marker__link").first();
      const note = page.locator("#footnote-note-1");

      await marker.click();
      await expect(note).toBeVisible();

      // A tap on the note's prose leaves the card open.
      await note.locator(".footnote-note__body").click();
      await expect(note).toBeVisible();

      const dismiss = note.locator(".footnote-note__dismiss");
      await expect(dismiss).toBeVisible();
      await dismiss.click();
      await expect(note).not.toBeVisible();
      await expect(marker).toHaveAttribute("aria-expanded", "false");
      await expect(marker).toBeFocused();
      expect(new URL(page.url()).hash).toBe("");
    });

    test("the dismiss control is a real button, and only reachable in card mode", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const dismiss = page.locator("#footnote-note-1 .footnote-note__dismiss");
      await expect(dismiss).toHaveJSProperty("tagName", "BUTTON");
      await expect(dismiss).not.toBeVisible();
    });

    test("the marker never navigates away while JS is handling it", async ({ page }) => {
      await page.goto(DEMO_PATH);
      await page.locator(".footnote-marker__link").first().click();
      expect(new URL(page.url()).hash).toBe("");
    });
  });

  test.describe("pagefind", () => {
    interface PagefindSearchResult {
      data(): Promise<{ url: string }>;
    }
    interface PagefindApi {
      init(): Promise<void>;
      search(query: string | null): Promise<{ results: PagefindSearchResult[] }>;
    }

    test("a note's body is indexed once — the margin duplicate is pagefind-ignored", async ({
      page,
    }) => {
      await page.goto(DEMO_PATH);
      const urls = await page.evaluate(async () => {
        // @ts-expect-error pagefind.js is a generated build artifact with no
        // published type declarations.
        const pagefind = (await import("/pagefind/pagefind.js")) as PagefindApi;
        await pagefind.init();
        const response = await pagefind.search("justify hyphenate rules were worked out first");
        const entries = await Promise.all(response.results.map((r) => r.data()));
        return entries.map((e) => e.url);
      });

      const paths = urls.map((url) => new URL(url, "http://example.test").pathname);
      expect(paths.filter((p) => p.includes("code-frames-demo"))).toHaveLength(1);
    });
  });
});

test.describe("admonitions", () => {
  test("renders the kind label and a color indicator for each kind", async ({ page }) => {
    await page.goto(DEMO_PATH);
    // `:::warning` keeps its directive name/class, but the displayed label
    // reads CAUTION.
    const labels: Record<string, string> = {
      note: "NOTE",
      tip: "TIP",
      warning: "CAUTION",
      danger: "DANGER",
    };
    for (const [kind, label] of Object.entries(labels)) {
      const admonition = page.locator(`.admonition--${kind}`);
      await expect(admonition).toBeVisible();
      await expect(admonition.locator(".admonition__dot")).toBeAttached();
      await expect(admonition.locator(".admonition__kind")).toHaveText(label);
    }
  });

  test("renders the optional custom title next to the kind label", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const tip = page.locator(".admonition--tip");
    await expect(tip.locator(".admonition__title")).toHaveText("Cache the expensive part");
  });

  test("caution/danger show a diagonal hazard-stripe band behind their header", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    for (const kind of ["warning", "danger"]) {
      const header = page.locator(`.admonition--${kind} .admonition__header`);
      const backgroundImage = await header.evaluate((el) => getComputedStyle(el).backgroundImage);
      expect(backgroundImage).toContain("gradient");
    }
    // note/tip stay quiet — no hazard band.
    const noteHeader = page.locator(".admonition--note .admonition__header");
    const noteBackground = await noteHeader.evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(noteBackground).toBe("none");
  });

  test("danger's custom-title slot doubles as a secondary hazard label", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const danger = page.locator(".admonition--danger");
    await expect(danger.locator(".admonition__title")).toHaveText("Destructive");
  });

  test("the color dot's bounding-box center matches the kind label's, for every kind", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    for (const kind of ["note", "tip", "warning", "danger"]) {
      const header = page.locator(`.admonition--${kind} .admonition__header`);
      const [dotBox, kindBox] = await Promise.all([
        header.locator(".admonition__dot").boundingBox(),
        header.locator(".admonition__kind").boundingBox(),
      ]);
      expect(dotBox).not.toBeNull();
      expect(kindBox).not.toBeNull();
      const dotCenter = dotBox!.y + dotBox!.height / 2;
      const kindCenter = kindBox!.y + kindBox!.height / 2;
      expect(Math.abs(dotCenter - kindCenter)).toBeLessThan(1.5);
    }
  });

  test("the kind label and a custom title align in the header row", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const tip = page.locator(".admonition--tip .admonition__header");
    const [kindBox, titleBox] = await Promise.all([
      tip.locator(".admonition__kind").boundingBox(),
      tip.locator(".admonition__title").boundingBox(),
    ]);
    expect(kindBox).not.toBeNull();
    expect(titleBox).not.toBeNull();
    // Both runs' bounding-box centers should coincide: the header centers
    // its items (align-items: center) and pins both labels to one
    // font-size, so their line boxes — and therefore centers — match.
    const kindCenter = kindBox!.y + kindBox!.height / 2;
    const titleCenter = titleBox!.y + titleBox!.height / 2;
    expect(Math.abs(kindCenter - titleCenter)).toBeLessThan(1);
  });
});

test.describe("attributed quote", () => {
  test("renders a footer with the link intact and no literal leading --", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const footer = page.locator(".quote__attribution");
    await expect(footer).toBeVisible();
    await expect(footer).toContainText("Eric Wallace");

    const link = footer.locator("a");
    await expect(link).toHaveAttribute("href", "https://example.test/black-hat-2026");

    const text = await footer.evaluate((el) => el.textContent ?? "");
    expect(text.trimStart().startsWith("--")).toBe(false);
  });

  test("the attribution reads in the microlabel register — glowing dot, mono uppercase, peach link", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const footer = page.locator(".quote__attribution");

    const dot = await footer.evaluate((el) => {
      const style = getComputedStyle(el, "::before");
      return {
        content: style.content,
        width: style.width,
        background: style.backgroundColor,
        shadow: style.boxShadow,
      };
    });
    expect(dot.content).not.toBe("none");
    expect(dot.width).toBe("6px");
    expect(dot.shadow).not.toBe("none");

    const [peach, dotBackground, transform, tracking, family] = await Promise.all([
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue("--peach").trim(),
      ),
      Promise.resolve(dot.background),
      footer.evaluate((el) => getComputedStyle(el).textTransform),
      footer.evaluate((el) => getComputedStyle(el).letterSpacing),
      footer.evaluate((el) => getComputedStyle(el).fontFamily),
    ]);
    expect(peach.length).toBeGreaterThan(0);
    expect(dotBackground).not.toBe("rgba(0, 0, 0, 0)");
    expect(transform).toBe("uppercase");
    expect(family).toContain("Ellograph");
    // 0.12em at the footer's own size.
    const size = await footer.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(parseFloat(tracking)).toBeCloseTo(size * 0.12, 1);

    // The uppercase is a CSS transform — the authored text is never rewritten.
    const authored = await footer.evaluate((el) => el.textContent ?? "");
    expect(authored).toContain("Eric Wallace");

    const linkColor = await footer.locator("a").evaluate((el) => getComputedStyle(el).color);
    const peachColor = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--peach)";
      document.body.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    });
    expect(linkColor).toBe(peachColor);
  });

  test("the attribution wraps as one inline run, not per-element boxes", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const footer = page.locator(".quote__attribution");
    const text = footer.locator(".quote__attribution-text");

    // One flex item holds all of it; the dot is the only other child.
    await expect(text).toHaveCount(1);
    const display = await text.evaluate((el) => getComputedStyle(el).display);
    expect(display).not.toContain("flex");
    const childCount = await footer.evaluate((el) => el.children.length);
    expect(childCount).toBe(1);

    // Narrow enough to force wrapping: the name and the link must share
    // line boxes rather than each wrapping at its own box edge.
    await page.setViewportSize({ width: 380, height: 900 });
    const [textBox, linkBox] = await Promise.all([
      text.boundingBox(),
      footer.locator("a").boundingBox(),
    ]);
    expect(textBox!.height).toBeGreaterThan(20);
    // The link sits inside the run's own box, on one of its lines — not in
    // a separate column of its own beside the author text.
    expect(linkBox!.x).toBeGreaterThanOrEqual(textBox!.x - 1);
    expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(textBox!.x + textBox!.width + 1);
    expect(linkBox!.height).toBeLessThan(textBox!.height + 1);
  });

  test("the quote's rail and opening glyph are unchanged", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const quote = page.locator(".e-content blockquote").first();
    const [borderWidth, glyph] = await Promise.all([
      quote.evaluate((el) => getComputedStyle(el).borderLeftWidth),
      quote.evaluate((el) => getComputedStyle(el, "::before").content),
    ]);
    expect(borderWidth).toBe("2px");
    expect(glyph).toContain("“");
  });

  test("a plain quote with no attribution line renders with no footer", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const plainQuote = page.locator("blockquote", { hasText: "some are just quotes" });
    await expect(plainQuote).toBeVisible();
    await expect(plainQuote.locator(".quote__attribution")).toHaveCount(0);
  });
});

test.describe("tables", () => {
  test("a wide table scrolls inside its own wrapper, not the page body", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const wrapper = page.locator(".table-wrap", { hasText: "alphabravocharliedelta" });
    await expect(wrapper).toBeAttached();

    const overflowsWrapper = await wrapper.evaluate(
      (el) => el.scrollWidth > el.clientWidth,
    );
    expect(overflowsWrapper).toBe(true);

    const bodyFits = await page.evaluate(
      () => document.body.scrollWidth <= document.body.clientWidth,
    );
    expect(bodyFits).toBe(true);
  });

  test("keeps the header band and alignment attrs", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const wrapper = page.locator(".table-wrap", { hasText: "Signal" });
    await expect(wrapper.locator("thead th").first()).toHaveText("Signal");
    const notesCell = wrapper.locator("td", { hasText: "from" }).first();
    const align = await notesCell.evaluate((el) => getComputedStyle(el).textAlign);
    expect(align).toBe("right");
  });

  test("the scroll region is a bordered plate with a scanlined crust header band", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const wrapper = page.locator(".table-wrap", { hasText: "Signal" });
    const border = await wrapper.evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(border).toBe("1px");

    const th = wrapper.locator("thead th").first();
    const [background, image] = await Promise.all([
      th.evaluate((el) => getComputedStyle(el).backgroundColor),
      th.evaluate((el) => getComputedStyle(el).backgroundImage),
    ]);
    // Same chrome recipe as the code-shell bar: crust under CRT scanlines.
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
    expect(image).toContain("repeating-linear-gradient");
  });

  test("tables are theme-aware, not pinned the way the code frames are", async ({ page }) => {
    const bands: string[] = [];
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(DEMO_PATH);
      bands.push(
        await page
          .locator(".table-wrap thead th")
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor),
      );
    }
    expect(bands[0]).not.toBe(bands[1]);
  });

  test("a cell whose whole content is a number is set in the mono; prose cells are not", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const wrapper = page.locator(".table-wrap", { hasText: "Signal" });
    const numeric = wrapper.locator("td.table-num");
    // `1`, `12.5%`, `1,024` — but not `3 frames` (a number with a unit) or
    // any of the prose/code cells.
    await expect(numeric).toHaveCount(3);
    await expect(numeric.nth(2)).toHaveText("1,024");
    await expect(wrapper.locator("td", { hasText: "3 frames" })).not.toHaveClass(/table-num/);

    const [numericFont, proseFont] = await Promise.all([
      numeric.first().evaluate((el) => getComputedStyle(el).fontFamily),
      wrapper
        .locator("td", { hasText: "seconds" })
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily),
    ]);
    expect(numericFont).toContain("Ellograph");
    expect(proseFont).not.toBe(numericFont);
  });
});

test.describe("inline chips", () => {
  test("inline code and inline math get a chip background distinct from the paragraph", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const paragraph = page.locator(".e-content p", { hasText: "getColors()" });
    const code = paragraph.locator("code");
    const katex = paragraph.locator(".katex").first();

    const [paragraphBg, codeBg, katexBg] = await Promise.all([
      paragraph.evaluate((el) => getComputedStyle(el).backgroundColor),
      code.evaluate((el) => getComputedStyle(el).backgroundColor),
      katex.evaluate((el) => getComputedStyle(el).backgroundColor),
    ]);

    expect(codeBg).not.toBe(paragraphBg);
    expect(katexBg).not.toBe(paragraphBg);
  });

  test("a code-shell frame's own code keeps no chip background", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const frameCode = page.locator(".code-shell__code").first();
    const bg = await frameCode.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe("rgba(0, 0, 0, 0)");
  });
});

test.describe("figures", () => {
  test("a lone image paragraph with a title renders a FIG number and a figcaption from the title, not alt text", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = page.locator(".prose-figure").first();
    await expect(figure).toBeVisible();
    await expect(figure.locator(".prose-figure__number")).toHaveText("FIG 01");
    const captionText = figure.locator(".prose-figure__caption-text");
    await expect(captionText).toHaveText("Reusing the OG placeholder — any public/ image works here");
    await expect(figure.locator("img")).toHaveAttribute("alt", "OG placeholder");
  });

  test("numbers figures 01 then 02 in document order", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const numbers = page.locator(".prose-figure__number");
    await expect(numbers).toHaveCount(2);
    await expect(numbers.nth(0)).toHaveText("FIG 01");
    await expect(numbers.nth(1)).toHaveText("FIG 02");
  });
});

test.describe("derivation", () => {
  test("renders a header (id + step count) and one row per top-level align step", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const derivation = page.locator(".derivation").first();
    await expect(derivation).toBeVisible();
    await expect(derivation.locator(".derivation__id")).toContainText("04.03.1");
    await expect(derivation.locator(".derivation__count")).toHaveText("3 STEPS");

    const rows = derivation.locator(".derivation__row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).locator(".derivation__label")).toHaveText("S1");
    await expect(rows.nth(1).locator(".derivation__label")).toHaveText("S2");
    await expect(rows.nth(2).locator(".derivation__label")).toHaveText("S3");
  });

  test("the matrix-carrying middle step didn't get split on the matrix's own row separator", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    // 3 steps, not 4 — proof the matrix row inside step 2 wasn't counted as
    // its own top-level step. Its two columns didn't split the row either.
    const derivation = page.locator(".derivation").first();
    await expect(derivation.locator(".derivation__row")).toHaveCount(3);
    await expect(derivation.locator(".derivation__row").nth(1).locator(".derivation__cell")).toHaveCount(2);
  });

  test("the final row is visually emphasized and carries the \\tag number", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const finalRow = page.locator(".derivation").first().locator(".derivation__row").last();
    await expect(finalRow).toHaveClass(/derivation__row--final/);
    await expect(finalRow.locator(".derivation__number")).toHaveText("(1)");
  });

  test("every row's alignment point lands on the same x, tall matrix row included", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const rows = page.locator(".derivation").first().locator(".derivation__row");
    const lefts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const box = await rows.nth(i).locator(".derivation__cell").nth(1).boundingBox();
      expect(box).not.toBeNull();
      lefts.push(box!.x);
    }
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  });

  test("an authored kind and id render, and uneven rows pad rather than shift", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const lemma = page.locator(".derivation").nth(1);
    await expect(lemma.locator(".derivation__id")).toHaveText("Lemma · 04.03.2");
    // Lowercase in the source; the uppercase register is CSS's, not the
    // plugin's — the authored string survives in the DOM.
    const transform = await lemma
      .locator(".derivation__header")
      .evaluate((el) => getComputedStyle(el).textTransform);
    expect(transform).toBe("uppercase");

    const rows = lemma.locator(".derivation__row");
    await expect(rows).toHaveCount(3);
    // The middle row has no annotation column of its own but still occupies
    // all four tracks.
    for (let i = 0; i < 3; i++) {
      await expect(rows.nth(i).locator(".derivation__cell")).toHaveCount(4);
    }
    const lefts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const box = await rows.nth(i).locator(".derivation__cell").nth(1).boundingBox();
      lefts.push(box!.x);
    }
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeLessThanOrEqual(1);
  });
});

test.describe("heading rule", () => {
  test("the trailing rule is a flat low-alpha fill, not a gradient", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const heading = page.locator(".e-content h2").first();
    const backgroundImage = await heading.evaluate(
      (el) => getComputedStyle(el, "::after").backgroundImage,
    );
    expect(backgroundImage).toBe("none");
  });
});
