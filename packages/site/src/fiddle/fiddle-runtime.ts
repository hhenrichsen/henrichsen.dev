import { createFiddleHost } from "@henrichsen.dev/fiddle/host";
import type { FiddleHost } from "@henrichsen.dev/fiddle/host";
import { createFiddleEditor } from "@henrichsen.dev/fiddle/editor";
import type { FiddleEditor } from "@henrichsen.dev/fiddle/editor";
import { createFiddleSplitter } from "@henrichsen.dev/fiddle/splitter";
import type { FiddleSplitter } from "@henrichsen.dev/fiddle/splitter";
import type { FiddleVendorManifest } from "@henrichsen.dev/fiddle/manifest";
// Side-effect import registers <mc-player-controls>; harmless if the page's
// motion-canvas runtime chunk already did it (customElements.define runs
// once per tag per window, and both chunks resolve to the same module).
import "../motion-canvas/player-controls";
import type { McPlayerControls } from "../motion-canvas/player-controls";

// The harness (packages/fiddle/src/harness.ts) always constructs its Player
// at a fixed 30fps.
const HARNESS_FPS = 30;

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
  // live. BaseLayout's always-loaded copy handler reads it too (to copy the
  // live editor's source without statically importing this chunk); unlike
  // runtime.ts's window.__mcInstances (a DEV-only debugging aid), this is
  // unconditional in both roles.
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

// Activation never rebuilds the frame remark-motion-canvas already emitted
// (header, split body, divider, console footer) — it swaps pane *contents*
// in place: the code pane's static code-shell rendering for a live
// CodeMirror instance, and the animation pane's poster for a running
// harness iframe, both inside the same boxes. The editor is built into a
// detached scratch element and only moved into the code pane once every
// piece (host, editor, splitter) has constructed without throwing, so a
// partial failure can't leave the pane half code-shell, half editor. The
// host's iframe is the one exception: it mounts straight into the
// already-live `.fiddle-canvas-box` (that box can't be detached without
// pulling the activation button and poster out of the page), so a later
// failure's cleanup relies on `host.dispose()` to remove it again rather
// than an insert that never happened.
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

  const codePane = container.querySelector<HTMLElement>(".fiddle-pane-code");
  const canvasBox = container.querySelector<HTMLElement>(".fiddle-canvas-box");
  const animationPane = container.querySelector<HTMLElement>(".fiddle-pane-animation");
  const consoleStrip = container.querySelector<HTMLElement>(".fiddle-console");
  const splitBody = container.querySelector<HTMLElement>(".fiddle-split");
  const divider = container.querySelector<HTMLElement>(".fiddle-divider");
  const runButton = container.querySelector<HTMLButtonElement>(".fiddle-run");
  const resetButton = container.querySelector<HTMLButtonElement>(".fiddle-reset");
  if (
    !codePane ||
    !canvasBox ||
    !animationPane ||
    !consoleStrip ||
    !splitBody ||
    !divider ||
    !runButton ||
    !resetButton
  ) {
    return false;
  }

  const staticCode = codePane.querySelector<HTMLElement>(".code-shell");
  const poster = canvasBox.querySelector<HTMLImageElement>(".fiddle-poster");
  const staticControls = animationPane.querySelector<HTMLElement>(".mc-controls[data-mc-static]");

  let revealed = false;
  const revealAnimation = (): void => {
    if (revealed) return;
    revealed = true;
    poster?.remove();
  };

  const editorMount = document.createElement("div");
  editorMount.className = "fiddle-editor-host";
  const controls = document.createElement("mc-player-controls") as McPlayerControls;

  let host: FiddleHost | undefined;
  let editor: FiddleEditor | undefined;
  let splitter: FiddleSplitter | undefined;

  try {
    let autoPlayed = false;
    host = createFiddleHost({
      container: canvasBox,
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
        canvasBox.dataset.fiddleFrame = String(frame);
        controls.setFrame(frame);
      },
      onDuration: (duration) => controls.setDuration(duration),
      onError: (kind, message) =>
        appendConsoleLine(consoleStrip, "error", `[${kind}] ${message}`),
      onConsole: (level, args) => appendConsoleLine(consoleStrip, level, args.join(" ")),
      onState: (paused) => {
        canvasBox.dataset.paused = String(paused);
        controls.setPlaying(!paused);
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
      parent: editorMount,
      doc: source,
      onChange: (doc) => host?.setSource(doc),
    });

    splitter = createFiddleSplitter({ container: splitBody, divider });
  } catch (error) {
    console.error("[fiddle] Failed to construct the editor:", error);
    host?.dispose();
    editor?.destroy();
    splitter?.destroy();
    return false;
  }

  if (!host || !editor || !splitter) return false;

  // The harness's canvas lives inside a sandboxed iframe, which captures
  // its own pointer events — a "click" listener on the box itself never
  // sees them. `mc-player-controls`' own button, appended below the box
  // (not over the iframe), is the one real play/pause surface; there's no
  // click-anywhere-on-canvas fallback.
  controls.configure(HARNESS_FPS, canvasBox, {
    onToggle: (playing) => (playing ? host.play() : host.pause()),
    onSeek: (frame) => host.seek(frame),
  });

  runButton.disabled = false;
  runButton.addEventListener("click", () => host.recompile(editor.getValue()));

  resetButton.disabled = false;
  resetButton.addEventListener("click", () => {
    editor.setValue(source);
    host.recompile(source);
  });

  // Commit: the static code-shell rendering steps aside for the live
  // editor, in the same pane it already occupied; the static player chrome
  // steps aside for the real custom element, same slot in the animation
  // pane.
  staticCode?.remove();
  codePane.appendChild(editorMount);
  staticControls?.remove();
  animationPane.appendChild(controls);

  host.setSource(source);

  instances.push({ container, host, editor, splitter });
  container.dataset.fiddleInitialized = "true";
  return true;
}
