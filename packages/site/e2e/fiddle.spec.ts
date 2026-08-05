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
    await expect(figure.locator(".fiddle-frame")).toBeVisible();
    await expect(figure.locator(".code-shell")).toBeVisible();
    await expect(figure.locator(".cm-editor")).toHaveCount(0);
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
    await figure.locator("button.fiddle-activate").click();

    const editorPane = figure.locator(".fiddle-pane-code");
    await expect(editorPane.locator(".cm-content")).toContainText("Pulse");

    const iframe = figure.locator("iframe");
    await expect(iframe).toHaveCount(1);
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");

    const surface = figure.locator(".fiddle-canvas-box");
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
    await figure.locator("button.fiddle-activate").click();

    const surface = figure.locator(".fiddle-canvas-box");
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
    await figure.locator("button.fiddle-activate").click();

    const surface = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    // Unmatched closing braces, not an unclosed opener: closeBrackets()
    // (wired up for the ported autocomplete) auto-pairs openers as they're
    // typed, which would quietly balance an unclosed `(`/`{` and defeat
    // this test. Stray closers aren't auto-paired, so this is broken no
    // matter what the editor's bracket matching does.
    await page.keyboard.type("\n)))");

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
    await figure.locator("button.fiddle-activate").click();

    const surface = figure.locator(".fiddle-canvas-box");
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
    await figure.locator("button.fiddle-activate").click();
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
    await expect(figureAgain.locator(".cm-editor")).toHaveCount(0);
    await figureAgain.locator("button.fiddle-activate").click();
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
    await figure.locator("button.fiddle-activate").click();

    const surface = figure.locator(".fiddle-canvas-box");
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

test.describe("no relayout on activation", () => {
  test("the frame, both panes, and the canvas box keep their bounding boxes across activation", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const frame = figure.locator(".fiddle-frame");
    const codePane = figure.locator(".fiddle-pane-code");
    const animationPane = figure.locator(".fiddle-pane-animation");
    const canvasBox = figure.locator(".fiddle-canvas-box");
    // Pin scroll position before either measurement — click()'s own
    // auto-scroll-into-view would otherwise shift every viewport-relative Y
    // between the two reads, which is a scroll artifact, not a relayout.
    await frame.scrollIntoViewIfNeeded();

    const before = {
      frame: await frame.boundingBox(),
      code: await codePane.boundingBox(),
      animation: await animationPane.boundingBox(),
      canvas: await canvasBox.boundingBox(),
      poster: await figure.locator(".fiddle-poster").boundingBox(),
    };
    expect(before.frame).not.toBeNull();
    expect(before.code).not.toBeNull();
    expect(before.animation).not.toBeNull();
    expect(before.canvas).not.toBeNull();
    expect(before.poster).not.toBeNull();

    await figure.locator("button.fiddle-activate").click();
    await expect(figure.locator(".cm-editor")).toBeVisible();
    const iframe = figure.locator("iframe");
    await expect(iframe).toHaveCount(1);
    // Read the iframe's box before the first frame arrives and removes the
    // poster — item 6's stacking fix only matters if they're the same box.
    const iframeBox = await iframe.boundingBox();
    expect(iframeBox).not.toBeNull();
    expect(iframeBox!.width).toBeCloseTo(before.poster!.width, 0);
    expect(iframeBox!.height).toBeCloseTo(before.poster!.height, 0);
    expect(iframeBox!.x).toBeCloseTo(before.poster!.x, 0);
    expect(iframeBox!.y).toBeCloseTo(before.poster!.y, 0);

    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    const after = {
      frame: await frame.boundingBox(),
      code: await codePane.boundingBox(),
      animation: await animationPane.boundingBox(),
      canvas: await canvasBox.boundingBox(),
    };
    for (const key of ["frame", "code", "animation", "canvas"] as const) {
      const b = before[key]!;
      const a = after[key]!;
      close(a.x, b.x);
      close(a.y, b.y);
      close(a.width, b.width);
      close(a.height, b.height);
    }
  });

  test("a console line from a live edit doesn't grow the frame", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const frame = figure.locator(".fiddle-frame");
    await frame.scrollIntoViewIfNeeded();
    await figure.locator("button.fiddle-activate").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const before = await frame.boundingBox();
    expect(before).not.toBeNull();

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type('\nconsole.log("frame-height-proof");');
    await expect(figure.locator(".fiddle-console")).toContainText("frame-height-proof", {
      timeout: 10000,
    });

    const after = await frame.boundingBox();
    expect(after).not.toBeNull();
    expect(Math.abs(after!.height - before!.height)).toBeLessThanOrEqual(1);
  });
});

test.describe("portrait aspect ratio", () => {
  test("a portrait fiddle's canvas box keeps its declared ratio, letterboxed on both axes", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).nth(1);
    await expect(figure.locator("figcaption")).toContainText("Portrait");

    const box = await figure.locator(".fiddle-canvas-box img").boundingBox();
    expect(box).not.toBeNull();
    const ratio = box!.width / box!.height;
    expect(ratio).toBeCloseTo(1080 / 1920, 1);
  });
});

test.describe("player controls", () => {
  test("the play/pause control flips the running state and reflects it in data-paused", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
    // Activation is itself the play action.
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("false");

    const playButton = figure.locator(".mc-play-btn");
    await playButton.click();
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("true");

    await playButton.click();
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("false");
  });

  test("dragging the scrub track seeks the running scene", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
    await figure.locator(".mc-play-btn").click();
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("true");

    const track = figure.locator(".mc-scrub-track");
    const trackBox = await track.boundingBox();
    expect(trackBox).not.toBeNull();
    const before = await track.getAttribute("aria-valuenow");

    await page.mouse.click(trackBox!.x + trackBox!.width * 0.75, trackBox!.y + trackBox!.height / 2);

    await expect.poll(() => track.getAttribute("aria-valuenow")).not.toBe(before);
  });
});

test.describe("header buttons", () => {
  test("run recompiles the current editor content", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const runButton = figure.locator(".fiddle-run");
    await expect(runButton).toBeEnabled();

    // Type an edit that logs a unique marker, but click Run immediately
    // (well inside the debounce window) instead of waiting it out — only a
    // real compile, triggered by the button, can make the marker land.
    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type('\nconsole.log("run-button-proof");');
    await runButton.click();

    await expect(figure.locator(".fiddle-console")).toContainText("run-button-proof", {
      timeout: 10000,
    });
  });

  test("reset restores the editor to the exact original fence source", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const content = figure.locator(".cm-content");
    const original = await content.textContent();

    const resetButton = figure.locator(".fiddle-reset");
    await expect(resetButton).toBeEnabled();
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n// mutated");
    await expect(content).toContainText("mutated");

    await resetButton.click();
    await expect.poll(() => content.textContent()).toBe(original);
  });

  // Reads whatever text the app's own navigator.clipboard.writeText() call
  // was given, instead of round-tripping through the real OS clipboard:
  // that clipboard is a single shared resource, and this suite runs with
  // multiple parallel workers that would otherwise race each other's copies.
  function captureClipboardWrites(page: import("@playwright/test").Page): Promise<void> {
    return page.addInitScript(() => {
      (window as unknown as { __copied: string[] }).__copied = [];
      const original = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (text: string) => {
        (window as unknown as { __copied: string[] }).__copied.push(text);
        return original(text).catch(() => {});
      };
    });
  }

  function lastCopied(page: import("@playwright/test").Page): Promise<string | undefined> {
    return page.evaluate(
      () => (window as unknown as { __copied: string[] }).__copied.at(-1),
    );
  }

  test("copy puts the exact current editor content on the clipboard, including a live edit", async ({
    page,
  }) => {
    await captureClipboardWrites(page);
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n// copy-me-marker");

    // window.__fiddleInstances (exposed unconditionally by fiddle-runtime.ts
    // for exactly this kind of check) reads CodeMirror's real document
    // text — `.cm-content`'s DOM textContent wouldn't have real newlines
    // between lines, so it's not a reliable oracle for the clipboard.
    const expected = await page.evaluate(
      () =>
        (
          window as unknown as {
            __fiddleInstances: { editor: { getValue(): string } }[];
          }
        ).__fiddleInstances[0]!.editor.getValue(),
    );
    expect(expected).toContain("copy-me-marker");

    await figure.locator(".fiddle-copy").click();
    await expect.poll(() => lastCopied(page)).toBe(expected);
  });

  test("copy works before activation, exactly matching the static fence source", async ({
    page,
  }) => {
    await captureClipboardWrites(page);
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    // Mirrors BaseLayout.astro's staticFiddleSource(): join each rendered
    // line's own text (line numbers/diff markers are CSS pseudo-elements,
    // so this is already clean source), not the whole block's textContent
    // (which wouldn't have the newlines between lines).
    const source = await figure.locator(".code-shell__code").evaluate((code) =>
      Array.from(code.querySelectorAll(".line"))
        .map((line) => line.textContent ?? "")
        .join("\n"),
    );

    await figure.locator(".fiddle-copy").click();
    await expect.poll(() => lastCopied(page)).toBe(source);
  });
});

test.describe("autocomplete", () => {
  test("typing a partial component name offers a JSX completion", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const content = figure.locator(".cm-content");
    await expect(content).toContainText("Pulse", { timeout: 10000 });
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n<Circle fi");
    await page.keyboard.press("Control+Space");

    await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible({ timeout: 10000 });
    await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("fill");
  });

  test("typing inside an attribute value offers symbol completion, not JSX props", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator("button.fiddle-activate").click();

    const content = figure.locator(".cm-content");
    await expect(content).toContainText("Pulse", { timeout: 10000 });
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n<Circle fill={cre");
    await page.keyboard.press("Control+Space");

    await expect(page.locator(".cm-tooltip-autocomplete")).toBeVisible({ timeout: 10000 });
    await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("createRef");
    await expect(page.locator(".cm-tooltip-autocomplete")).not.toContainText("fill");
  });
});
