import { test, expect, type Page } from "@playwright/test";

// Lecture 01 is the richest marker-bearing entry: ten horizontal tracks, a
// stack with fragments, dividers, and single-slide tracks.
const NOTES_PATH = "/lecture/sb05/01---priorities-of-a-startup";
const SLIDES_PATH = `${NOTES_PATH}/slides`;
// sb04 carries no markers, so it must get neither a deck nor a link.
const NO_MARKERS_PATH = "/lecture/sb04/01-introduction";
// The draft testbed: one slide per content type the deck has to stage.
// Tracks run 3 / 5 / 4 / 6 / 5 / 7 / 3 slides deep.
const DEMO_NOTES_PATH = "/lecture/demo/slides-kitchen-sink";
const DEMO_PATH = `${DEMO_NOTES_PATH}/slides`;
// The longest deck slug on the site — the case that used to lose its last
// letter to the rail's ellipsis.
const LONG_SLUG_PATH = "/lecture/sb05/15---continuous-integration/slides";

async function deckReady(page: Page): Promise<void> {
  await page.locator('.deck[data-mode="deck"]').waitFor();
}

function movingEdge(page: Page): Promise<string> {
  return page.evaluate(() => document.documentElement.dataset.deckMove ?? "");
}

/** The staged slide, once whatever move is in flight has finished landing. */
async function currentSlideId(page: Page): Promise<string> {
  await expect.poll(() => movingEdge(page)).toBe("");
  return (await page.locator(".slide.is-current").getAttribute("id")) ?? "";
}

/** Presses a key and waits for the move it starts to finish clearing up. */
async function step(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  await expect.poll(() => movingEdge(page)).toBe("");
}

test.describe("slides — the no-JS contract", () => {
  test.use({ javaScriptEnabled: false });

  test("every slide renders stacked, in order, with its deep-link id", async ({ page }) => {
    await page.goto(SLIDES_PATH);
    const slides = page.locator(".slide");
    const count = await slides.count();
    expect(count).toBeGreaterThan(20);

    // Stacked means visible, not staged: the first and the last both paint.
    await expect(slides.first()).toBeVisible();
    await expect(slides.last()).toBeVisible();
    await expect(slides.nth(Math.floor(count / 2))).toBeVisible();

    const ids = await slides.evaluateAll((nodes) => nodes.map((node) => node.id));
    expect(ids.every((id) => /^\d+(\.\d+)?$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(await slides.first().evaluate((node) => node.tagName)).toBe("SECTION");
  });

  test("the rail and the chip stay out of the way, and fragments are all readable", async ({
    page,
  }) => {
    await page.goto(SLIDES_PATH);
    await expect(page.locator(".deck__rail")).toBeHidden();
    await expect(page.locator(".slide__chip").first()).toBeHidden();
    const opacity = await page
      .locator(".slide .fragment")
      .first()
      .evaluate((node) => getComputedStyle(node).opacity);
    expect(opacity).toBe("1");
  });

  test("stacked slides carry no copy affordance, no notes and no notes panel", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const copies = page.locator(".slide .code-shell__copy");
    await expect(copies).toHaveCount(3);
    expect(
      await copies.evaluateAll((nodes) =>
        nodes.every((node) => getComputedStyle(node).display === "none"),
      ),
    ).toBe(true);
    await expect(page.locator(".slide .terminal__copy").first()).toBeHidden();
    await expect(page.locator(".slide .slide__notes")).toHaveCount(1);
    await expect(page.locator(".slide .slide__notes")).toBeHidden();
    await expect(page.locator("[data-deck-notes]")).toBeHidden();
  });
});

test.describe("slides — deck mode", () => {
  test("→ walks whole tracks, ↓ walks the stack, Space steps fragments first", async ({
    page,
  }) => {
    await page.goto(SLIDES_PATH);
    await deckReady(page);
    expect(await currentSlideId(page)).toBe("1.1");

    await page.keyboard.press("ArrowRight");
    expect(await currentSlideId(page)).toBe("2.1");

    await page.keyboard.press("ArrowDown");
    expect(await currentSlideId(page)).toBe("2.2");

    // 2.2 is the fragment slide: Space spends its steps before it moves on.
    const fragments = page.locator(".slide.is-current .fragment");
    const total = await fragments.count();
    expect(total).toBeGreaterThan(0);
    await page.keyboard.press(" ");
    expect(await currentSlideId(page)).toBe("2.2");
    await expect(fragments.first()).toHaveAttribute("data-fragment", "current");

    await page.keyboard.press(" ");
    await expect(fragments.first()).toHaveAttribute("data-fragment", "shown");
    await expect(fragments.nth(1)).toHaveAttribute("data-fragment", "current");

    for (let step = 2; step < total; step++) await page.keyboard.press(" ");
    await page.keyboard.press(" ");
    expect(await currentSlideId(page)).toBe("2.3");

    await page.keyboard.press("ArrowUp");
    expect(await currentSlideId(page)).toBe("2.2");

    await page.keyboard.press("ArrowLeft");
    expect(await currentSlideId(page)).toBe("1.1");

    await page.keyboard.press("End");
    const last = await currentSlideId(page);
    await page.keyboard.press("Home");
    expect(await currentSlideId(page)).toBe("1.1");
    expect(last).not.toBe("1.1");
  });

  test("the rail draws one segment per track, only the open one splitting into ticks", async ({
    page,
  }) => {
    await page.goto(SLIDES_PATH);
    await deckReady(page);

    const tracks = await page
      .locator(".slide")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.track ?? ""));
    const trackCount = new Set(tracks).size;
    await expect(page.locator(".deck__seg")).toHaveCount(trackCount);
    await expect(page.locator(".deck__seg-block")).toHaveCount(trackCount);
    await expect(page.locator(".deck__tick")).toHaveCount(tracks.length);

    // Track one is open, so its ticks stand in for its block; every other
    // track is one solid segment.
    await expect(page.locator("[data-open]")).toHaveCount(1);
    await expect(page.locator('.deck__seg[data-track="1"]')).toHaveAttribute("data-open", "");
    await expect(page.locator('.deck__seg[data-track="1"] .deck__seg-block')).toBeHidden();
    await expect(page.locator('.deck__seg[data-track="2"] .deck__seg-block')).toBeVisible();
    await expect(page.locator('.deck__seg[data-track="2"] .deck__tick').first()).toBeHidden();

    const firstTrackSlides = tracks.filter((track) => track === "1").length;
    await expect(page.locator("[data-deck-count]")).toHaveText(
      `1.1 / ${trackCount}.${firstTrackSlides}`,
    );

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    const secondTrackSlides = tracks.filter((track) => track === "2").length;
    await expect(page.locator("[data-deck-count]")).toHaveText(
      `2.2 / ${trackCount}.${secondTrackSlides}`,
    );
    await expect(page.locator('.deck__seg[data-track="1"] .deck__seg-block')).toHaveAttribute(
      "data-zone",
      "behind",
    );
    await expect(page.locator('.deck__seg[data-track="2"]')).toHaveAttribute("data-open", "");
    await expect(page.locator('.deck__seg[data-track="2"] .deck__tick').first()).toHaveAttribute(
      "data-zone",
      "behind",
    );
  });

  test("a solo track reads as track-of-tracks, with no dot part", async ({ page }) => {
    await page.goto(SLIDES_PATH);
    await deckReady(page);
    const tracks = await page
      .locator(".slide")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.track ?? ""));
    const solo = [...new Set(tracks)].find(
      (track) => tracks.filter((other) => other === track).length === 1,
    );
    expect(solo).toBeDefined();
    await page.goto(`${SLIDES_PATH}#${solo}`);
    await deckReady(page);
    await expect(page.locator("[data-deck-count]")).toHaveText(
      `${solo} / ${new Set(tracks).size}`,
    );
  });

  test("the chip names the section path, and a divider carries none", async ({ page }) => {
    await page.goto(`${SLIDES_PATH}#2.2`);
    await deckReady(page);
    const chip = page.locator(".slide.is-current .slide__chip");
    await expect(chip).toBeVisible();
    await expect(chip).toContainText("Intro");

    await page.keyboard.press("ArrowUp");
    expect(await currentSlideId(page)).toBe("2.1");
    await expect(page.locator(".slide.is-current .slide__chip")).toHaveCount(0);
    await expect(page.locator(".slide.is-current .slide__section")).toContainText("subsections");
  });

  test("a deep link lands on the slide it names", async ({ page }) => {
    await page.goto(`${SLIDES_PATH}#7.3`);
    await deckReady(page);
    expect(await currentSlideId(page)).toBe("7.3");
    await expect(page.locator("[data-deck-count]")).toHaveText(/^7\.3 \/ \d+(\.\d+)?$/);
  });

  test("the deck slug renders whole rather than losing its last letter", async ({ page }) => {
    await page.goto(LONG_SLUG_PATH);
    await deckReady(page);
    const slug = page.locator(".deck__slug");
    await expect(slug).toHaveText("15 · CONTINUOUS INTEGRATION");
    const overflow = await slug.evaluate((node) => node.scrollWidth - node.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

/** One pseudo-element animation the browser ran for a deck move. */
interface MovePseudo {
  pseudo: string;
  name: string;
  ms: number;
}

/** A deck move as the browser actually ran it. */
interface MoveRecord {
  edge: string;
  /** The view-transition names the deck paired the two slides by. */
  names: string[];
  pseudos: MovePseudo[];
}

declare global {
  interface Window {
    __moves?: MoveRecord[];
  }
}

/**
 * Records every same-document view transition the page starts, with the edge
 * the deck asked for and the pseudo-element animations that ran — the only
 * place a move's direction and timing are observable from outside.
 */
async function watchMoves(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: MoveRecord[] = [];
    window.__moves = log;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((update: () => void) => {
      const view = start(update);
      void view.ready
        .then(() => {
          const pseudos: MovePseudo[] = [];
          for (const animation of document.getAnimations()) {
            const effect = animation.effect;
            if (!(effect instanceof KeyframeEffect)) continue;
            const pseudo = effect.pseudoElement;
            if (pseudo === null || !pseudo.startsWith("::view-transition")) continue;
            pseudos.push({
              pseudo,
              name: animation instanceof CSSAnimation ? animation.animationName : "",
              ms: Number(effect.getTiming().duration ?? 0),
            });
          }
          log.push({
            edge: document.documentElement.dataset.deckMove ?? "",
            names: [...document.querySelectorAll<HTMLElement>("[data-vt]")].map((el) =>
              el.style.getPropertyValue("view-transition-name"),
            ),
            pseudos,
          });
        })
        .catch(() => undefined);
      return view;
    }) as typeof document.startViewTransition;
  });
}

function movesOf(page: Page): Promise<MoveRecord[]> {
  return page.evaluate(() => (window.__moves ?? []).filter((move) => move.edge !== ""));
}

function pseudosOf(move: MoveRecord, pseudo: string): MovePseudo[] {
  return move.pseudos.filter((entry) => entry.pseudo === pseudo);
}

test.describe("slides — moves", () => {
  test("a move animates along the axis it travelled, in both directions", async ({ page }) => {
    await watchMoves(page);
    await page.goto(DEMO_PATH);
    await deckReady(page);

    await step(page, "ArrowRight");
    expect(await currentSlideId(page)).toBe("2.1");
    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe("2.2");
    await step(page, "ArrowUp");
    await step(page, "ArrowLeft");
    expect(await currentSlideId(page)).toBe("1.1");

    const moves = await movesOf(page);
    expect(moves.map((move) => move.edge)).toEqual(["right", "down", "up", "left"]);

    const arriving = pseudosOf(moves[0], "::view-transition-new(deck-stage)");
    const leaving = pseudosOf(moves[0], "::view-transition-old(deck-stage)");
    expect(arriving.map((pseudo) => pseudo.name)).toEqual(["deck-enter"]);
    expect(leaving.map((pseudo) => pseudo.name)).toEqual(["deck-leave"]);
    // The chunk's own move length and the stylesheet's cannot drift apart.
    expect([...arriving, ...leaving].every((pseudo) => pseudo.ms === 300)).toBe(true);
  });

  test("a rail jump and a deep link travel from where they came from", async ({ page }) => {
    await watchMoves(page);
    await page.goto(`${DEMO_PATH}#4.1`);
    await deckReady(page);

    await page.locator('.deck__seg[data-track="2"] .deck__seg-block').click();
    await expect.poll(() => movingEdge(page)).toBe("");
    expect(await currentSlideId(page)).toBe("2.1");

    await page.locator('.deck__seg[data-track="2"] .deck__tick').nth(3).click();
    await expect.poll(() => movingEdge(page)).toBe("");
    expect(await currentSlideId(page)).toBe("2.4");

    await page.locator('.deck__seg[data-track="6"] .deck__seg-block').click();
    await expect.poll(() => movingEdge(page)).toBe("");

    expect((await movesOf(page)).map((move) => move.edge)).toEqual(["left", "down", "right"]);
  });

  // 6.3 and 6.4 are two steps of one walkthrough under the same heading.
  test("a heading two slides share is paired for the move", async ({ page }) => {
    await watchMoves(page);
    await page.goto(`${DEMO_PATH}#6.3`);
    await deckReady(page);
    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe("6.4");

    const moves = await movesOf(page);
    expect(moves).toHaveLength(1);
    expect(moves[0].names).toEqual(["deck-stage", "deck-morph-0"]);
  });

  // 4.4 and 4.5 stage the same picture, at two different sizes.
  test("a picture two slides share travels between them", async ({ page }) => {
    await watchMoves(page);
    await page.goto(`${DEMO_PATH}#4.4`);
    await deckReady(page);
    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe("4.5");

    const moves = await movesOf(page);
    expect(moves).toHaveLength(1);
    expect(moves[0].names).toEqual(["deck-stage", "deck-morph-0"]);
    // The picture changes shape, so its group is the one that has to travel —
    // in the deck's own timing, not the browser's default.
    const travelling = pseudosOf(moves[0], "::view-transition-group(deck-morph-0)");
    expect(travelling).toHaveLength(1);
    expect(travelling[0].ms).toBe(300);
  });

  test("nothing morphs when the two slides have nothing in common", async ({ page }) => {
    await watchMoves(page);
    await page.goto(`${DEMO_PATH}#3.3`);
    await deckReady(page);
    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe("3.4");

    const moves = await movesOf(page);
    expect(moves).toHaveLength(1);
    expect(moves[0].names).toEqual(["deck-stage"]);
  });

  test("a fragment step is not a move, and no deck name outlives one", async ({ page }) => {
    await watchMoves(page);
    await page.goto(`${DEMO_PATH}#7.2`);
    await deckReady(page);

    await page.keyboard.press(" ");
    await expect(page.locator(".slide.is-current .fragment").first()).toHaveAttribute(
      "data-fragment",
      "current",
    );
    expect(await movesOf(page)).toHaveLength(0);
    expect(await movingEdge(page)).toBe("");

    await step(page, "ArrowRight");
    expect(await movesOf(page)).toHaveLength(1);
    await expect(page.locator("[data-vt]")).toHaveCount(0);
    await expect(page.locator("[data-enter], [data-leave]")).toHaveCount(0);
  });

  test("without view transitions the two slides animate as elements", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(document, "startViewTransition", {
        value: undefined,
        configurable: true,
      });
    });
    await page.goto(`${DEMO_PATH}#2.2`);
    await deckReady(page);

    await page.keyboard.press("ArrowDown");
    const mid = await page.evaluate(() => {
      const leaving = document.querySelector("[data-leave]");
      return {
        enter: document.querySelector("[data-enter]")?.id ?? "",
        leave: leaving?.id ?? "",
        edge: document.documentElement.dataset.deckMove ?? "",
        leaving: leaving ? getComputedStyle(leaving).animationName : "",
      };
    });
    expect(mid).toEqual({ enter: "2.3", leave: "2.2", edge: "down", leaving: "deck-leave" });

    // The move still lands, and clears up after itself.
    expect(await currentSlideId(page)).toBe("2.3");
    await expect.poll(() => movingEdge(page)).toBe("");
    await expect(page.locator("[data-enter], [data-leave]")).toHaveCount(0);
  });

  test("the end of the deck is a no-op that keeps the slide's fragments", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);
    await page.keyboard.press("End");
    expect(await currentSlideId(page)).toBe("7.3");

    const fragment = page.locator(".slide.is-current .fragment");
    await expect(fragment).toHaveCount(1);
    await page.keyboard.press(" ");
    await expect(fragment).toHaveAttribute("data-fragment", "current");

    for (const key of [" ", "ArrowRight", "ArrowDown"]) {
      await page.keyboard.press(key);
      expect(await currentSlideId(page)).toBe("7.3");
      await expect(fragment).toHaveAttribute("data-fragment", "current");
    }
  });
});

test.describe("slides — moves under reduced motion", () => {
  test("every swap is instant, slides and fragments alike", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await watchMoves(page);
    await page.goto(`${DEMO_PATH}#7.2`);
    await deckReady(page);

    await page.keyboard.press("ArrowRight");
    expect(await currentSlideId(page)).toBe("7.3");
    expect(await movesOf(page)).toHaveLength(0);
    expect(await movingEdge(page)).toBe("");
    await expect(page.locator("[data-enter], [data-leave], [data-vt]")).toHaveCount(0);
    expect(
      await page
        .locator(".slide.is-current")
        .evaluate((node) => getComputedStyle(node).animationName),
    ).toBe("none");

    await page.goto(`${DEMO_PATH}#7.2`);
    await deckReady(page);
    await page.keyboard.press(" ");
    const fragment = page.locator(".slide.is-current .fragment").first();
    await expect(fragment).toHaveAttribute("data-fragment", "current");
    expect(
      await fragment.evaluate((node) => getComputedStyle(node).transitionDuration),
    ).toBe("0s");
  });
});

test.describe("slides — moves and the site's router", () => {
  test("the deck's transitions and the router's stay out of each other's way", async ({
    page,
  }) => {
    await watchMoves(page);
    await page.goto(DEMO_NOTES_PATH);
    await page.locator(".post-plate__slides").click();
    await deckReady(page);

    await step(page, "ArrowRight");
    expect(await currentSlideId(page)).toBe("2.1");
    expect((await movesOf(page)).map((move) => move.edge)).toEqual(["right"]);

    // Out through the router: the deck leaves no name behind for it to catch.
    await page.locator(".deck__slug").click();
    await expect(page.locator(".deck")).toHaveCount(0);
    await expect(page.locator("[data-vt]")).toHaveCount(0);
    expect(await movingEdge(page)).toBe("");
    expect(await page.evaluate(() => document.documentElement.dataset.deckActive ?? "")).toBe("");

    // And in again: a fresh deck that still moves.
    await page.locator(".post-plate__slides").click();
    await deckReady(page);
    expect(await currentSlideId(page)).toBe("1.1");
    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe("1.2");
  });
});

test.describe("slides — the rail as a control", () => {
  test("a closed segment jumps to its track, an open tick to its slide", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);
    expect(await currentSlideId(page)).toBe("1.1");

    await page.locator('.deck__seg[data-track="3"] .deck__seg-block').click();
    expect(await currentSlideId(page)).toBe("3.1");

    await page.locator('.deck__seg[data-track="3"] .deck__tick').nth(2).click();
    expect(await currentSlideId(page)).toBe("3.3");
  });

  test("segment widths follow slide counts, and every one is a labelled link", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);

    const widths = await page
      .locator(".deck__seg")
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().width));
    expect(widths).toHaveLength(7);
    // Tracks are 3 / 5 / 4 / 6 / 5 / 7 / 3 slides deep, so a five-slide track
    // is five thirds of a three-slide one, give or take the 3px seams.
    expect(widths[1] / widths[0]).toBeGreaterThan(1.4);
    expect(widths[1] / widths[0]).toBeLessThan(1.8);
    expect(Math.abs(widths[1] - widths[4])).toBeLessThan(2);

    const links = page.locator(".deck__seg-block, .deck__tick");
    const total = await links.count();
    for (let index = 0; index < total; index++) {
      await expect(links.nth(index)).toHaveAttribute("href", /^#\d+(\.\d+)?$/);
      await expect(links.nth(index)).toHaveAttribute("aria-label", /\w/);
    }
  });
});

test.describe("slides — how a slide uses the stage", () => {
  test("prose fills the stage, and only media keeps a ratio", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.2`);
    await deckReady(page);

    const boxes = async () => {
      const stage = await page.locator(".deck__stage").boundingBox();
      const slide = await page.locator(".slide.is-current").boundingBox();
      return { stage: stage!, slide: slide! };
    };

    const code = await boxes();
    expect(Math.abs(code.slide.width - code.stage.width)).toBeLessThan(2);
    expect(Math.abs(code.slide.height - code.stage.height)).toBeLessThan(2);

    // The bare figure is the one slide that letterboxes: the figure inside it
    // keeps its square ratio instead of stretching to the stage.
    await page.goto(`${DEMO_PATH}#4.5`);
    await deckReady(page);
    await expect(page.locator(".slide.is-current")).toHaveClass(/slide--bleed/);
    const figure = (await page.locator(".slide.is-current img").boundingBox())!;
    const bleed = await boxes();
    expect(figure.width).toBeLessThan(bleed.stage.width);
    expect(figure.height).toBeLessThanOrEqual(bleed.stage.height + 1);
  });

  test("an image uses the stage on both axes and keeps its ratio", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#4.4`);
    await deckReady(page);
    const slide = (await page.locator(".slide.is-current").boundingBox())!;
    const image = page.locator(".slide.is-current img");
    const box = (await image.boundingBox())!;
    const natural = await image.evaluate((node) => ({
      width: (node as HTMLImageElement).naturalWidth,
      height: (node as HTMLImageElement).naturalHeight,
    }));
    expect(natural.width).toBeGreaterThan(slide.width);
    expect(box.width).toBeLessThanOrEqual(slide.width + 1);
    expect(box.height).toBeLessThanOrEqual(slide.height + 1);

    // The element takes the room the prose leaves; the picture contains
    // itself inside it, so measure what is painted, not what holds it.
    const scale = Math.min(box.width / natural.width, box.height / natural.height);
    const painted = { width: natural.width * scale, height: natural.height * scale };
    // Square source, so a contained fit stays square.
    expect(Math.abs(painted.width - painted.height)).toBeLessThan(2);
    // And it grew until one axis ran out.
    expect(Math.max(painted.width / box.width, painted.height / box.height)).toBeGreaterThan(
      0.99,
    );
  });

  test("a diagram grows to the stage on both axes", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#4.2`);
    await deckReady(page);
    const content = (await page.locator(".slide.is-current .slide__content").boundingBox())!;
    const svg = page.locator(".slide.is-current .prose-diagram__canvas svg");
    const box = (await svg.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(content.width + 1);
    expect(box.height).toBeLessThanOrEqual(content.height + 1);
    // A width cap alone would leave most of the stage empty.
    expect(box.height).toBeGreaterThan(content.height * 0.5);
    // The drawing letterboxes inside that box rather than stretching: the
    // viewBox transform stays uniform on both axes.
    const ctm = await svg.evaluate((node) => {
      const matrix = (node as SVGSVGElement).getScreenCTM();
      return matrix ? { x: matrix.a, y: matrix.d } : null;
    });
    expect(ctm).not.toBeNull();
    expect(Math.abs(ctm!.x - ctm!.y)).toBeLessThan(0.01);
  });

  test("a display equation is fitted to the stage, and refits on resize", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#5.3`);
    await deckReady(page);
    const block = page.locator(".slide.is-current .katex-display");

    const fits = async () => {
      const content = (await page.locator(".slide.is-current .slide__content").boundingBox())!;
      const box = (await block.boundingBox())!;
      return box.width <= content.width + 1 && box.height <= content.height + 1;
    };

    // KaTeX cannot reflow, so the deck scales the block rather than leaving
    // it at whatever size the source happened to render at.
    await expect.poll(() => block.evaluate((node) => node.style.zoom)).not.toBe("");
    await expect.poll(fits).toBe(true);

    await page.setViewportSize({ width: 720, height: 520 });
    await expect.poll(fits).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect.poll(fits).toBe(true);
  });

  test("a derivation is fitted to the stage too", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#5.2`);
    await deckReady(page);
    const body = (await page.locator(".slide.is-current .slide__body").boundingBox())!;
    const block = page.locator(".slide.is-current .derivation");
    await expect.poll(async () => {
      const box = (await block.boundingBox())!;
      return box.width <= body.width + 1 && box.height <= body.height + 1;
    }).toBe(true);
  });

  test("a slide that is only a heading fills the screen", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.2`);
    await deckReady(page);
    const contentHeading = await page
      .locator(".slide.is-current h3")
      .evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));

    await page.goto(`${DEMO_PATH}#1.3`);
    await deckReady(page);
    await expect(page.locator(".slide.is-current")).toHaveClass(/slide--heading/);
    const heading = page.locator(".slide.is-current h2");
    const bare = await heading.evaluate((node) =>
      Number.parseFloat(getComputedStyle(node).fontSize),
    );
    expect(bare).toBeGreaterThan(contentHeading * 1.5);

    const slide = (await page.locator(".slide.is-current").boundingBox())!;
    const box = (await heading.boundingBox())!;
    const drift = Math.abs(box.y + box.height / 2 - (slide.y + slide.height / 2));
    expect(drift).toBeLessThan(slide.height * 0.12);
  });

  test("the octothorpe anchor centres on its heading", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.2`);
    await deckReady(page);
    const heading = (await page.locator(".slide.is-current h3").boundingBox())!;
    const anchor = (await page.locator(".slide.is-current h3 .heading-anchor").boundingBox())!;
    const drift = Math.abs(
      anchor.y + anchor.height / 2 - (heading.y + heading.height / 2),
    );
    expect(drift).toBeLessThan(2);
  });

  test("the copy affordance is off in both renderings", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.2`);
    await deckReady(page);
    await expect(page.locator(".slide.is-current .code-shell__copy")).toHaveCount(1);
    await expect(page.locator(".slide.is-current .code-shell__copy")).toBeHidden();
  });

  test("a divider counts titled verticals only", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.1`);
    await deckReady(page);
    // Track two carries four verticals; the untitled one is not a subsection.
    await expect(page.locator(".slide.is-current .slide__section")).toContainText(
      "3 subsections below",
    );
    const rows = page.locator(".slide.is-current .slide__depth li");
    await expect(rows).toHaveCount(3);
    await expect(rows).toHaveText(["Code", "Terminal", "Tables"]);
  });
});

test.describe("slides — fragments beyond list items", () => {
  test("an admonition and table rows step like bullets do", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#7.2`);
    await deckReady(page);
    const admonition = page.locator(".slide.is-current .admonition.fragment");
    const rows = page.locator(".slide.is-current tbody tr.fragment");
    await expect(admonition).toHaveCount(1);
    await expect(rows).toHaveCount(3);

    const opacity = (target: typeof admonition) =>
      target.evaluate((node) => Number.parseFloat(getComputedStyle(node).opacity));
    await expect.poll(() => opacity(admonition)).toBeLessThan(0.5);

    await page.keyboard.press(" ");
    await expect(admonition).toHaveAttribute("data-fragment", "current");
    await expect.poll(() => opacity(admonition)).toBe(1);

    await page.keyboard.press(" ");
    await expect(admonition).toHaveAttribute("data-fragment", "shown");
    await expect(rows.first()).toHaveAttribute("data-fragment", "current");
    // The row in play takes the site's own row treatment, not a bare opacity.
    const tint = await rows
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(tint).not.toBe("rgba(0, 0, 0, 0)");

    // Fragments run out before the slide does.
    await page.keyboard.press(" ");
    await page.keyboard.press(" ");
    expect(await currentSlideId(page)).toBe("7.2");
    await page.keyboard.press(" ");
    expect(await currentSlideId(page)).toBe("7.3");
  });
});

test.describe("slides — quote anatomy", () => {
  test("a quote carries the article's glyph, rail and attribution footer", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#3.4`);
    await deckReady(page);
    const quote = page.locator(".slide.is-current blockquote");
    const glyph = await quote.evaluate((node) => {
      const style = getComputedStyle(node, "::before");
      return { content: style.content, size: Number.parseFloat(style.fontSize) };
    });
    expect(glyph.content).toContain("“");

    const body = await quote
      .locator("p")
      .first()
      .evaluate((node) => Number.parseFloat(getComputedStyle(node).fontSize));
    // Oversized against the body it opens, as mock 04 stages it.
    expect(glyph.size).toBeGreaterThan(body);
    expect(
      await quote.evaluate((node) => Number.parseFloat(getComputedStyle(node).borderLeftWidth)),
    ).toBeGreaterThan(0);

    const footer = page.locator(".slide.is-current .quote__attribution");
    await expect(footer).toBeVisible();
    const register = await footer.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        family: style.fontFamily,
        tracking: Number.parseFloat(style.letterSpacing),
        rule: Number.parseFloat(style.borderTopWidth),
        dot: Number.parseFloat(getComputedStyle(node, "::before").width),
      };
    });
    expect(register.family).toContain("Ellograph");
    expect(register.tracking).toBeGreaterThan(1);
    expect(register.rule).toBeGreaterThan(0);
    expect(register.dot).toBeGreaterThan(0);
  });
});

test.describe("slides — surface tagging", () => {
  const STAGED = "This line is staged on the deck";
  const PAGED = "This line is in the notes";

  test("each page ships its own surface and never the other's", async ({ request }) => {
    const deck = await (await request.get(DEMO_PATH)).text();
    expect(deck).toContain(STAGED);
    expect(deck).not.toContain(PAGED);
    expect(deck).not.toContain("<!--surface:");

    const notes = await (await request.get(DEMO_NOTES_PATH)).text();
    expect(notes).toContain(PAGED);
    expect(notes).not.toContain(STAGED);
    expect(notes).not.toContain("<!--surface:");
  });
});

test.describe("slides — zoom and speaker notes", () => {
  test("alt-click magnifies toward the cursor, Esc puts it back", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.2`);
    await deckReady(page);
    const stage = page.locator(".deck__stage");
    const transform = () => stage.evaluate((node) => node.style.transform);

    expect(await transform()).toBe("");

    // Driven through the raw mouse: once magnified the stage overflows its
    // own box, and element-relative coordinates stop meaning what they did.
    const box = (await stage.boundingBox())!;
    const altClick = async () => {
      await page.keyboard.down("Alt");
      await page.mouse.click(box.x + 200, box.y + 150);
      await page.keyboard.up("Alt");
    };

    await altClick();
    expect(await transform()).toBe("scale(2)");
    expect(await stage.evaluate((node) => node.style.transformOrigin)).toBe("200px 150px");

    await page.keyboard.press("Escape");
    expect(await transform()).toBe("");

    await altClick();
    expect(await transform()).toBe("scale(2)");
    await altClick();
    expect(await transform()).toBe("");
  });

  test("S opens the notes panel for the slide that has notes", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#1.2`);
    await deckReady(page);
    const panel = page.locator("[data-deck-notes]");
    await expect(panel).toBeHidden();

    await page.keyboard.press("s");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("Speaker notes ride with the slide");

    // The notes never appear on the slide itself.
    await expect(page.locator(".slide.is-current .slide__notes")).toBeHidden();

    await page.keyboard.press("ArrowDown");
    await expect(panel).toHaveAttribute("data-empty", "");
    await expect(panel).toContainText("No speaker notes");

    await page.keyboard.press("s");
    await expect(panel).toBeHidden();
  });
});

test.describe("slides — the draft testbed", () => {
  test("every content type the deck stages renders on its slide", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);
    for (const [selector, count] of [
      [".slide--title", 1],
      [".slide--divider", 6],
      [".slide--heading", 1],
      [".slide--bleed", 2],
      [".slide--multitable", 1],
      [".slide .fragment", 8],
      [".slide .code-shell", 3],
      [".slide .code-tour", 1],
      [".slide .terminal", 2],
      [".slide .prose-diagram", 1],
      [".slide .mc-figure", 2],
      [".slide .slide__notes", 1],
    ] as const) {
      await expect(page.locator(selector), selector).toHaveCount(count);
    }
    await expect(page.locator(".slide .derivation").first()).toBeAttached();
    await expect(page.locator(".slide .admonition").first()).toBeAttached();
    await expect(page.locator(".slide .quote__attribution").first()).toBeAttached();
    await expect(page.locator(".slide table").first()).toBeAttached();
    await expect(page.locator(".slide .katex").first()).toBeAttached();
  });

  test("the advanced code plates stage, fold, and stay on the slide", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#6.2`);
    await deckReady(page);
    const fold = page.locator(".slide.is-current .code-fold");
    await expect(fold).toHaveAttribute("data-open", "false");
    await expect(page.locator('.slide.is-current [data-highlighted="true"]')).toHaveCount(1);
    await expect(page.locator('.slide.is-current [data-ins="true"]')).toHaveCount(1);
    await expect(page.locator('.slide.is-current [data-del="true"]')).toHaveCount(1);
    await page.locator(".slide.is-current .code-fold__toggle").click();
    await expect(fold).toHaveAttribute("data-open", "true");

    // Two steps of one walkthrough, a slide each, under the one heading.
    await page.goto(`${DEMO_PATH}#6.3`);
    await deckReady(page);
    await expect(page.locator(".slide.is-current .stepwise")).toHaveCount(1);
    await expect(page.locator(".slide.is-current h3 .heading-text")).toHaveText("Stepwise");

    await page.goto(`${DEMO_PATH}#6.5`);
    await deckReady(page);
    await expect(page.locator(".slide.is-current .code-result")).toHaveCount(1);

    // A terminal longer than the stage scrolls inside its own plate rather
    // than running off the slide.
    await page.goto(`${DEMO_PATH}#6.6`);
    await deckReady(page);
    const slide = (await page.locator(".slide.is-current").boundingBox())!;
    const terminal = (await page.locator(".slide.is-current .terminal").boundingBox())!;
    expect(terminal.y + terminal.height).toBeLessThanOrEqual(slide.y + slide.height + 1);
  });

  test("the poster the animation slide ships is a real file", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const src = await page.locator(".slide .mc-poster").first().getAttribute("src");
    expect(src).toMatch(/^\/posters\/.+\.webp$/);
    expect((await page.request.get(src!)).status()).toBe(200);
  });
});

/* ---- the deck slide that is one motion-canvas animation ---- */

// The kitchen sink's bare beginSlide scene: three waits, so two deck steps.
const ANIM_SLIDE = "4.6";
const ANIM_WAITS = 3;

interface AnimationState {
  waits: number;
  /** Index of the wait the scene sits at, -1 before it reaches the first. */
  at: number;
  waiting: boolean;
  /** False once the deck has released the scene's update loop. */
  active: boolean;
}

/** Reads the staged scene straight off the array runtime.ts exposes. */
async function animationState(page: Page, slideId: string): Promise<AnimationState | null> {
  return page.evaluate((id) => {
    const instances =
      (
        window as unknown as {
          __mcInstances?: Array<{
            container: HTMLElement;
            presenter: {
              slideIds: string[];
              getCurrentSlideId(): string | null;
              isWaiting(): boolean;
              active: boolean;
            };
          }>;
        }
      ).__mcInstances ?? [];
    const found = instances.find((entry) => entry.container.closest(".slide")?.id === id);
    if (!found) return null;
    const ids = found.presenter.slideIds;
    return {
      waits: ids.length,
      at: ids.indexOf(found.presenter.getCurrentSlideId() ?? ""),
      waiting: found.presenter.isWaiting(),
      active: found.presenter.active,
    };
  }, slideId);
}

/** Waits for the scene on `slideId` to be hydrated and parked at `wait`. */
async function expectWait(page: Page, slideId: string, wait: number): Promise<void> {
  await expect
    .poll(async () => (await animationState(page, slideId))?.at ?? null, { timeout: 20000 })
    .toBe(wait);
  await expect
    .poll(async () => (await animationState(page, slideId))?.waiting, { timeout: 10000 })
    .toBe(true);
}

test.describe("slides — an animation's slides are the deck's steps", () => {
  test("the step total is the manifest's, and it holds with no scripts at all", async ({
    browser,
  }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto(DEMO_PATH);
    const figure = page.locator(".slide--animation .mc-figure");
    await expect(figure).toHaveAttribute("data-mc-steps", String(ANIM_WAITS));
    // The static bar is built from the same manifest slides: one segment per
    // wait, plus the run before the first one.
    await expect(page.locator(".slide--animation .mc-segment")).toHaveCount(ANIM_WAITS + 1);
    await expect(page.locator(".slide--animation .slide__mc-meta")).toHaveText(
      `Deck steps · ${ANIM_WAITS} slides`,
    );
    // The eyebrow replaces the chip on the slide it names.
    await expect(page.locator(".slide--animation .slide__chip")).toHaveCount(0);
    await context.close();
  });

  test("the deck spends the animation's steps before it moves on, and back again", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#${ANIM_SLIDE}`);
    await deckReady(page);
    // Entering forward starts at the first wait, with no step spent.
    await expectWait(page, ANIM_SLIDE, 0);

    await step(page, " ");
    expect(await currentSlideId(page)).toBe(ANIM_SLIDE);
    await expectWait(page, ANIM_SLIDE, 1);

    await step(page, " ");
    expect(await currentSlideId(page)).toBe(ANIM_SLIDE);
    await expectWait(page, ANIM_SLIDE, ANIM_WAITS - 1);

    // The last wait is the end of the slide: the next advance is a move.
    await step(page, " ");
    expect(await currentSlideId(page)).toBe("5.1");

    // Retreating mirrors it: back onto the slide at its LAST wait, then one
    // animation slide at a time, then off the front of it.
    await step(page, "Shift+ ");
    expect(await currentSlideId(page)).toBe(ANIM_SLIDE);
    await expectWait(page, ANIM_SLIDE, ANIM_WAITS - 1);

    await step(page, "Shift+ ");
    expect(await currentSlideId(page)).toBe(ANIM_SLIDE);
    await expectWait(page, ANIM_SLIDE, 1);

    await step(page, "Shift+ ");
    await expectWait(page, ANIM_SLIDE, 0);
    await step(page, "Shift+ ");
    expect(await currentSlideId(page)).toBe("4.5");
  });

  test("leaving the slide releases the scene's loop, and coming back takes it up", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#${ANIM_SLIDE}`);
    await deckReady(page);
    await expectWait(page, ANIM_SLIDE, 0);
    expect((await animationState(page, ANIM_SLIDE))?.active).toBe(true);

    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe("5.1");
    await expect
      .poll(async () => (await animationState(page, ANIM_SLIDE))?.active, { timeout: 10000 })
      .toBe(false);

    await step(page, "ArrowUp");
    await expect
      .poll(async () => (await animationState(page, ANIM_SLIDE))?.active, { timeout: 10000 })
      .toBe(true);
  });

  test("the control band fades after two idle seconds and comes back on activity", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#${ANIM_SLIDE}`);
    await deckReady(page);
    const slide = page.locator(`.slide[id="${ANIM_SLIDE}"]`);
    await expect(slide).toHaveAttribute("data-overlay", "hidden", { timeout: 6000 });

    await page.mouse.move(400, 400);
    await expect(slide).not.toHaveAttribute("data-overlay", "hidden");

    // A control the reader is on holds the band up for as long as it has focus.
    await slide.locator(".mc-segment-active").first().focus();
    await page.waitForTimeout(3000);
    await expect(slide).not.toHaveAttribute("data-overlay", "hidden");
  });

  test("the presenter counts the animation's steps and keeps its copy inert", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}?presenter#4.5`);
    await deckReady(page);
    // 4.5 has no steps of its own, so the next advance is the animation slide.
    await expect(page.locator(".presenter__pane--next .presenter__label")).toHaveText(
      `Next · ${ANIM_SLIDE}`,
    );
    const copy = page.locator(".presenter__pane--next .slide");
    await expect(copy).toHaveAttribute("inert", "");
    await expect(copy.locator("[data-motion-canvas]")).toHaveCount(0);
    await expect(copy.locator(".mc-poster")).toHaveCount(1);

    await step(page, " ");
    await expect(page.locator(".presenter__pane--next .presenter__label")).toHaveText(
      `Next · step 1 of ${ANIM_WAITS - 1}`,
    );
    await step(page, " ");
    await expect(page.locator(".presenter__pane--next .presenter__label")).toHaveText(
      `Next · step 2 of ${ANIM_WAITS - 1}`,
    );
  });
});

test.describe("slides — an animation under reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("steps jump to each wait, and nothing plays itself", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${ANIM_SLIDE}`);
    await deckReady(page);
    await expectWait(page, ANIM_SLIDE, 0);
    await step(page, " ");
    await expectWait(page, ANIM_SLIDE, 1);

    // The player scene beside prose keeps its poster-then-paused contract.
    await page.goto(`${DEMO_PATH}#4.3`);
    await deckReady(page);
    const play = page.locator(".slide.is-current .mc-play-btn");
    await expect(play).toHaveAttribute("aria-label", "Play");
    await page.waitForTimeout(1500);
    await expect(play).toHaveAttribute("aria-label", "Play");
  });
});

test.describe("slides — how the notes page points at the deck", () => {
  test("a marker-bearing lecture links to its deck; one without markers has neither", async ({
    page,
  }) => {
    await page.goto(NOTES_PATH);
    await expect(page.locator(".post-plate__slides")).toHaveAttribute("href", SLIDES_PATH);

    await page.goto(NO_MARKERS_PATH);
    await expect(page.locator(".post-plate__slides")).toHaveCount(0);
    expect((await page.request.get(`${NO_MARKERS_PATH}/slides`)).status()).toBe(404);
  });

  test("the deck names the notes page as canonical and keeps itself out of the index", async ({
    page,
  }) => {
    await page.goto(SLIDES_PATH);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`${NOTES_PATH}$`),
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
    await expect(page.locator("[data-pagefind-body]")).toHaveCount(0);
  });
});

/* ---- the deck slide that carries a code tour ---- */

// The kitchen sink's tour: three views, so two deck steps.
const TOUR_SLIDE = "6.7";
const TOUR_VIEWS = 3;

function tourView(page: Page, step: number) {
  return page.locator(`.slide.is-current .code-tour__view[data-step="${step}"]`);
}

test.describe("slides — a tour on a stacked slide", () => {
  test.use({ javaScriptEnabled: false });

  test("the final state and every caption are there, with the step total static", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const tour = page.locator(`[id="${TOUR_SLIDE}"] .code-tour`);
    // The rail's count comes off this attribute, so it holds pre-hydration.
    await expect(tour).toHaveAttribute("data-tour-steps", String(TOUR_VIEWS));
    await expect(tour.locator(".code-tour__list > li")).toHaveCount(TOUR_VIEWS);
    await expect(tour.locator(`.code-tour__view[data-step="${TOUR_VIEWS}"]`)).toBeVisible();
    await expect(tour.locator('.code-tour__view[data-step="1"]')).toBeHidden();
  });
});

test.describe("slides — a tour's steps are the deck's steps", () => {
  test("the deck walks the tour before it moves on, and back again", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${TOUR_SLIDE}`);
    await deckReady(page);
    await expect(page.locator("[data-deck-count]")).toHaveText(`${TOUR_SLIDE} / 7.7`);
    await expect(tourView(page, 1)).toBeVisible();

    await step(page, " ");
    expect(await currentSlideId(page)).toBe(TOUR_SLIDE);
    await expect(tourView(page, 2)).toBeVisible();
    await expect(tourView(page, 2).locator('[data-ins="true"]')).toHaveCount(2);

    await step(page, " ");
    expect(await currentSlideId(page)).toBe(TOUR_SLIDE);
    await expect(tourView(page, 3)).toBeVisible();

    // The last view is the end of the slide: the next advance is a move.
    await step(page, " ");
    expect(await currentSlideId(page)).toBe("7.1");

    await step(page, "Shift+ ");
    expect(await currentSlideId(page)).toBe(TOUR_SLIDE);
    await expect(tourView(page, TOUR_VIEWS)).toBeVisible();

    await step(page, "Shift+ ");
    await expect(tourView(page, 2)).toBeVisible();
    await step(page, "Shift+ ");
    await expect(tourView(page, 1)).toBeVisible();
  });

  test("a move away and back parks the tour at its first view again", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${TOUR_SLIDE}`);
    await deckReady(page);
    await step(page, " ");
    await expect(tourView(page, 2)).toBeVisible();

    await step(page, "ArrowUp");
    await step(page, "ArrowDown");
    expect(await currentSlideId(page)).toBe(TOUR_SLIDE);
    await expect(tourView(page, 1)).toBeVisible();
  });
});

/* ---- the deck inside the site's router and its own chrome ---- */

test.describe("slides — the deck and the browser's history", () => {
  test("staging a slide keeps the router's own history state", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);
    await step(page, "ArrowDown");
    // The site's router ignores a popstate whose entry carries no state, so a
    // deck that dropped it strands Back on the deck's URL with the previous
    // page's DOM.
    const state = await page.evaluate(() => history.state as { index?: number } | null);
    expect(state).not.toBeNull();
    expect(typeof state?.index).toBe("number");
  });

  test("Back into a deck lands on the deck, and Forward leaves it again", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);
    await step(page, "ArrowDown");

    await page.locator(".deck__slug").click();
    await page.waitForURL(`**${DEMO_NOTES_PATH}`);
    await expect(page.locator(".e-content")).toBeVisible();

    await page.goBack();
    await expect(page.locator(".deck[data-mode='deck']")).toBeVisible({ timeout: 10000 });
    expect(page.url()).toContain(`${DEMO_PATH}#`);

    await page.goForward();
    await expect(page.locator(".e-content")).toBeVisible({ timeout: 10000 });
    await expect(page.locator(".deck[data-deck]")).toHaveCount(0);
  });
});

test.describe("slides — the presenter is a control, not a keystroke", () => {
  test("the rail carries a labelled control that opens the presenter", async ({
    page,
    context,
  }) => {
    await page.goto(DEMO_PATH);
    await deckReady(page);
    const button = page.locator(".deck__rail [data-deck-present]");
    await expect(button).toBeVisible();
    await expect(button.locator("svg")).toHaveCount(1);
    await expect(button).toHaveAttribute("aria-label", /presenter/i);

    const opened = context.waitForEvent("page", { timeout: 10000 });
    await button.click();
    const presenter = await opened;
    await presenter.waitForLoadState("domcontentloaded");
    expect(presenter.url()).toContain("presenter");
    // The presenter's own window has nothing left to open.
    await expect(presenter.locator(".deck__rail [data-deck-present]")).toBeHidden();
  });

  test("the stacked page offers no presenter — there is no deck to drive", async ({ page }) => {
    await page.goto(NO_MARKERS_PATH);
    await expect(page.locator("[data-deck-present]")).toHaveCount(0);
  });
});

test.describe("slides — a plate taller than the stage scrolls, and says so", () => {
  // 6.6 is the kitchen sink's long git session: more lines than any stage.
  const LONG_TERMINAL = "6.6";

  test("the terminal keeps its bar, scrolls its body, and reaches its last line", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#${LONG_TERMINAL}`);
    await deckReady(page);
    const plate = page.locator(`.slide[id="${LONG_TERMINAL}"] .terminal`);
    await expect(plate).toHaveAttribute("data-plate-scroll", /\d+ more lines?/);

    const body = plate.locator(".terminal__body");
    await expect(body).toHaveAttribute("data-plate-body", "");

    const reached = await body.evaluate(async (pre) => {
      pre.scrollTop = pre.scrollHeight;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const lines = pre.querySelectorAll(".terminal__line");
      const last = lines[lines.length - 1].getBoundingClientRect();
      const box = pre.getBoundingClientRect();
      return { scrolled: pre.scrollTop, inView: last.bottom <= box.bottom + 2 };
    });
    expect(reached.scrolled).toBeGreaterThan(0);
    expect(reached.inView).toBe(true);
  });

  test("a plate that fits keeps its own size and takes no band", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#2.3`);
    await deckReady(page);
    await expect(page.locator('.slide[id="2.3"] .terminal')).not.toHaveAttribute(
      "data-plate-scroll",
      /./,
    );
  });
});

test.describe("slides — blocks the stage cannot reflow are scaled, not stretched", () => {
  test("a stepwise pair is scaled to the measure at every stage size", async ({ page }) => {
    for (const width of [900, 1280, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${DEMO_PATH}#6.3`);
      await deckReady(page);
      const fit = await page.locator('.slide[id="6.3"] .stepwise').evaluate((block) => {
        const content = block.closest(".slide__content")!;
        return {
          zoom: Number.parseFloat(getComputedStyle(block).zoom),
          overflow: content.scrollWidth - content.clientWidth,
        };
      });
      expect(fit.zoom).toBeGreaterThan(1);
      expect(fit.overflow).toBeLessThanOrEqual(1);
    }
  });
});

test.describe("slides — the quote reads as the article's quote does", () => {
  const QUOTE_SLIDE = "3.4";

  /**
   * The glyph's box, measured in the font the pseudo-element sets. Its
   * `left` resolves against its own 6em size, which is what used to put it
   * past the gutter and on top of the text.
   */
  const glyphFit = `(() => {
    const bq = document.querySelector('.slide.is-current blockquote')
      || document.querySelector('.e-content blockquote');
    const before = getComputedStyle(bq, '::before');
    const probe = document.createElement('span');
    probe.textContent = '\\u201C';
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font-family:'
      + before.fontFamily + ';font-size:' + before.fontSize
      + ';font-style:' + before.fontStyle + ';line-height:' + before.lineHeight;
    bq.appendChild(probe);
    const advance = probe.getBoundingClientRect().width;
    probe.remove();
    const attribution = getComputedStyle(document.querySelector('.quote__attribution'));
    return {
      gutter: parseFloat(getComputedStyle(bq).paddingLeft),
      glyphRight: parseFloat(before.left) + advance,
      glyphOffset: parseFloat(before.left) / parseFloat(before.fontSize),
      tracking: parseFloat(attribution.letterSpacing) / parseFloat(attribution.fontSize),
      gap: parseFloat(attribution.gap) / parseFloat(attribution.fontSize),
    };
  })()`;

  test("the glyph stays in the gutter at every stage size", async ({ page }) => {
    for (const width of [720, 1024, 1280, 1600]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${DEMO_PATH}#${QUOTE_SLIDE}`);
      await deckReady(page);
      const fit = (await page.evaluate(glyphFit)) as { gutter: number; glyphRight: number };
      expect(fit.glyphRight).toBeLessThan(fit.gutter);
    }
  });

  test("the deck's quote keeps the article's own proportions", async ({ page }) => {
    await page.goto(DEMO_NOTES_PATH);
    const notes = (await page.evaluate(glyphFit)) as Record<string, number>;
    await page.goto(`${DEMO_PATH}#${QUOTE_SLIDE}`);
    await deckReady(page);
    const deck = (await page.evaluate(glyphFit)) as Record<string, number>;

    // One anatomy at two distances: the glyph sits the same fraction of its
    // own size into the gutter, and the attribution keeps one register.
    expect(deck.glyphOffset).toBeCloseTo(notes.glyphOffset, 3);
    expect(deck.tracking).toBeCloseTo(notes.tracking, 3);
    expect(deck.gap).toBeCloseTo(notes.gap, 3);
  });
});

test.describe("slides — a frame's own chrome is not prose", () => {
  const DOT_TOPS = `[...document.querySelectorAll('.code-tour__dot')]
    .map((dot) => Math.round(dot.getBoundingClientRect().top * 10) / 10)`;

  test("the tour's dots share one baseline on the deck, as they do in the notes", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#6.7`);
    await deckReady(page);
    const deck = (await page.evaluate(DOT_TOPS)) as number[];
    expect(deck.length).toBeGreaterThan(1);
    expect(new Set(deck).size).toBe(1);

    await page.goto(DEMO_NOTES_PATH);
    const notes = (await page.evaluate(DOT_TOPS)) as number[];
    expect(new Set(notes).size).toBe(1);
  });
});

test.describe("slides — the deck owns the step, whatever asks for it", () => {
  const TOUR_SLIDE = "6.7";

  test("a tour's own control moves the deck, so the keyboard picks up from there", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#${TOUR_SLIDE}`);
    await deckReady(page);
    const tour = page.locator(".slide.is-current [data-tour]").first();
    await expect(tour).toHaveAttribute("data-tour-step", "1");

    // The plate's own next button: in deck mode it asks the deck rather than
    // walking itself, so the deck's step moves with the plate.
    await tour.locator("[data-tour-next]").click();
    await expect(tour).toHaveAttribute("data-tour-step", "2");

    // A deck that never saw the move would replay step 2 here.
    await step(page, " ");
    await expect(tour).toHaveAttribute("data-tour-step", "3");
  });

  test("a tour off a deck still walks itself", async ({ page }) => {
    await page.goto(DEMO_NOTES_PATH);
    const tour = page.locator("[data-tour]").first();
    await tour.locator("[data-tour-next]").click();
    await expect(tour).toHaveAttribute("data-tour-step", "2");
  });
});

test.describe("slides — a scene the tab was throttling still lands on its step", () => {
  test("the deck re-applies its wait when the page becomes visible", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${ANIM_SLIDE}`);
    await deckReady(page);
    await expectWait(page, ANIM_SLIDE, 0);
    await step(page, " ");
    await expectWait(page, ANIM_SLIDE, 1);

    // A throttled tab runs no animation frames, so a scene activated while
    // it was in the background never reaches the wait the deck asked for.
    // Drift it off that wait, then hand the tab back.
    await page.evaluate(async () => {
      const instances =
        (
          window as unknown as {
            __mcInstances?: Array<{
              presenter: { slideIds: string[]; seekToSlide(id: string): Promise<void> };
            }>;
          }
        ).__mcInstances ?? [];
      const presenter = instances[0].presenter;
      await presenter.seekToSlide(presenter.slideIds[0]);
    });
    await expect
      .poll(async () => (await animationState(page, ANIM_SLIDE))?.at, { timeout: 10000 })
      .toBe(0);

    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expectWait(page, ANIM_SLIDE, 1);
  });
});

// The three quote layouts the deck draws: a quote alone, a quote alone under
// its heading, and a quote among other content.
const QUOTE_PAIR = "3.4";
const QUOTE_ALONE = "3.5";
const QUOTE_MIXED = "3.6";

interface QuoteBand {
  quoteTop: number;
  quoteBottom: number;
  spaceTop: number;
  spaceBottom: number;
  /** Bottom of whatever precedes the quote, or the top of the space. */
  previousBottom: number;
  /** The quote line's own measure and the width it takes. */
  measure: string;
  lineWidth: number;
}

async function quoteBand(page: Page, slide: string): Promise<QuoteBand> {
  return page.evaluate((id) => {
    const section = [...document.querySelectorAll<HTMLElement>(".slide")].find(
      (el) => el.id === id,
    )!;
    const space = section.querySelector<HTMLElement>(".slide__content")!;
    const quote = space.querySelector<HTMLElement>("blockquote")!;
    const line = quote.querySelector<HTMLElement>("p")!;
    const before = quote.previousElementSibling as HTMLElement | null;
    const spaceBox = space.getBoundingClientRect();
    const quoteBox = quote.getBoundingClientRect();
    return {
      quoteTop: quoteBox.top,
      quoteBottom: quoteBox.bottom,
      spaceTop: spaceBox.top,
      spaceBottom: spaceBox.bottom,
      previousBottom: before ? before.getBoundingClientRect().bottom : spaceBox.top,
      measure: getComputedStyle(line).maxWidth,
      lineWidth: line.getBoundingClientRect().width,
    };
  }, slide);
}

test.describe("slides — the three quote layouts", () => {
  test("a quote alone on a slide sits in the middle of the stage", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${QUOTE_ALONE}`);
    await deckReady(page);
    const band = await quoteBand(page, QUOTE_ALONE);
    const quoteMid = (band.quoteTop + band.quoteBottom) / 2;
    const spaceMid = (band.spaceTop + band.spaceBottom) / 2;
    expect(Math.abs(quoteMid - spaceMid)).toBeLessThan(4);
  });

  test("a quote alone under its heading centres in the space below it", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#${QUOTE_PAIR}`);
    await deckReady(page);
    const band = await quoteBand(page, QUOTE_PAIR);
    const quoteMid = (band.quoteTop + band.quoteBottom) / 2;
    const belowMid = (band.previousBottom + band.spaceBottom) / 2;
    expect(Math.abs(quoteMid - belowMid)).toBeLessThan(4);
    // The space below the heading, not the whole stage.
    expect(quoteMid).toBeGreaterThan((band.spaceTop + band.spaceBottom) / 2);
  });

  test("a quote among other content lays out in reading order", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${QUOTE_MIXED}`);
    await deckReady(page);
    const band = await quoteBand(page, QUOTE_MIXED);
    expect(band.quoteTop).toBeGreaterThanOrEqual(band.previousBottom - 1);
    expect(band.quoteTop - band.previousBottom).toBeLessThan(80);
  });

  test("every quote is held to its own measure", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#${QUOTE_MIXED}`);
    await deckReady(page);
    const band = await quoteBand(page, QUOTE_MIXED);
    expect(band.measure).not.toBe("none");
    expect(band.lineWidth).toBeLessThanOrEqual(Number.parseFloat(band.measure) + 1);
  });
});
