import { test, expect } from "@playwright/test";
import {
  DEMO_PATH,
  ENGINE_CHUNK_PATTERN,
  FIDDLE_CHUNK_PATTERN,
  fiddleFigures,
  fiddleInstanceCount,
  motionCanvasFigures,
} from "./helpers";

// Any request under these two prefixes is a candidate fiddle artifact —
// broader than FIDDLE_CHUNK_PATTERN on purpose, so the activation test can
// derive "what activation actually fetched" from reality instead of a
// hand-maintained regex.
const ARTIFACT_PATH_PATTERN = /\/_astro\/|\/fiddle\//;

test.describe("pre-interaction silence", () => {
  test("loading the demo page requests nothing fiddle-related", async ({ page }) => {
    const requestUrls: string[] = [];
    page.on("request", (req) => requestUrls.push(req.url()));

    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");

    expect(requestUrls.filter((url) => FIDDLE_CHUNK_PATTERN.test(url))).toEqual([]);

    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".fiddle-static")).toBeVisible();
    await expect(figure.locator(".fiddle-split")).toHaveCount(0);
  });
});

test.describe("activation", () => {
  test("clicking the fiddle loads the editor with the fence source, the sandboxed iframe reports frames, and activation fetches nothing already loaded pre-interaction", async ({
    page,
  }) => {
    const preInteractionUrls: string[] = [];
    const activationUrls: string[] = [];
    let activated = false;
    page.on("request", (req) => {
      const url = req.url();
      if (!ARTIFACT_PATH_PATTERN.test(url)) return;
      (activated ? activationUrls : preInteractionUrls).push(url);
    });

    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");

    const figure = fiddleFigures(page).first();
    activated = true;
    await figure.locator(".fiddle-preview").click();

    const editorPane = figure.locator(".fiddle-pane-code");
    await expect(editorPane.locator(".cm-content")).toContainText("Pulse");

    const iframe = figure.locator("iframe");
    await expect(iframe).toHaveCount(1);
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");

    const surface = figure.locator(".fiddle-animation-surface");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    // Derived from reality: whatever activation actually fetched under
    // /_astro/ or /fiddle/ must share nothing with what was already fetched
    // before the click — the set itself, not a hand-maintained pattern,
    // is the source of truth for "activation-only" artifacts.
    expect(activationUrls.length).toBeGreaterThan(0);
    const overlap = activationUrls.filter((url) => preInteractionUrls.includes(url));
    expect(overlap).toEqual([]);

    // Belt-and-braces: the pattern still agrees with the derived set.
    expect(preInteractionUrls.filter((url) => FIDDLE_CHUNK_PATTERN.test(url))).toEqual([]);
    expect(activationUrls.some((url) => FIDDLE_CHUNK_PATTERN.test(url))).toBe(true);
  });
});

test.describe("live edit", () => {
  test("editing the source recompiles, runs the edited module, and reports zero errors", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-preview").click();

    const surface = figure.locator(".fiddle-animation-surface");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    // A comment wouldn't prove the edit reached the compiler and ran — a
    // top-level console.log only reaches the console strip if Babel
    // recompiled it, the host sent "run", and the harness's dynamic
    // import() actually evaluated the new module.
    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type('\nconsole.log("recompiled-proof");');

    await expect(figure.locator(".fiddle-console")).toContainText("recompiled-proof", {
      timeout: 10000,
    });
    await expect(figure.locator(".fiddle-console__line--error")).toHaveCount(0);
  });

  test("Tab indents inside the editor and Ctrl+Z undoes it", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+Home");
    const firstLine = figure.locator(".cm-line").first();
    const original = await firstLine.textContent();

    await page.keyboard.press("Tab");
    await expect(firstLine).toHaveText(`  ${original}`);
    // Focus must remain in the editor — Tab indents, it doesn't escape.
    await expect(content).toBeFocused();

    await page.keyboard.press("Control+z");
    await expect(firstLine).toHaveText(original ?? "");
  });
});

test.describe("broken edit", () => {
  test("a syntax error surfaces as a diagnostic and the last good scene keeps running", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-preview").click();

    const surface = figure.locator(".fiddle-animation-surface");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nfunction broken( {");

    await expect(figure.locator(".fiddle-console__line--error")).not.toHaveCount(0, {
      timeout: 10000,
    });

    const frameAfterError = await surface.getAttribute("data-fiddle-frame");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBe(frameAfterError);
  });
});

test.describe("disallowed import", () => {
  test("an unlisted import surfaces an allowlist error naming the specifier", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-preview").click();

    const surface = figure.locator(".fiddle-animation-surface");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type('import _ from "lodash";\n');

    await expect(figure.locator(".fiddle-console__line--error")).toContainText("lodash", {
      timeout: 10000,
    });
  });
});

test.describe("teardown", () => {
  test("navigating away through the client router disposes every instance, and going back re-activates cleanly", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-preview").click();
    await expect(figure.locator("iframe")).toHaveCount(1);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(1);

    // A real link click goes through the ClientRouter — same JS realm, same
    // module scope — unlike page.goto(), which would trivially "pass" this
    // by starting from an empty `instances` array regardless of whether
    // disposeAll() ever ran.
    await page.locator('a[href="/"]').first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(0);

    // Back through the router (same realm again) to prove re-arming, not a
    // fresh load.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${DEMO_PATH}$`));
    const figureAgain = fiddleFigures(page).first();
    await expect(figureAgain.locator(".fiddle-split")).toHaveCount(0);
    await figureAgain.locator(".fiddle-preview").click();
    await expect(figureAgain.locator("iframe")).toHaveCount(1);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(1);
  });
});

test.describe("vendor response headers", () => {
  test("vendor module responses during activation carry CORS headers", async ({ page }) => {
    const vendorResponses: import("@playwright/test").Response[] = [];
    page.on("response", (res) => {
      if (/\/fiddle\/[^/]+\/\S+/.test(new URL(res.url()).pathname)) {
        vendorResponses.push(res);
      }
    });

    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-preview").click();

    const surface = figure.locator(".fiddle-animation-surface");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    expect(vendorResponses.length).toBeGreaterThan(0);
    for (const response of vendorResponses) {
      expect(response.headers()["access-control-allow-origin"]).toBe("*");
    }
  });
});

test.describe("zero-bytes on a page that isn't interacted with", () => {
  test("clicking a motion-canvas player on the demo page requests nothing fiddle-related", async ({
    page,
  }) => {
    const requestUrls: string[] = [];
    page.on("request", (req) => requestUrls.push(req.url()));

    await page.goto(DEMO_PATH);
    const mcFigure = motionCanvasFigures(page).nth(1);
    await mcFigure.locator(".mc-play-btn").click();

    await expect
      .poll(() => requestUrls.some((url) => ENGINE_CHUNK_PATTERN.test(url)), {
        timeout: 10000,
      })
      .toBe(true);

    expect(requestUrls.filter((url) => FIDDLE_CHUNK_PATTERN.test(url))).toEqual([]);
  });
});
