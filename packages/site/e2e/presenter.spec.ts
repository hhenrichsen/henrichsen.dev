import { test, expect, type Page } from "@playwright/test";
import {
  DEMO_PATH as PLAYER_PATH,
  ENGINE_CHUNK_PATTERN,
  mcInstanceCount,
  primeCachedEngineFlag,
} from "./helpers";

// The draft testbed: fragments on 1.2, speaker notes on 1.2, an animation
// slide with a real player.
const DEMO_PATH = "/lecture/demo/slides-kitchen-sink/slides";
// A second, unrelated deck — the cross-talk control.
const OTHER_PATH = "/lecture/sb05/01---priorities-of-a-startup/slides";
/** The kitchen sink's animation slide, matching slides.spec.ts. */
const ANIM_SLIDE = "4.6";

async function deckReady(page: Page): Promise<void> {
  await page.locator('.deck[data-mode="deck"]').waitFor();
}

/** The staged slide, never the copy the next-step preview holds. */
async function stagedId(page: Page): Promise<string> {
  const staged = page.locator(
    ".presenter__pane--now .slide.is-current, .deck:not([data-presenter]) .slide.is-current",
  );
  return (await staged.first().getAttribute("id")) ?? "";
}

declare global {
  interface Window {
    __edges?: string[];
  }
}

/** Records the edge of every move a window runs, however short-lived. */
async function watchEdges(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen: string[] = [];
    window.__edges = seen;
    new MutationObserver(() => {
      const edge = document.documentElement.dataset.deckMove;
      if (edge !== undefined) seen.push(edge);
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-deck-move"],
    });
  });
}

function edgesOf(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__edges ?? []);
}

async function openPresenter(page: Page): Promise<Page> {
  const [presenter] = await Promise.all([
    page.context().waitForEvent("page"),
    page.keyboard.press("p"),
  ]);
  await presenter.locator(".presenter__bar").waitFor();
  await presenter.locator(".presenter__pane--now .deck__stage").waitFor();
  return presenter;
}

test.describe("slides — the presenter window", () => {
  test("P opens a presenter on the same deck, and either window moves the other", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#1.1`);
    await deckReady(page);
    const presenter = await openPresenter(page);

    expect(new URL(presenter.url()).searchParams.has("presenter")).toBe(true);
    expect(new URL(presenter.url()).pathname).toBe(DEMO_PATH);
    expect(await stagedId(presenter)).toBe("1.1");
    await expect(presenter.locator(".presenter__count")).toHaveText(/^1\.1 \/ \d+(\.\d+)?$/);

    // Deck → presenter.
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => stagedId(presenter)).toBe("1.2");
    await expect(presenter.locator("[data-deck-count]")).toHaveText(
      await page.locator("[data-deck-count]").innerText(),
    );
    await expect(presenter.locator(".presenter__notes")).toContainText(
      "Speaker notes ride with the slide",
    );

    // Presenter → deck.
    await presenter.bringToFront();
    await presenter.keyboard.press("ArrowDown");
    await expect.poll(() => stagedId(page)).toBe("1.3");
    await expect.poll(() => stagedId(presenter)).toBe("1.3");
    await expect(presenter.locator(".presenter__pane--notes")).toHaveAttribute(
      "data-empty",
      "",
    );

    // Deep-linking every render must not cost the window its own flag.
    expect(new URL(presenter.url()).searchParams.has("presenter")).toBe(true);
    expect(new URL(presenter.url()).hash).toBe("#1.3");

    // The deck window keeps its own layout; only the presenter is re-laid.
    await expect(page.locator(".deck[data-presenter]")).toHaveCount(0);
    await expect(presenter.locator(".deck[data-presenter]")).toHaveCount(1);
  });

  test("the next preview shows the state the next advance will produce", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#1.2`);
    await deckReady(page);
    const presenter = await openPresenter(page);

    const copy = presenter.locator(".presenter__pane--next .slide");
    const staged = presenter.locator(".presenter__pane--now .slide.is-current");
    await expect(presenter.locator(".presenter__label").nth(1)).toHaveText(
      "Next · step 1 of 3",
    );
    // Nothing is stepped on the stage yet; the preview already shows step one.
    await expect(staged.locator(".fragment[data-fragment]")).toHaveCount(0);
    await expect(copy.locator('.fragment[data-fragment="current"]')).toHaveCount(1);

    await page.keyboard.press(" ");
    await expect(staged.locator('.fragment[data-fragment="current"]')).toHaveCount(1);
    await expect(presenter.locator(".presenter__label").nth(1)).toHaveText(
      "Next · step 2 of 3",
    );
    await expect(copy.locator('.fragment[data-fragment="shown"]')).toHaveCount(1);
    await expect(copy.locator('.fragment[data-fragment="current"]')).toHaveCount(1);

    // Once the fragments run out the preview becomes the next slide itself.
    for (let step = 0; step < 2; step++) await page.keyboard.press(" ");
    await expect(presenter.locator(".presenter__label").nth(1)).toHaveText("Next · 1.3");

    // The copy carries no ids and no player hooks back into the document.
    expect(await copy.evaluate((node) => node.querySelectorAll("[id]").length)).toBe(0);
    expect(await copy.getAttribute("id")).toBeNull();
  });

  test("the timer starts on the first advance, and pause and reset hold it", async ({
    page,
  }) => {
    await page.goto(`${DEMO_PATH}#1.1`);
    await deckReady(page);
    const presenter = await openPresenter(page);

    const run = presenter.locator(".presenter__key").first();
    const reset = presenter.locator(".presenter__key").nth(1);
    const elapsed = presenter.locator(".presenter__elapsed");
    const pulse = presenter.locator(".presenter__pulse");

    // Opening the window is not an advance.
    await expect(run).toHaveText("Start");
    await expect(pulse).toHaveAttribute("data-zone", "ahead");
    await expect(elapsed).toHaveText("0:00");

    await page.keyboard.press("ArrowDown");
    await expect(run).toHaveText("Pause");
    await expect(pulse).toHaveAttribute("data-zone", "current");
    await expect(elapsed).not.toHaveText("0:00", { timeout: 4000 });

    await run.click();
    await expect(run).toHaveText("Start");
    await expect(pulse).toHaveAttribute("data-zone", "ahead");
    const held = await elapsed.innerText();
    await page.waitForTimeout(1500);
    await expect(elapsed).toHaveText(held);

    // A later advance does not resume a clock the speaker paused.
    await page.keyboard.press("ArrowDown");
    await expect(elapsed).toHaveText(held);

    await reset.click();
    await expect(elapsed).toHaveText("0:00");
    // Reset arms it again: the next advance starts a fresh talk.
    await page.keyboard.press("ArrowDown");
    await expect(run).toHaveText("Pause");
  });

  test("a second deck in another tab never hears the first deck's moves", async ({
    page,
    context,
  }) => {
    await page.goto(`${DEMO_PATH}#1.1`);
    await deckReady(page);
    const presenter = await openPresenter(page);

    const other = await context.newPage();
    await other.goto(`${OTHER_PATH}#1.1`);
    await deckReady(other);

    await page.keyboard.press("ArrowDown");
    await expect.poll(() => stagedId(presenter)).toBe("1.2");
    expect(await stagedId(other)).toBe("1.1");

    await other.keyboard.press("ArrowDown");
    expect(await stagedId(page)).toBe("1.2");
    expect(await stagedId(presenter)).toBe("1.2");
  });

  test("a presenter window keeps its players inert, cached engine or not", async ({
    context,
  }) => {
    // Control: with the engine stamped as cached, the ordinary deck takes
    // BaseLayout's eager path and pulls the engine chunk down.
    const deck = await context.newPage();
    const deckRequests: string[] = [];
    deck.on("request", (request) => {
      if (ENGINE_CHUNK_PATTERN.test(request.url())) deckRequests.push(request.url());
    });
    await primeCachedEngineFlag(deck);
    await deck.goto(DEMO_PATH);
    await deck.waitForLoadState("networkidle");
    expect(deckRequests.length).toBeGreaterThan(0);
    // A control that accepted zero would hold for a deck that never hydrated.
    await expect.poll(() => mcInstanceCount(deck), { timeout: 15000 }).toBeGreaterThan(0);

    const presenter = await context.newPage();
    const engineRequests: string[] = [];
    presenter.on("request", (request) => {
      if (ENGINE_CHUNK_PATTERN.test(request.url())) engineRequests.push(request.url());
    });
    await primeCachedEngineFlag(presenter);
    await presenter.goto(`${DEMO_PATH}?presenter`);
    await presenter.locator(".presenter__bar").waitFor();
    await presenter.waitForLoadState("networkidle");

    await expect(presenter.locator("[data-motion-canvas]")).toHaveCount(2);
    await expect(presenter.locator("canvas")).toHaveCount(0);
    await expect(presenter.locator("[data-motion-canvas-initialized]")).toHaveCount(0);
    expect(engineRequests).toEqual([]);
    expect(await mcInstanceCount(presenter)).toBe(-1);

    // Clicking a player in the presenter is chrome, not an activation.
    await presenter.locator(".presenter__pane--now").click();
    await presenter.waitForTimeout(1000);
    expect(engineRequests).toEqual([]);

    // Staging the animation slide itself is where the deck used to fetch the
    // engine behind BaseLayout's guards.
    await presenter.goto(`${DEMO_PATH}?presenter#${ANIM_SLIDE}`);
    await presenter.locator(".presenter__bar").waitFor();
    await presenter.waitForLoadState("networkidle");
    await expect
      .poll(() => stagedId(presenter), { timeout: 5000 })
      .toBe(ANIM_SLIDE);
    await presenter.keyboard.press(" ");
    await presenter.waitForTimeout(1000);

    await expect(presenter.locator("canvas")).toHaveCount(0);
    await expect(presenter.locator("[data-motion-canvas-initialized]")).toHaveCount(0);
    expect(engineRequests).toEqual([]);
    expect(await mcInstanceCount(presenter)).toBe(-1);
  });

  test("the query key alone does not disable a page that has no deck", async ({ page }) => {
    const engineRequests: string[] = [];
    page.on("request", (request) => {
      if (ENGINE_CHUNK_PATTERN.test(request.url())) engineRequests.push(request.url());
    });
    await primeCachedEngineFlag(page);
    await page.goto(`${PLAYER_PATH}?presenter`);
    await page.waitForLoadState("networkidle");

    await expect(page.locator(".deck[data-deck]")).toHaveCount(0);
    expect(engineRequests.length).toBeGreaterThan(0);
    await expect.poll(() => mcInstanceCount(page), { timeout: 15000 }).toBeGreaterThan(0);
  });

  test("the flag alone renders a console and waits for a deck to appear", async ({ page }) => {
    await page.goto(`${DEMO_PATH}?presenter#3.2`);
    await deckReady(page);
    await expect(page.locator(".presenter__bar")).toBeVisible();
    await expect(page.locator(".presenter__pane--now .deck__stage")).toBeVisible();
    await expect(page.locator(".presenter__count")).toHaveText(/^3\.2 \/ \d+(\.\d+)?$/);
    // P in a presenter window opens nothing.
    await page.keyboard.press("p");
    await page.waitForTimeout(500);
    expect(page.context().pages()).toHaveLength(1);
  });

  test("the console swaps at once while the projector animates", async ({ page }) => {
    await page.goto(`${DEMO_PATH}#1.1`);
    await deckReady(page);
    const presenter = await openPresenter(page);
    await watchEdges(page);
    await watchEdges(presenter);

    // The console is an instrument: its own keys move it with no transition.
    await presenter.bringToFront();
    await presenter.keyboard.press("ArrowDown");
    expect(await stagedId(presenter)).toBe("1.2");
    expect(await edgesOf(presenter)).toEqual([]);
    await expect(presenter.locator("[data-vt], [data-enter], [data-leave]")).toHaveCount(0);

    // The projector follows, and there the move is a move.
    await expect.poll(() => stagedId(page)).toBe("1.2");
    expect(await edgesOf(page)).toEqual(["down"]);
  });
});
