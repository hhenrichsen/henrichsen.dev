// Runs under plain Node, not Bun: Playwright's `--remote-debugging-pipe`
// transport to Chromium hangs indefinitely under Bun's process spawning on
// Windows (verified — the browser process launches, but the CDP handshake
// over the piped fds never completes). Node's child_process does not have
// this problem, so render-posters.ts shells out to this worker for the one
// step that actually needs a browser.
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "fs";

const [, , bundlePath, outputPath, specJson, widthArg, heightArg, fpsArg] = process.argv;

const spec = JSON.parse(specJson);
const width = Number(widthArg);
const height = Number(heightArg);
const fps = Number(fpsArg);
const bundle = readFileSync(bundlePath, "utf8");

let browser;
try {
  browser = await chromium.launch();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/Executable doesn't exist/.test(message)) {
    console.error("MISSING_CHROMIUM: Run `bunx playwright install chromium`.");
    process.exit(2);
  }
  throw error;
}

try {
  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      console.error("[poster-worker] browser console error:", msg.text());
    }
  });
  await page.setContent("<!doctype html><html><head></head><body></body></html>", {
    waitUntil: "load",
  });
  await page.addScriptTag({ content: bundle });
  await page.waitForFunction(() => typeof window.__renderPoster === "function");

  const result = await page.evaluate(
    ([spec, width, height, fps]) => window.__renderPoster(spec, width, height, fps),
    [spec, width, height, fps],
  );

  const base64 = result.dataUrl.replace(/^data:image\/png;base64,/, "");
  writeFileSync(outputPath, Buffer.from(base64, "base64"));
  writeFileSync(
    `${outputPath}.meta.json`,
    JSON.stringify({
      durationFrames: result.durationFrames,
      fps: result.fps,
      slides: result.slides,
    }),
  );
} finally {
  await browser.close();
}
