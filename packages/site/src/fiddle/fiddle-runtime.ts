import { createFiddleHost } from "@henrichsen.dev/fiddle/host";
import type { FiddleHost } from "@henrichsen.dev/fiddle/host";
import { createFiddleEditor } from "@henrichsen.dev/fiddle/editor";
import type { FiddleEditor } from "@henrichsen.dev/fiddle/editor";
import { createFiddleSplitter } from "@henrichsen.dev/fiddle/splitter";
import type { FiddleSplitter } from "@henrichsen.dev/fiddle/splitter";
import type { FiddleVendorManifest } from "@henrichsen.dev/fiddle/manifest";

// Capped so a runaway console.log loop in edited scene code can't grow the
// strip (and its DOM) without bound.
const MAX_CONSOLE_LINES = 200;

interface FiddleInstance {
  container: HTMLElement;
  host: FiddleHost;
  editor: FiddleEditor;
  splitter: FiddleSplitter;
}

const instances: FiddleInstance[] = [];
let setupDone = false;

// Bumped every dispose (a view-transition swap, primarily). activateFiddle
// captures this at entry and rechecks it after each await: a swap mid-flight
// means disposeAll already ran (and saw nothing, since this instance hadn't
// registered yet) against a container about to be detached, so the awaited
// work must not proceed to build a worker/iframe/editor nobody will ever
// dispose.
let swapEpoch = 0;

function ensureSetup(): void {
  if (setupDone) return;
  setupDone = true;
  document.addEventListener("astro:before-swap", disposeAll);
  // The array reference is stable for the module's lifetime (mutated via
  // push/length reset, never reassigned), so exposing it once here keeps it
  // live. Unlike runtime.ts's window.__mcInstances (a DEV-only debugging
  // aid), this is unconditional: the e2e teardown test needs to observe
  // "disposeAll actually ran" inside the production build the suite exercises
  // (astro build + preview), where import.meta.env.DEV is always false.
  (window as unknown as { __fiddleInstances?: FiddleInstance[] }).__fiddleInstances =
    instances;
}

function disposeAll(): void {
  swapEpoch += 1;
  for (const instance of instances) {
    instance.host.dispose();
    instance.editor.destroy();
    instance.splitter.destroy();
    delete instance.container.dataset.fiddleInitialized;
  }
  instances.length = 0;
}

// Fetched fresh on every activation rather than imported build-time: the
// manifest's hash (and vendor URLs) only ever matches what's actually
// deployed under public/fiddle/ when it's read live, so dev/build hash
// drift can't strand an activation against a stale import-time snapshot.
async function fetchManifest(): Promise<FiddleVendorManifest | null> {
  try {
    const response = await fetch("/fiddle/manifest.json", { cache: "no-store" });
    if (!response.ok) return null;
    return (await response.json()) as FiddleVendorManifest;
  } catch {
    return null;
  }
}

function appendConsoleLine(strip: HTMLElement, kind: string, text: string): void {
  const line = document.createElement("div");
  line.className = `fiddle-console__line fiddle-console__line--${kind}`;
  line.textContent = text;
  strip.appendChild(line);
  while (strip.children.length > MAX_CONSOLE_LINES) {
    strip.firstElementChild?.remove();
  }
  strip.scrollTop = strip.scrollHeight;
}

// Builds the split editor/animation layout detached from the document, and
// only swaps it in for `.fiddle-static` once every piece (host, editor,
// splitter) has constructed without throwing — a partial failure must never
// leave the static fallback half-destroyed. Returns false on any failure,
// so BaseLayout's activator can let the reader retry.
export async function activateFiddle(container: HTMLElement): Promise<boolean> {
  ensureSetup();
  if (container.dataset.fiddleInitialized) return false;

  const hash = container.dataset.sceneHash;
  if (!hash) return false;

  const epoch = swapEpoch;
  const stillLive = (): boolean => epoch === swapEpoch && container.isConnected;

  const manifest = await fetchManifest();
  if (!stillLive()) return false;
  if (!manifest) {
    console.error("[fiddle] Failed to load /fiddle/manifest.json; activation aborted.");
    return false;
  }

  const { getFiddleSource } = await import("virtual:motion-canvas-registry");
  if (!stillLive()) return false;

  const source = await getFiddleSource(hash);
  if (!stillLive()) return false;
  if (source === null) {
    console.error("[fiddle] No source registered for scene", hash);
    return false;
  }

  // Nothing below this point awaits anything until the transaction commits
  // (the DOM swap + host.setSource()), so no further epoch checks are
  // needed: everything built here either lands in `instances` or, on
  // failure, gets disposed before this function returns.
  const staticView = container.querySelector<HTMLElement>(".fiddle-static");
  if (!staticView) return false;
  const insertionPoint = staticView.nextSibling;
  const originalPoster = staticView.querySelector<HTMLImageElement>(".fiddle-poster");
  const poster = originalPoster
    ? (originalPoster.cloneNode(true) as HTMLImageElement)
    : null;

  const split = document.createElement("div");
  split.className = "fiddle-split";

  const codePane = document.createElement("div");
  codePane.className = "fiddle-pane fiddle-pane-code";

  const divider = document.createElement("div");
  divider.className = "fiddle-divider";

  const animationPane = document.createElement("div");
  animationPane.className = "fiddle-pane fiddle-pane-animation";

  const animationSurface = document.createElement("div");
  animationSurface.className = "fiddle-animation-surface";
  animationSurface.tabIndex = 0;
  animationSurface.setAttribute("role", "button");
  animationSurface.setAttribute("aria-label", "Play or pause");
  animationPane.appendChild(animationSurface);

  if (poster) {
    poster.classList.add("fiddle-poster-overlay");
    animationSurface.appendChild(poster);
  }

  split.append(codePane, divider, animationPane);

  const consoleStrip = document.createElement("div");
  consoleStrip.className = "fiddle-console";
  consoleStrip.setAttribute("role", "log");

  let revealed = false;
  const revealAnimation = (): void => {
    if (revealed) return;
    revealed = true;
    poster?.remove();
  };

  let host: FiddleHost | undefined;
  let editor: FiddleEditor | undefined;
  let splitter: FiddleSplitter | undefined;

  try {
    let autoPlayed = false;
    host = createFiddleHost({
      container: animationSurface,
      manifest,
      onDiagnostics: (diagnostics) => {
        editor?.setDiagnostics(diagnostics);
        for (const diagnostic of diagnostics) {
          appendConsoleLine(consoleStrip, diagnostic.severity, diagnostic.message);
        }
      },
      // The frame count is also the harness's-alive signal e2e reads: it's
      // a real effect of the running scene rather than an internal the
      // tests would otherwise have to reach through host/harness internals
      // for.
      onFrame: (frame) => {
        revealAnimation();
        animationSurface.dataset.fiddleFrame = String(frame);
      },
      onError: (kind, message) =>
        appendConsoleLine(consoleStrip, "error", `[${kind}] ${message}`),
      onConsole: (level, args) => appendConsoleLine(consoleStrip, level, args.join(" ")),
      onState: (paused) => {
        animationSurface.dataset.paused = String(paused);
        // Activation is itself the play action (matches the click-to-play
        // facades elsewhere in the site): the first state report is proof
        // the scene just mounted, so it starts running without a second
        // click.
        if (!autoPlayed) {
          autoPlayed = true;
          host?.play();
        }
      },
    });

    editor = createFiddleEditor({
      parent: codePane,
      doc: source,
      onChange: (doc) => host?.setSource(doc),
    });

    splitter = createFiddleSplitter({ container: split, divider });
  } catch (error) {
    console.error("[fiddle] Failed to construct the editor:", error);
    host?.dispose();
    editor?.destroy();
    splitter?.destroy();
    return false;
  }

  if (!host || !editor || !splitter) return false;

  animationSurface.addEventListener("click", () => {
    if (animationSurface.dataset.paused === "false") {
      host.pause();
    } else {
      host.play();
    }
  });

  // Commit: insert at the static view's own position (keeping a trailing
  // figcaption below the frame, not stranded above it once the static view
  // is gone), then remove the static view.
  container.insertBefore(split, insertionPoint);
  container.insertBefore(consoleStrip, insertionPoint);
  staticView.remove();

  host.setSource(source);

  instances.push({ container, host, editor, splitter });
  container.dataset.fiddleInitialized = "true";
  return true;
}
