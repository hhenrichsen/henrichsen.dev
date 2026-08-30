import { test, expect, type Page } from "@playwright/test";
import {
  activateFiddle,
  DEMO_PATH,
  editorValue,
  ENGINE_CHUNK_PATTERN,
  FIDDLE_CHUNK_PATTERN,
  fiddleFigures,
  fiddleInstanceCount,
  motionCanvasFigures,
  primeCachedFiddleFlag,
  readFiddleVendorStamp,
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
    await activateFiddle(figure);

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
    await activateFiddle(figure);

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

    await expect(figure.locator(".fiddle-drawer__body")).toContainText("recompiled-proof", {
      timeout: 10000,
    });
    await expect(figure.locator(".fiddle-drawer__line--error")).toHaveCount(0);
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
    await activateFiddle(figure);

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

    await expect(figure.locator(".fiddle-drawer__line--error")).not.toHaveCount(0, {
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
    await activateFiddle(figure);

    const surface = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => surface.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type('import _ from "lodash";\n');

    await expect(figure.locator(".fiddle-drawer__line--error")).toContainText("lodash", {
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
    await activateFiddle(figure);
    await expect(figure.locator("iframe")).toHaveCount(1);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(1);

    // This test is about manual re-activation after dispose, a separate
    // concern from the eager fast path (its own describe block below) — the
    // activation above just stamped `fiddle-runtime`, which would otherwise
    // auto-hydrate every fiddle on the page when navigating back.
    await page.evaluate(() => localStorage.removeItem("fiddle-runtime"));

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
    await activateFiddle(figureAgain);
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
    await activateFiddle(figure);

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

    await activateFiddle(figure);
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
    await activateFiddle(figure);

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
    await expect(figure.locator(".fiddle-drawer__body")).toContainText("frame-height-proof", {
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
    await expect(figure.locator(".fiddle-caption")).toContainText("Portrait");

    const box = await figure.locator(".fiddle-canvas-box img").boundingBox();
    expect(box).not.toBeNull();
    const ratio = box!.width / box!.height;
    expect(ratio).toBeCloseTo(1080 / 1920, 1);

    // Height-bound, not clamped to a fixed short box: the media rect
    // aspect-fits against the column's actual available height, so a
    // portrait scene should render meaningfully taller/wider than a fixed
    // ~150px-tall box would ever allow.
    expect(box!.height).toBeGreaterThan(200);
  });

  // Owner finding: circles rendered as ovals. The harness rendered every
  // scene at the 1920x1080 default regardless of the fence's declared size,
  // and once the harness canvas stretched to fill its (correctly portrait)
  // box, the 16:9 buffer deformed with it. The fence size now reaches the
  // harness (figure data-width/height -> host `configure` message), so the
  // live render buffer must match the declared ratio.
  test("the live harness renders at the fence's declared size, so shapes keep their proportions", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).nth(1);
    await activateFiddle(figure);

    const harnessFrame = await figure
      .locator(".fiddle-canvas-media iframe")
      .elementHandle()
      .then((handle) => handle?.contentFrame());
    expect(harnessFrame).not.toBeNull();
    await expect
      .poll(() =>
        harnessFrame!.evaluate(() => {
          const canvas = document.querySelector("canvas");
          return canvas ? { w: canvas.width, h: canvas.height } : null;
        }),
      )
      .toEqual({ w: 1080, h: 1920 });
  });
});

test.describe("player controls", () => {
  test("the play/pause control flips the running state and reflects it in data-paused", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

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
    await activateFiddle(figure);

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
    await activateFiddle(figure);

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

    await expect(figure.locator(".fiddle-drawer__body")).toContainText("run-button-proof", {
      timeout: 10000,
    });
  });

  test("reset restores the editor to the exact original fence source", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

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
    await activateFiddle(figure);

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
    await activateFiddle(figure);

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
    await activateFiddle(figure);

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

  // Acceptance example 2: `<Re` offers the unimported `Rect`, and accepting
  // it both completes the tag AND inserts the import line —
  // ts-completion.ts's async apply path (withhold insert, await
  // completionDetails, dispatch one atomic transaction). Rect specifically
  // (not Circle): the demo fence's Pulse component already imports Circle,
  // so a completion for it would land in an existing import line whether or
  // not auto-import actually ran — Rect is genuinely absent, so its import
  // line appearing is real signal, not a false positive off a pre-existing
  // import.
  test("accepting an unimported JSX component completion inserts the tag AND the import line", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

    const content = figure.locator(".cm-content");
    await expect(content).toContainText("Pulse", { timeout: 10000 });
    const before = await editorValue(page);
    expect(before).not.toMatch(/\bRect\b/);

    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n<Re");

    const tooltip = page.locator(".cm-tooltip-autocomplete");
    await expect(tooltip).toContainText("Rect", { timeout: 10000 });
    // Click the exact "Rect" option rather than pressing Enter: a JSX tag
    // name has no contextual type, so this position is ordered by the general
    // ranking alone, which does not separate two same-tier `Re…` candidates.
    await tooltip.locator(".cm-completionLabel", { hasText: /^Rect$/ }).click();

    await expect.poll(async () => editorValue(page), { timeout: 10000 }).toContain("<Rect");
    const after = await editorValue(page);
    expect(after).toMatch(/import \{[^}]*\bRect\b[^}]*\} from "@canvas-commons\/2d";/);
  });

  // Acceptance example 3: `@color` above a class field offers `colorSignal`,
  // and accepting it auto-imports it the same way. Not `@signal` — the
  // fence's own Pulse component already imports `signal`, which is exactly
  // the false-positive the JSX case above avoids by using Rect instead of
  // Circle.
  test("accepting a decorator completion (@colorSignal) auto-imports it", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

    const content = figure.locator(".cm-content");
    await expect(content).toContainText("Pulse", { timeout: 10000 });
    const before = await editorValue(page);
    expect(before).not.toMatch(/\bcolorSignal\b/);

    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nclass Blip {\n  @color");

    const tooltip = page.locator(".cm-tooltip-autocomplete");
    await expect(tooltip).toContainText("colorSignal", { timeout: 10000 });
    await tooltip.locator(".cm-completionLabel", { hasText: /^colorSignal$/ }).click();

    await expect.poll(async () => editorValue(page), { timeout: 10000 }).toContain("@colorSignal");
    const after = await editorValue(page);
    expect(after).toMatch(/import \{[^}]*\bcolorSignal\b[^}]*\} from "@canvas-commons\/2d";/);
  });
});

// The visible order, not just membership: entries whose type is assignable to
// the expected type at the cursor lead the dropdown under a heading naming
// that type, and everything else follows under "other".
test.describe("autocomplete — contextual ranking", () => {
  async function labelsInOrder(page: Page): Promise<string[]> {
    return page.locator(".cm-tooltip-autocomplete .cm-completionLabel").allTextContents();
  }

  test("a numeric decorator argument leads with the number, not the same-prefix string", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

    const content = figure.locator(".cm-content");
    await expect(content).toContainText("Pulse", { timeout: 10000 });
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nconst scaled = (factor: number) => (_t: unknown, _k: string) => {};");
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nconst spin = 3;");
    await page.keyboard.press("Control+End");
    await page.keyboard.type('\nconst spinner = "x";');
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nclass Blip {");
    await page.keyboard.type("\n@scaled(sp");

    const tooltip = page.locator(".cm-tooltip-autocomplete");
    await expect(tooltip).toContainText("spin", { timeout: 10000 });
    await expect(tooltip.locator("completion-section").first()).toHaveText("number");

    const labels = await labelsInOrder(page);
    expect(labels[0]).toBe("spin");
    expect(labels.indexOf("spin")).toBeLessThan(labels.indexOf("spinner"));
  });

  test("a Layout-typed parameter leads with the unimported subclass, not the lib globals", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

    const content = figure.locator(".cm-content");
    await expect(content).toContainText("Pulse", { timeout: 10000 });
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type('\nconst stage = (node: import("@canvas-commons/2d").Layout) => node;');
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nstage(Re");

    const tooltip = page.locator(".cm-tooltip-autocomplete");
    await expect(tooltip).toContainText("Rect", { timeout: 10000 });
    await expect(tooltip.locator("completion-section").first()).toHaveText("Layout");

    const labels = await labelsInOrder(page);
    expect(labels[0]).toBe("Rect");
    expect(labels.indexOf("Rect")).toBeLessThan(labels.indexOf("ReadableStream"));
  });
});

test.describe("ts language service — cross-fiddle isolation", () => {
  test("a symbol defined in one fiddle never completes in another", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figures = fiddleFigures(page);
    await expect(figures).toHaveCount(2, { timeout: 10000 });

    const first = figures.nth(0);
    const second = figures.nth(1);
    await activateFiddle(first);
    await activateFiddle(second);

    const firstContent = first.locator(".cm-content");
    await firstContent.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nconst onlyInFiddleOne = 12345;\n");

    const secondContent = second.locator(".cm-content");
    await secondContent.click();
    await page.keyboard.press("Control+End");

    // Prove the second editor's completion pipeline is actually live
    // BEFORE trusting an absence of a tooltip as isolation — otherwise "no
    // tooltip" is equally consistent with "isolation held" and "the
    // ts-worker just isn't ready yet", and this test would pass for the
    // wrong reason.
    await page.keyboard.type("\nconst readyProbe = Ci");
    await expect(page.locator(".cm-tooltip-autocomplete")).toContainText("Circle", { timeout: 10000 });
    await page.keyboard.press("Escape");

    await page.keyboard.type("\nonlyInFiddleO");
    await page.keyboard.press("Control+Space");

    // Either no tooltip appears, or one appears without the leaked symbol —
    // both are the isolation contract; a tooltip containing the identifier
    // would be the failure this test exists to catch. The probe above rules
    // out "no tooltip because completions aren't working at all" as an
    // explanation for the former.
    const tooltip = page.locator(".cm-tooltip-autocomplete");
    await page.waitForTimeout(500);
    if (await tooltip.isVisible()) {
      await expect(tooltip).not.toContainText("onlyInFiddleOne");
    }
  });
});

test.describe("broad activation surface", () => {
  test("clicking the code pane activates", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-pane-code").click();
    await expect(figure.locator(".cm-editor")).toBeVisible();
  });

  test("clicking the play button activates and starts playback", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".mc-play-btn").click();

    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("false");
  });

  test("clicking run before activation activates and compiles", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".cm-editor")).toHaveCount(0);

    await figure.locator(".fiddle-run").click();

    await expect(figure.locator(".cm-editor")).toBeVisible();
    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
  });

  test("copy never activates the fiddle", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await figure.locator(".fiddle-copy").click();
    // toHaveCount(0) alone would pass instantly regardless of whether
    // activation is merely still in flight (a false pass) — hold here long
    // enough that a real (wrongly triggered) activation would have finished,
    // then assert it never started at all.
    await page.waitForTimeout(2000);
    await expect(figure.locator(".cm-editor")).toHaveCount(0);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(-1);
  });
});

test.describe("output drawer", () => {
  test("ships collapsed by default, and the toggle opens it without activating the fiddle", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const drawer = figure.locator(".fiddle-drawer");
    await expect(drawer).toHaveAttribute("data-open", "false");
    await expect(drawer.locator(".fiddle-drawer__label")).toContainText("0 LINES");

    await drawer.locator(".fiddle-drawer__toggle").click();
    await expect(drawer).toHaveAttribute("data-open", "true");
    await expect(figure.locator(".cm-editor")).toHaveCount(0);

    await drawer.locator(".fiddle-drawer__toggle").click();
    await expect(drawer).toHaveAttribute("data-open", "false");
  });

  test("the header strip doesn't shift when a line is collapsed vs expanded, and the count updates live while collapsed", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const frame = figure.locator(".fiddle-frame");
    const header = figure.locator(".fiddle-drawer__header");
    await frame.scrollIntoViewIfNeeded();
    const frameBefore = await frame.boundingBox();
    const before = await header.boundingBox();
    expect(frameBefore).not.toBeNull();
    expect(before).not.toBeNull();

    await activateFiddle(figure);
    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    // The demo scene logs its own lines on activation (and again each time
    // it loops), so the count isn't a fixed "0 -> 1" — assert the marker
    // line actually landed instead of a literal count.
    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type('\nconsole.log("drawer-count-proof");');

    await expect
      .poll(
        () =>
          figure
            .locator(".fiddle-drawer__line")
            .filter({ hasText: "drawer-count-proof" })
            .count(),
        { timeout: 10000 },
      )
      .toBeGreaterThan(0);

    // Position relative to the frame's own top, not the viewport — typing
    // into the editor can scroll the page (bringing the caret into view),
    // which would otherwise read as a false "shift" here.
    const frameAfter = await frame.boundingBox();
    const after = await header.boundingBox();
    expect(frameAfter).not.toBeNull();
    expect(after).not.toBeNull();
    expect(Math.abs(after!.height - before!.height)).toBeLessThanOrEqual(1);
    expect(
      Math.abs(after!.y - frameAfter!.y - (before!.y - frameBefore!.y)),
    ).toBeLessThanOrEqual(1);
  });

  test("expanding after activation shows the scene's own console lines, timestamped, and flips the toggle's text and aria-expanded", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    // The demo's first fiddle scene logs a few lines of its own
    // ("pulse: mounting"/"scaling up"/"settled") — a real, non-empty
    // fixture, not a synthetic console.log typed in by the test.
    await activateFiddle(figure);
    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    const drawer = figure.locator(".fiddle-drawer");
    await expect
      .poll(async () => (await drawer.locator(".fiddle-drawer__line").count()) > 0, {
        timeout: 10000,
      })
      .toBe(true);

    const toggle = drawer.locator(".fiddle-drawer__toggle");
    await expect(toggle).toHaveText("▸ Expand");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await toggle.click();
    await expect(drawer).toHaveAttribute("data-open", "true");
    await expect(toggle).toHaveText("▾ Collapse");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    const lines = drawer.locator(".fiddle-drawer__line");
    await expect(lines.first()).toContainText("pulse: mounting");
    const firstLineText = await lines.first().textContent();
    expect(firstLineText).toMatch(/^\[\d{2}:\d{2}\.\d\]/);

    await toggle.click();
    await expect(drawer).toHaveAttribute("data-open", "false");
    await expect(toggle).toHaveText("▸ Expand");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});

test.describe("eager fast path", () => {
  test("without a cached stamp, the fiddle stays a facade on load", async ({ page }) => {
    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");
    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".cm-editor")).toHaveCount(0);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(-1);
  });

  test("with a cached fiddle-runtime stamp, every fiddle hydrates on load with no click", async ({
    page,
  }) => {
    await primeCachedFiddleFlag(page);
    await page.goto(DEMO_PATH);

    const figures = fiddleFigures(page);
    const count = await figures.count();
    await expect
      .poll(() => fiddleInstanceCount(page), { timeout: 10000 })
      .toBe(count);

    const first = figures.first();
    await expect(first.locator(".cm-editor")).toBeVisible();
    const canvasBox = first.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
    // Eager hydration is itself the play action, same as a returning
    // mc-engine player autoplaying.
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("false");
  });

  test("under prefers-reduced-motion, the eager path still hydrates but doesn't autoplay", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await primeCachedFiddleFlag(page);
    await page.goto(DEMO_PATH);

    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".cm-editor")).toBeVisible();
    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
    await expect.poll(() => canvasBox.getAttribute("data-paused")).toBe("true");
  });

  test("a valid stamp on a page with no fiddles never imports the fiddle chunk", async ({
    page,
  }) => {
    await primeCachedFiddleFlag(page);
    const requestUrls: string[] = [];
    page.on("request", (req) => requestUrls.push(req.url()));

    await page.goto("/");
    await page.waitForLoadState("networkidle");

    await expect(fiddleFigures(page)).toHaveCount(0);
    expect(requestUrls.filter((url) => FIDDLE_CHUNK_PATTERN.test(url))).toEqual([]);
  });

  test("a stale stamp (vendor/editor bump since it was written) is cleared and falls back to the facade", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("fiddle-runtime", "stale-hash:stale-marker");
    });
    await page.goto(DEMO_PATH);
    await page.waitForLoadState("networkidle");

    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".cm-editor")).toHaveCount(0);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(-1);
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("fiddle-runtime")))
      .toBeNull();

    // The facade still works — clicking activates normally, and a real
    // activation re-stamps with the current (valid) value.
    await activateFiddle(figure);
    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();
    const stamp = readFiddleVendorStamp();
    await expect
      .poll(() => page.evaluate(() => window.localStorage.getItem("fiddle-runtime")))
      .toBe(stamp);
  });
});

test.describe("syntax highlighting parity", () => {
  test("a keyword's computed color in the activated editor matches the static rendering", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();

    // The static code-shell rendering colors keywords via Shiki's own theme
    // (theme.ts) — read a real keyword token's computed color before it's
    // replaced, then compare against CodeMirror's HighlightStyle mapping for
    // the exact same token after activation. Both ultimately resolve the
    // same CSS custom property (--red on Mocha), but this pins the real
    // rendered pixel, not the variable name.
    const staticKeywordColor = await figure
      .locator(".code-shell__code .line")
      .locator("span", { hasText: "export" })
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    expect(staticKeywordColor).not.toBe("");

    await activateFiddle(figure);
    await expect(figure.locator(".cm-editor")).toBeVisible();

    // CodeMirror's HighlightStyle.define() mints its own hashed class names
    // (not a "tok-*" convention) — matched by token text, same as the
    // static side above, rather than a guessed class name.
    const activatedKeywordColor = await figure
      .locator(".cm-line span", { hasText: "export" })
      .first()
      .evaluate((el) => getComputedStyle(el).color);

    expect(activatedKeywordColor).toBe(staticKeywordColor);
    // Not the same as plain body text — proof a real token style applied,
    // not just inherited `.cm-content` color (i.e. not zero highlighting).
    const plainTextColor = await figure
      .locator(".cm-content .cm-line")
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    expect(activatedKeywordColor).not.toBe(plainTextColor);
  });
});

test.describe("no visual change on activation", () => {
  test("the frame screenshot before and after activation only differs inside the masked canvas box", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const frame = figure.locator(".fiddle-frame");
    await frame.scrollIntoViewIfNeeded();
    // The canvas box (poster -> live animation) is the one legitimate
    // difference. The controls row's time readout is wall-clock-ish and
    // would otherwise be flaky diff noise unrelated to the frame design.
    // The code pane is masked whole, not just its gutter: the static
    // renderer has no real DOM node for its line numbers (CSS `counter()`
    // on a `::before`, which Playwright can't mask — only real elements),
    // so a gutter-only mask would compare "real glyphs" against "nothing
    // painted there yet" on the pre-activation capture and always mismatch.
    // Masking the whole pane is the smallest region that's selectable
    // (and therefore maskable) in both states.
    const mask = [
      figure.locator(".fiddle-canvas-box"),
      figure.locator(".fiddle-pane-code"),
      figure.locator(".mc-time"),
    ];

    // Same snapshot name both times: the pre-activation call establishes the
    // baseline, the post-activation call is the real gate — a genuine
    // before-vs-after pixel diff via Playwright's own screenshot mechanism,
    // not two independent comparisons against separately-committed images.
    const RELAYOUT_TOLERANCE = 0.01;
    await expect(frame).toHaveScreenshot("fiddle-frame-no-relayout.png", {
      mask,
      maxDiffPixelRatio: RELAYOUT_TOLERANCE,
    });

    await activateFiddle(figure);
    await expect(figure.locator(".cm-editor")).toBeVisible();
    await expect
      .poll(() => figure.locator(".fiddle-canvas-box").getAttribute("data-fiddle-frame"), {
        timeout: 10000,
      })
      .not.toBeNull();

    await expect(frame).toHaveScreenshot("fiddle-frame-no-relayout.png", {
      mask,
      maxDiffPixelRatio: RELAYOUT_TOLERANCE,
    });
  });
});

test.describe("mobile stack", () => {
  test("panes render stacked in preview -> code -> console order", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const animationPane = figure.locator(".fiddle-pane-animation");
    const codePane = figure.locator(".fiddle-pane-code");
    const drawer = figure.locator(".fiddle-drawer");

    const animationBox = await animationPane.boundingBox();
    const codeBox = await codePane.boundingBox();
    const drawerBox = await drawer.boundingBox();
    expect(animationBox).not.toBeNull();
    expect(codeBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();

    expect(animationBox!.y).toBeLessThan(codeBox!.y);
    expect(codeBox!.y).toBeLessThan(drawerBox!.y);
  });

  // Owner finding: stacked, the canvas box's flex height had nothing to
  // borrow from (no stretched code column) and its auto height isn't
  // definite, so the size container's cqh resolved to 0 and the media rect
  // collapsed to 0x0 — nothing rendered. The box now takes its own definite
  // size from the scene ratio at this breakpoint; assert the media rect
  // actually has it.
  test("the canvas media keeps the scene's ratio-derived size instead of collapsing", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto(DEMO_PATH);
    const media = fiddleFigures(page).first().locator(".fiddle-canvas-media");
    const box = await media.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    expect(Math.abs(box!.height - box!.width / (16 / 9))).toBeLessThanOrEqual(2);
  });
});

test.describe("resizable divider", () => {
  test("keyboard nudge changes the pane split, and double-click/Home reset to defaults", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const divider = figure.locator(".fiddle-divider");
    const animationPane = figure.locator(".fiddle-pane-animation");

    await expect(divider).toHaveAttribute("role", "separator");
    await expect(divider).toHaveAttribute("aria-orientation", "vertical");

    const before = await animationPane.boundingBox();
    expect(before).not.toBeNull();

    await divider.focus();
    // ArrowLeft grows the animation pane (the divider sits to its left).
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");

    const nudged = await animationPane.boundingBox();
    expect(nudged).not.toBeNull();
    expect(nudged!.width).toBeGreaterThan(before!.width);

    // Home resets to the ARIA min extreme.
    await page.keyboard.press("Home");
    await expect(divider).toHaveAttribute("aria-valuenow", "180");
    const atMin = await animationPane.boundingBox();
    expect(atMin).not.toBeNull();
    expect(atMin!.width).toBeLessThan(nudged!.width);

    // Double-click resets to the frame's default (unresized) width.
    await divider.dblclick();
    await expect(divider).toHaveAttribute("aria-valuenow", "296");
    const reset = await animationPane.boundingBox();
    expect(reset).not.toBeNull();
    expect(Math.abs(reset!.width - before!.width)).toBeLessThanOrEqual(2);
  });

  test("dragging the divider never activates the fiddle", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const divider = figure.locator(".fiddle-divider");

    await divider.click();
    await divider.dblclick();
    await expect(figure.locator(".cm-editor")).toHaveCount(0);
    await expect.poll(() => fiddleInstanceCount(page)).toBe(-1);
  });

  // Owner finding: at some pane widths the canvas box grew a flickering
  // scrollbar during a drag. Root cause was the harness iframe's own
  // document — its canvas has CSS height:100% but the harness document
  // never gave html/body a definite height, so the percentage fell back to
  // the canvas's intrinsic pixel height (the project resolution) instead of
  // the letterboxed box, overflowing the iframe whenever that box was
  // shorter. Sweeps a few keyboard-nudged split positions and asserts the
  // canvas box/media never become scrollable at any of them.
  test("the canvas box never grows a scrollbar as the split is resized", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);
    const divider = figure.locator(".fiddle-divider");
    const canvasBox = figure.locator(".fiddle-canvas-box");
    const canvasMedia = figure.locator(".fiddle-canvas-media");

    async function assertNoScrollbar(): Promise<void> {
      for (const locator of [canvasBox, canvasMedia]) {
        const overflow = await locator.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
        }));
        expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
        expect(overflow.scrollHeight).toBeLessThanOrEqual(overflow.clientHeight);
      }

      // The original bug lived INSIDE the harness iframe's own document (the
      // canvas fell back to its intrinsic pixel height), which never shows up
      // in the parent boxes' scroll metrics above — and the harness's
      // overflow:hidden would mask the visible scrollbar even if the height
      // fix regressed. Playwright can evaluate inside the opaque-origin
      // frame, so assert the harness document itself doesn't overflow.
      const harnessFrame = await figure
        .locator(".fiddle-canvas-media iframe")
        .elementHandle()
        .then((handle) => handle?.contentFrame());
      expect(harnessFrame).not.toBeNull();
      const inner = await harnessFrame!.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(inner.scrollHeight).toBeLessThanOrEqual(inner.clientHeight);
      expect(inner.scrollWidth).toBeLessThanOrEqual(inner.clientWidth);
    }

    await divider.focus();
    await assertNoScrollbar();
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press("ArrowLeft");
      await assertNoScrollbar();
    }
    await page.keyboard.press("End");
    await assertNoScrollbar();
    await page.keyboard.press("Home");
    await assertNoScrollbar();
    await divider.dblclick();
    await assertNoScrollbar();
  });

  // The preview's ceiling is measured, not a fixed 480px: it is whatever the
  // split's own width leaves once the code column keeps its min-width and
  // the divider keeps its track.
  test("the ceiling is the split's width less the code pane's floor", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const divider = figure.locator(".fiddle-divider");
    const split = figure.locator(".fiddle-split");

    const room = await split.evaluate((el) => {
      const reserve = Number.parseFloat(
        getComputedStyle(el).getPropertyValue("--fiddle-code-min"),
      );
      const track = el.querySelector(".fiddle-divider")!.getBoundingClientRect().width;
      return Math.round(el.clientWidth - reserve - track);
    });
    await expect(divider).toHaveAttribute("aria-valuemax", String(room));

    await divider.focus();
    await page.keyboard.press("End");
    await expect(divider).toHaveAttribute("aria-valuenow", String(room));
    const codePane = (await figure.locator(".fiddle-pane-code").boundingBox())!;
    expect(codePane.width).toBeGreaterThanOrEqual(219);
  });

  test("workspace fullscreen lifts the ceiling past the old fixed 480px maximum", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const divider = figure.locator(".fiddle-divider");
    const animationPane = figure.locator(".fiddle-pane-animation");

    const flowMax = Number(await divider.getAttribute("aria-valuemax"));

    await figure.locator(".fiddle-frame__bar .mc-frame__fullscreen").click();
    await expect(figure.locator(".fiddle-console-divider")).toBeHidden({ timeout: 5000 });
    await expect
      .poll(() => divider.getAttribute("aria-valuemax").then(Number))
      .toBeGreaterThan(flowMax);

    const fullscreenMax = Number(await divider.getAttribute("aria-valuemax"));
    expect(fullscreenMax).toBeGreaterThan(480);

    await divider.focus();
    await page.keyboard.press("End");
    await expect(divider).toHaveAttribute("aria-valuenow", String(fullscreenMax));
    const pane = (await animationPane.boundingBox())!;
    expect(pane.width).toBeGreaterThan(480);
  });
});

test.describe("collapsible panes", () => {
  test("collapsing the code pane widens the animation pane, and restoring it brings both back", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const codeCollapse = figure.locator('.fiddle-collapse[data-collapse-target="code"]');
    const codePane = figure.locator(".fiddle-pane-code");
    const animationPane = figure.locator(".fiddle-pane-animation");

    const before = await animationPane.boundingBox();
    expect(before).not.toBeNull();

    // The chip is a visibility toggle: pressed means the pane is on screen.
    await expect(codeCollapse).toHaveAttribute("aria-pressed", "true");
    await expect(
      figure.locator('.fiddle-collapse[data-collapse-target="animation"]'),
    ).toHaveAttribute("aria-pressed", "true");

    await codeCollapse.click();
    await expect(codeCollapse).toHaveAttribute("aria-pressed", "false");
    await expect(codePane).toBeHidden();
    const collapsed = await animationPane.boundingBox();
    expect(collapsed).not.toBeNull();
    expect(collapsed!.width).toBeGreaterThan(before!.width);

    await codeCollapse.click();
    await expect(codeCollapse).toHaveAttribute("aria-pressed", "true");
    await expect(codePane).toBeVisible();
  });

  test("collapsing the code pane keeps the preview a real, ratio-correct box", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);
    await expect(figure.locator("iframe")).toBeVisible();

    const box = figure.locator(".fiddle-canvas-box");
    const media = figure.locator(".fiddle-canvas-media");
    const before = (await box.boundingBox())!;

    await figure.locator('.fiddle-collapse[data-collapse-target="code"]').click();
    await expect(figure.locator(".fiddle-pane-code")).toBeHidden();

    // The animation box must not borrow its height from the (now hidden)
    // code column — that would leave it at its min-height floor and
    // resolve the media rect's cqh-based sizing to 0px.
    const after = (await box.boundingBox())!;
    expect(after.height).toBeGreaterThan(before.height * 0.5);
    expect(after.height).toBeGreaterThan(100);
    expect(after.width / after.height).toBeCloseTo(16 / 9, 1);

    const mediaBox = (await media.boundingBox())!;
    expect(mediaBox.width).toBeGreaterThan(0);
    expect(mediaBox.height).toBeGreaterThan(0);
    await expect(figure.locator("iframe")).toBeVisible();
  });

  test("editor state survives a collapse/restore cycle", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);

    const content = figure.locator(".cm-content");
    await content.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\n// survives-collapse-marker");
    await expect(content).toContainText("survives-collapse-marker");

    const animationCollapse = figure.locator(
      '.fiddle-collapse[data-collapse-target="animation"]',
    );
    await animationCollapse.click();
    await expect(figure.locator(".fiddle-pane-animation")).toBeHidden();
    // The iframe stays mounted (hidden, not torn down) — no reload.
    await expect(figure.locator("iframe")).toHaveCount(1);

    await animationCollapse.click();
    await expect(figure.locator(".fiddle-pane-animation")).toBeVisible();
    await expect(content).toContainText("survives-collapse-marker");
  });
});

test.describe("fiddle fullscreen", () => {
  // Same DOM-state technique as player-frame.spec.ts's fullscreen chip
  // test — fullscreen itself is flaky/unsupported under headless Chromium,
  // so assert the state BaseLayout's fullscreenchange listener drives
  // rather than document.fullscreenElement directly.
  test("the workspace chip fullscreens the whole frame and reflects the state on the button", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const chip = figure.locator(".fiddle-frame__bar .mc-frame__fullscreen");
    await expect(chip).toHaveAttribute("aria-pressed", "false");

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 5000 });
    await expect(chip).toHaveText("Exit fullscreen");
    // Fullscreen keeps both panes — collapsing one is the reader's own call.
    await expect(figure.locator(".fiddle-split")).toHaveAttribute("data-collapsed", "none");

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await expect(chip).toHaveText("Fullscreen");
  });

  test("the preview pane carries no fullscreen affordance of its own", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".fiddle-pane-animation .mc-frame__fullscreen")).toHaveCount(0);
    await expect(figure.locator(".fiddle-pane-animation__header")).toHaveCount(0);
    // One chip for the whole frame, in the header bar.
    await expect(figure.locator(".mc-frame__fullscreen")).toHaveCount(1);
  });

  test("a pane collapsed during fullscreen is put back on exit", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const chip = figure.locator(".fiddle-frame__bar .mc-frame__fullscreen");
    const split = figure.locator(".fiddle-split");
    const codeCollapse = figure.locator('.fiddle-collapse[data-collapse-target="code"]');

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 5000 });
    await codeCollapse.click();
    await expect(split).toHaveAttribute("data-collapsed", "code");
    await expect(codeCollapse).toHaveAttribute("aria-pressed", "false");

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });
    await expect(split).toHaveAttribute("data-collapsed", "none");
    await expect(codeCollapse).toHaveAttribute("aria-pressed", "true");
  });

  test("exiting with Esc restores the flow layout exactly — split, console height, console state", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const splitter = figure.locator(".fiddle-divider");
    const consoleDivider = figure.locator(".fiddle-console-divider");
    const drawer = figure.locator(".fiddle-drawer");
    const animationPane = figure.locator(".fiddle-pane-animation");

    // Give the flow layout a non-default state to return to.
    await splitter.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    const splitBefore = await splitter.getAttribute("aria-valuenow");
    const paneBefore = (await animationPane.boundingBox())!;
    expect(splitBefore).not.toBe("296");

    await figure.locator(".fiddle-frame__bar .mc-frame__fullscreen").click();
    await expect(consoleDivider).toBeHidden({ timeout: 5000 });

    // Churn every piece of state the modes can touch.
    await drawer.locator(".fiddle-drawer__toggle").click();
    await expect(drawer).toHaveAttribute("data-open", "true");
    await expect(consoleDivider).toBeVisible();
    await consoleDivider.focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await splitter.focus();
    await page.keyboard.press("End");
    await expect(splitter).toHaveAttribute(
      "aria-valuenow",
      (await splitter.getAttribute("aria-valuemax"))!,
    );

    // Exit the way Esc does, not via the chip: the restore hangs off
    // fullscreenchange, so every exit route must land in the same place.
    // Headless Chromium routes Esc through browser UI rather than the
    // fullscreen controller, so drive the same event Esc raises.
    await page.evaluate(() => document.exitFullscreen());
    await expect(splitter).toHaveAttribute("aria-valuenow", splitBefore!, { timeout: 5000 });
    await expect(consoleDivider).toHaveAttribute("aria-valuenow", "180");
    await expect(drawer).toHaveAttribute("data-open", "false");
    await expect(figure.locator(".fiddle-split")).toHaveAttribute("data-collapsed", "none");
    const paneAfter = (await animationPane.boundingBox())!;
    expect(Math.abs(paneAfter.width - paneBefore.width)).toBeLessThanOrEqual(2);
  });

  test("the editor survives fullscreen — text intact and still one undo away", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);
    const content = figure.locator(".cm-content");
    await expect(content).toBeVisible();

    await content.click();
    await page.keyboard.press("End");
    await page.keyboard.type("\n// survives-fullscreen-marker");
    await expect(content).toContainText("survives-fullscreen-marker");

    const chip = figure.locator(".fiddle-frame__bar .mc-frame__fullscreen");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true", { timeout: 5000 });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false", { timeout: 5000 });

    await expect(content).toContainText("survives-fullscreen-marker");
    // A remounted CodeMirror would arrive with an empty history, so the
    // single undo proves the instance is the same one that took the typing.
    await content.click();
    await page.keyboard.press("Control+z");
    await expect(content).not.toContainText("survives-fullscreen-marker");
  });

  test("the harness iframe survives fullscreen and collapse — same element, never reloaded, still rendering", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await activateFiddle(figure);
    const canvasBox = figure.locator(".fiddle-canvas-box");
    await expect
      .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
      .not.toBeNull();

    // The frame counter is the scene's playhead and rewinds every loop, so
    // it proves liveness, not continuity. Continuity is the iframe element
    // staying the same node with no further load event: a reparent that
    // reloaded the harness would fire one and restart the scene cold.
    await figure.evaluate((f) => {
      const iframe = f.querySelector("iframe")!;
      const w = window as unknown as { __probe: { iframe: Element; loads: number } };
      w.__probe = { iframe, loads: 0 };
      iframe.addEventListener("load", () => (w.__probe.loads += 1));
    });

    // The preview-alone route is now a code-pane collapse, so both routes
    // that reflow the pane get the same continuity check.
    const roundTrips = [
      figure.locator(".fiddle-frame__bar .mc-frame__fullscreen"),
      figure.locator('.fiddle-collapse[data-collapse-target="code"]'),
    ];
    for (const control of roundTrips) {
      const pressed = await control.getAttribute("aria-pressed");
      await control.click();
      await expect(control).not.toHaveAttribute("aria-pressed", pressed!, { timeout: 5000 });
      await control.click();
      await expect(control).toHaveAttribute("aria-pressed", pressed!, { timeout: 5000 });

      const state = await figure.evaluate((f) => {
        const w = window as unknown as { __probe: { iframe: Element; loads: number } };
        return {
          same: f.querySelector("iframe") === w.__probe.iframe,
          loads: w.__probe.loads,
          count: f.querySelectorAll("iframe").length,
        };
      });
      expect(state).toEqual({ same: true, loads: 0, count: 1 });

      const mark = await canvasBox.getAttribute("data-fiddle-frame");
      await expect
        .poll(() => canvasBox.getAttribute("data-fiddle-frame"), { timeout: 10000 })
        .not.toBe(mark);
    }
  });

  test("fullscreen on a cold fiddle activates it, and leaves untouched fiddles silent", async ({
    page,
  }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    await expect(figure.locator(".cm-editor")).toHaveCount(0);
    expect(await fiddleInstanceCount(page)).toBe(-1);

    // Asking for fullscreen is intent to use the fiddle.
    await figure.locator(".fiddle-frame__bar .mc-frame__fullscreen").click();
    await expect(figure.locator(".cm-editor")).toBeVisible({ timeout: 15000 });
    await expect
      .poll(() => figure.locator(".fiddle-canvas-box").getAttribute("data-fiddle-frame"), {
        timeout: 15000,
      })
      .not.toBeNull();

    // The facade contract holds for every fiddle nobody touched.
    expect(await fiddleInstanceCount(page)).toBe(1);
    await expect(fiddleFigures(page).nth(1).locator(".cm-editor")).toHaveCount(0);
  });

  test.describe("reduced motion", () => {
    test.use({ contextOptions: { reducedMotion: "reduce" } });

    test("nothing animates into or out of fullscreen", async ({ page }) => {
      await page.goto(DEMO_PATH);
      const figure = fiddleFigures(page).first();
      const drawer = figure.locator(".fiddle-drawer");
      await drawer.locator(".fiddle-drawer__toggle").click();
      await figure.locator(".fiddle-frame__bar .mc-frame__fullscreen").click();
      const consoleDivider = figure.locator(".fiddle-console-divider");
      await expect(consoleDivider).toBeVisible({ timeout: 5000 });

      for (const locator of [
        figure.locator(".fiddle-frame"),
        figure.locator(".fiddle-split"),
        figure.locator(".fiddle-drawer__wrap"),
        figure.locator(".fiddle-drawer__body"),
        consoleDivider,
        figure.locator(".fiddle-divider"),
      ]) {
        const motion = await locator.evaluate((el) => {
          const s = getComputedStyle(el);
          const after = getComputedStyle(el, "::after");
          return [s.transitionDuration, s.animationDuration, after.transitionDuration];
        });
        for (const duration of motion) {
          expect(duration.split(",").every((d) => parseFloat(d) === 0)).toBe(true);
        }
      }
    });
  });

  test("the console divider only resizes the console in workspace fullscreen", async ({ page }) => {
    await page.goto(DEMO_PATH);
    const figure = fiddleFigures(page).first();
    const drawer = figure.locator(".fiddle-drawer");
    const divider = figure.locator(".fiddle-console-divider");
    const body = figure.locator(".fiddle-drawer__body");

    await expect(divider).toHaveAttribute("role", "separator");
    await expect(divider).toHaveAttribute("aria-orientation", "horizontal");
    // The flow layout's console is a fixed strip — nothing to trade against.
    await drawer.locator(".fiddle-drawer__toggle").click();
    await expect(drawer).toHaveAttribute("data-open", "true");
    await expect(divider).toBeHidden();

    await figure.locator(".fiddle-frame__bar .mc-frame__fullscreen").click();
    await expect(divider).toBeVisible({ timeout: 5000 });

    const before = await body.boundingBox();
    expect(before).not.toBeNull();
    await divider.focus();
    // ArrowUp grows the console (the divider sits above it).
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    const grown = await body.boundingBox();
    expect(grown).not.toBeNull();
    expect(grown!.height).toBeGreaterThan(before!.height);

    await page.keyboard.press("Home");
    await expect(divider).toHaveAttribute("aria-valuenow", "80");
    await divider.dblclick();
    await expect(divider).toHaveAttribute("aria-valuenow", "180");
  });
});
