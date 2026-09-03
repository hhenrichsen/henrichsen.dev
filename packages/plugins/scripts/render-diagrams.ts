import { spawnSync } from "child_process";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { dirname, join, relative, resolve } from "path";
import { fileURLToPath } from "url";
import { scanContent } from "../src/diagrams/scanner";
import { contentRoots } from "../src/content-scan";
import { processDiagramSvg, withHotClass, MERMAID_CONFIG, DIAGRAM_FONT_STACK } from "../src/diagrams/theme";
import { DIAGRAM_MANIFEST_VERSION } from "../src/diagrams/block";
import type { DiagramManifestEntry } from "../src/diagrams/block";
import { writeBuildManifest, resolveManifestWrite } from "../src/manifest-file";
import { DIAGRAM_STORE_SUBPATH } from "../src/remark-mermaid";

const require = createRequire(import.meta.url);

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGINS_ROOT = resolve(SCRIPT_DIR, "..");
const REPO_ROOT = resolve(PLUGINS_ROOT, "../..");
const THEME_PATH = join(PLUGINS_ROOT, "src/diagrams/theme.ts");
const WORKER_PATH = join(SCRIPT_DIR, "diagram-worker.mjs");
const WORKER_TIMEOUT_MS = 180_000;

// Faces the diagram's mono labels are measured with. Embedded as data URIs so
// the render page needs no file:// origin and no network.
const FONT_FACES = [
  { file: "EllographCF-Regular.woff2", weight: 400 },
  { file: "EllographCF-DemiBold.woff2", weight: 600 },
];

function resolveSiteRoot(): string {
  const root = process.argv[2] || process.env.MC_SITE_ROOT;
  if (!root) {
    console.error(
      "[render-diagrams] No site root provided. Pass it as the first argument or set " +
        "MC_SITE_ROOT (e.g. `bun scripts/render-diagrams.ts packages/site`).",
    );
    process.exit(1);
  }
  return resolve(root);
}

function mermaidVersion(): string {
  const pkg = JSON.parse(
    readFileSync(require.resolve("mermaid/package.json"), "utf8"),
  ) as { version: string };
  return pkg.version;
}

function mermaidBundlePath(): string {
  return join(dirname(require.resolve("mermaid/package.json")), "dist/mermaid.min.js");
}

function fontPath(file: string): string {
  return join(REPO_ROOT, "fonts/woff", file);
}

function fontCss(): string {
  return FONT_FACES.map(({ file, weight }) => {
    const data = readFileSync(fontPath(file)).toString("base64");
    return (
      `@font-face{font-family:'Ellograph CF';font-weight:${weight};font-style:normal;` +
      `font-display:block;src:url(data:font/woff2;base64,${data}) format('woff2')}`
    );
  }).join("");
}

function hashFile(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Everything that can change a rendered path without changing fence source:
// the sentinel palette and mermaid config, the post-processing, worker and
// driver code, the measured font stack, the font bytes text is measured with,
// and the exact resolved mermaid version.
export function rendererFingerprintInputs(): Record<string, unknown> {
  return {
    config: MERMAID_CONFIG,
    font: DIAGRAM_FONT_STACK,
    themeHash: hashFile(THEME_PATH),
    workerHash: hashFile(WORKER_PATH),
    driverHash: hashFile(fileURLToPath(import.meta.url)),
    fontHashes: FONT_FACES.map(({ file }) => hashFile(fontPath(file))),
    mermaid: mermaidVersion(),
    playwright: (
      JSON.parse(readFileSync(require.resolve("playwright/package.json"), "utf8")) as {
        version: string;
      }
    ).version,
  };
}

function computeRendererFingerprint(): string {
  return createHash("sha256")
    .update(JSON.stringify(rendererFingerprintInputs()))
    .digest("hex")
    .slice(0, 16);
}

interface Job {
  hash: string;
  renderId: string;
  source: string;
}

interface WorkerResult {
  results: Array<{ hash: string; svg: string }>;
  failures: Array<{ hash: string; message: string }>;
}

class MissingChromiumError extends Error {}

function renderBatch(jobs: Job[]): WorkerResult {
  const tmpId = `mc-diagrams-${process.pid}-${Date.now()}`;
  const jobsPath = join(tmpdir(), `${tmpId}.jobs.json`);
  const outputPath = join(tmpdir(), `${tmpId}.out.json`);
  writeFileSync(
    jobsPath,
    JSON.stringify({
      mermaidBundle: mermaidBundlePath(),
      fontCss: fontCss(),
      config: MERMAID_CONFIG,
      jobs,
    }),
  );

  try {
    const result = spawnSync("node", [WORKER_PATH, jobsPath, outputPath], {
      encoding: "utf8",
      timeout: WORKER_TIMEOUT_MS,
      killSignal: "SIGKILL",
    });

    if (result.error) {
      const code = (result.error as NodeJS.ErrnoException).code;
      if (code === "ETIMEDOUT") {
        throw new Error(`diagram worker timed out after ${WORKER_TIMEOUT_MS}ms`);
      }
      throw result.error;
    }
    if (result.signal) {
      throw new Error(
        `diagram worker was killed by signal ${result.signal} ` +
          `(likely a timeout after ${WORKER_TIMEOUT_MS}ms)`,
      );
    }
    if (result.status === 2 || /MISSING_CHROMIUM/.test(result.stderr ?? "")) {
      throw new MissingChromiumError(
        "Playwright Chromium is not installed. Run `bunx playwright install chromium`.",
      );
    }
    if (result.status !== 0) {
      throw new Error(
        (result.stderr || result.stdout || `diagram worker exited with code ${result.status}`).trim(),
      );
    }

    return JSON.parse(readFileSync(outputPath, "utf8")) as WorkerResult;
  } finally {
    rmSync(jobsPath, { force: true });
    rmSync(outputPath, { force: true });
  }
}

// The store is committed, so stale artifacts must not accumulate: keep only
// the manifest and the files it references. Runs only after a fully
// successful render pass.
function pruneStore(storeDir: string, entries: Record<string, DiagramManifestEntry>): void {
  const referenced = new Set<string>(["manifest.json", ...Object.values(entries).map((e) => e.src)]);
  for (const name of readdirSync(storeDir)) {
    if (!referenced.has(name)) {
      rmSync(join(storeDir, name));
      console.log(`[render-diagrams] Pruned stale ${name}`);
    }
  }
}

async function main(): Promise<void> {
  const siteRoot = resolveSiteRoot();
  const scanRoots = contentRoots(siteRoot);
  const storeDir = resolve(siteRoot, DIAGRAM_STORE_SUBPATH);
  const manifestPath = join(storeDir, "manifest.json");

  const fingerprint = computeRendererFingerprint();
  const diagrams = await scanContent(scanRoots);
  console.log(`[render-diagrams] Found ${diagrams.length} mermaid diagram(s).`);

  mkdirSync(storeDir, { recursive: true });

  const entries: Record<string, DiagramManifestEntry> = {};
  const failures: Array<{ hash: string; sourceFile: string; message: string }> = [];
  const pending: Array<{ job: Job; fileName: string; sourceFile: string }> = [];
  let cached = 0;

  for (const { block, sourceFile } of diagrams) {
    const fileName = `${block.hash}-${fingerprint}.svg`;
    entries[block.hash] = { src: fileName };
    if (existsSync(join(storeDir, fileName))) {
      cached++;
      continue;
    }
    pending.push({
      job: { hash: block.hash, renderId: `dia-${block.hash}`, source: withHotClass(block.source) },
      fileName,
      sourceFile: relative(siteRoot, sourceFile),
    });
  }

  if (pending.length > 0) {
    try {
      const { results, failures: renderFailures } = renderBatch(pending.map((p) => p.job));
      const byHash = new Map(pending.map((p) => [p.job.hash, p]));

      for (const failure of renderFailures) {
        const source = byHash.get(failure.hash)?.sourceFile ?? "unknown";
        failures.push({ hash: failure.hash, sourceFile: source, message: failure.message });
        console.error(
          `[render-diagrams] Failed to render ${failure.hash} (${source}): ${failure.message}`,
        );
      }

      for (const { hash, svg } of results) {
        const target = byHash.get(hash);
        if (!target) continue;
        try {
          writeFileSync(join(storeDir, target.fileName), processDiagramSvg(svg));
          console.log(`[render-diagrams] Rendered ${target.fileName} (${target.sourceFile})`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          failures.push({ hash, sourceFile: target.sourceFile, message });
          console.error(`[render-diagrams] Failed to theme ${hash} (${target.sourceFile}): ${message}`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[render-diagrams] ${message}`);
      for (const { job, sourceFile } of pending) {
        failures.push({ hash: job.hash, sourceFile, message });
      }
    }
  }

  const outcome = resolveManifestWrite(entries, failures.length);
  if (outcome) {
    writeBuildManifest(manifestPath, DIAGRAM_MANIFEST_VERSION, outcome);
    pruneStore(storeDir, outcome);
    console.log(
      `[render-diagrams] Done: ${pending.length - failures.length} rendered, ${cached} cached.`,
    );
    return;
  }

  console.error(
    `[render-diagrams] ${failures.length} diagram(s) failed — leaving the existing manifest ` +
      `untouched:\n` +
      failures.map((f) => `  - ${f.hash} (${f.sourceFile}): ${f.message}`).join("\n"),
  );
  process.exitCode = 1;
}

const invokedDirectly =
  !!process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().catch((error) => {
    console.error("[render-diagrams] Unhandled error:", error);
    process.exitCode = 1;
  });
}
