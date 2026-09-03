// Runs under plain Node, not Bun: Playwright's `--remote-debugging-pipe`
// transport to Chromium never completes its handshake under this Bun runtime,
// so render-diagrams.ts shells out here for the one step that needs a browser.
// One browser serves the whole batch — mermaid's init dominates a single render.
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "fs";

const [, , jobsPath, outputPath] = process.argv;
const { mermaidBundle, fontCss, config, jobs } = JSON.parse(readFileSync(jobsPath, "utf8"));

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>${fontCss}
body{margin:0;font-family:'Ellograph CF',monospace}</style></head><body></body></html>`;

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

const results = [];
const failures = [];

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      console.error("[diagram-worker] browser console error:", msg.text());
    }
  });
  await page.setContent(PAGE, { waitUntil: "load" });
  await page.addScriptTag({ content: readFileSync(mermaidBundle, "utf8") });

  await page.evaluate(async (config) => {
    const namespace = globalThis.__esbuild_esm_mermaid_nm?.mermaid;
    const mermaid = namespace?.default ?? namespace;
    if (!mermaid || typeof mermaid.render !== "function") {
      throw new Error("mermaid bundle did not expose a render()");
    }
    window.__mermaid = mermaid;
    // Metrics must be measured with the real face, not the fallback it would
    // swap in mid-layout.
    await document.fonts.load("400 16px 'Ellograph CF'");
    await document.fonts.ready;
    mermaid.initialize(config);
  }, config);

  for (const job of jobs) {
    try {
      const svg = await page.evaluate(
        async ([id, source]) => (await window.__mermaid.render(id, source)).svg,
        [job.renderId, job.source],
      );
      results.push({ hash: job.hash, svg });
    } catch (error) {
      failures.push({ hash: job.hash, message: String(error?.message ?? error) });
    }
  }
} finally {
  await browser.close();
}

writeFileSync(outputPath, JSON.stringify({ results, failures }));
