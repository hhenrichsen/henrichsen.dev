import { createFiddleHost } from "@henrichsen.dev/fiddle/host";
import type { FiddleHost } from "@henrichsen.dev/fiddle/host";
import { createFiddleEditor } from "@henrichsen.dev/fiddle/editor";
import type { FiddleEditor } from "@henrichsen.dev/fiddle/editor";
import type { FiddleVendorManifest } from "@henrichsen.dev/fiddle/manifest";
// Side-effect import registers <mc-player-controls>; harmless if the page's
// motion-canvas runtime chunk already did it (customElements.define runs
// once per tag per window, and both chunks resolve to the same module).
import "../motion-canvas/player-controls";
import type { McPlayerControls } from "../motion-canvas/player-controls";

// Written only once a fiddle actually finishes activating (its harness
// reports a real frame) — unlike motion-canvas/runtime.ts's mc-engine stamp
// (written at module load), a failed activation must not poison the eager
// path for the next page load. The value is the fetched manifest's own
// `stamp` (vendor hash + editor-stack fingerprint), the same value
// BaseLayout's boot script compares its build-time constant against.
//
// Scope note: this stamp still means exactly what its name says — "the
// compile/run path is cached and known-good" — and deliberately does NOT
// wait on ts-worker init (types.json can be ~3MB and settle noticeably
// after the first frame). A stamped reload eager-hydrates the editor and
// compiler immediately; TS completions/diagnostics still warm up
// asynchronously per createFiddleEditor's own init promise, exactly as they
// do on a fresh (unstamped) activation. Not folding ts-readiness into this
// stamp keeps the fast path fast; it costs the same ~1s to first completion
// on every activation, cached or not.
function stampEagerFiddle(stamp: string): void {
  try {
    localStorage.setItem("fiddle-runtime", stamp);
  } catch {
    // Storage disabled (private browsing, etc.) — the fast path just never
    // engages; click-to-activate still works.
  }
}

// The harness (packages/fiddle/src/harness.ts) always constructs its Player
// at a fixed 30fps.
const HARNESS_FPS = 30;

// Capped so a runaway console.log loop in edited scene code can't grow the
// drawer (and its DOM) without bound.
const MAX_DRAWER_LINES = 200;

interface FiddleInstance {
  container: HTMLElement;
  host: FiddleHost;
  editor: FiddleEditor;
}

const instances: FiddleInstance[] = [];

// Two fences can share the same scene hash (identical source — the demo
// page's own two Pulse-shaped fiddles, or any copy-pasted example): the
// scene hash alone can't be the ts-worker doc id, or two activations would
// collide in the client's version map and the worker's VFS (one's dispose
// deletes the other's file, one's stale-version check reads the other's
// counter). Suffixing with a monotonic per-activation counter keeps every
// live instance's TS document distinct regardless of source collisions.
let tsDocInstanceCounter = 0;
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

function formatDrawerTime(elapsedMs: number): string {
  const totalTenths = Math.max(0, Math.round(elapsedMs / 100));
  const minutes = Math.floor(totalTenths / 600);
  const seconds = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths}`;
}

interface DrawerHandle {
  body: HTMLElement;
  label: HTMLElement;
  startedAt: number;
  count: number;
}

function createDrawerHandle(container: HTMLElement): DrawerHandle | null {
  const body = container.querySelector<HTMLElement>(".fiddle-drawer__body");
  const label = container.querySelector<HTMLElement>(".fiddle-drawer__label");
  if (!body || !label) return null;
  return { body, label, startedAt: performance.now(), count: 0 };
}

// Timestamped against activation, not wall-clock time — mirrors the
// mockup's `[mm:ss.t]` lines lining up with the scrubber above. The header
// count updates live regardless of collapsed state, since the strip stays
// in the DOM (and visible) even while the body is collapsed.
function appendDrawerLine(drawer: DrawerHandle, kind: string, text: string): void {
  const line = document.createElement("div");
  line.className = `fiddle-drawer__line fiddle-drawer__line--${kind}`;
  const time = document.createElement("span");
  time.className = "fiddle-drawer__time";
  time.textContent = `[${formatDrawerTime(performance.now() - drawer.startedAt)}]`;
  line.append(time, document.createTextNode(text));
  drawer.body.appendChild(line);
  drawer.count += 1;
  while (drawer.body.children.length > MAX_DRAWER_LINES) {
    drawer.body.firstElementChild?.remove();
  }
  drawer.body.scrollTop = drawer.body.scrollHeight;
  drawer.label.textContent = `OUTPUT · ${drawer.count} LINE${drawer.count === 1 ? "" : "S"}`;
}

export interface ActivateFiddleOptions {
  // Click activation is itself the play action (matches the click-to-play
  // facades elsewhere in the site). The eager fast path instead wants the
  // reduced-motion-aware call site (BaseLayout) to decide, so it can hydrate
  // a fiddle without starting its scene under prefers-reduced-motion —
  // mirrors motion-canvas/runtime.ts's InitializeOptions.forcePlay.
  autoPlay?: boolean;
}

// One in-flight activation per container, shared by every caller: the
// eager fast path (initializeAllFiddles) and a reader's click can both
// reach activateFiddle for the same container while the first is still
// awaiting work. Without this, the second caller would see no signal that
// activation is already underway and either bail (dropping the click's
// play/run intent) or start a redundant second activation.
const pendingActivations = new WeakMap<HTMLElement, Promise<boolean>>();

// Activation never rebuilds the frame remark-motion-canvas already emitted
// (header, split body, drawer) — it swaps pane *contents* in place: the code
// pane's static code-shell rendering for a live CodeMirror instance, and the
// animation pane's poster for a running harness iframe, both inside the same
// boxes. The editor is built into a detached scratch element and only moved
// into the code pane once every piece (host, editor) has constructed
// without throwing, so a partial failure can't leave the pane half
// code-shell, half editor. The host's iframe is the one exception: it
// mounts straight into the already-live `.fiddle-canvas-media`, so a later
// failure's cleanup relies on `host.dispose()` to remove it again rather
// than an insert that never happened.
export function activateFiddle(
  container: HTMLElement,
  options: ActivateFiddleOptions = {},
): Promise<boolean> {
  if (container.dataset.fiddleInitialized) return Promise.resolve(false);
  const pending = pendingActivations.get(container);
  if (pending) return pending;
  const promise = doActivateFiddle(container, options).finally(() => {
    pendingActivations.delete(container);
  });
  pendingActivations.set(container, promise);
  return promise;
}

async function doActivateFiddle(
  container: HTMLElement,
  options: ActivateFiddleOptions,
): Promise<boolean> {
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
  const canvasMedia = container.querySelector<HTMLElement>(".fiddle-canvas-media");
  const animationPane = container.querySelector<HTMLElement>(".fiddle-pane-animation");
  const runButton = container.querySelector<HTMLButtonElement>(".fiddle-run");
  const resetButton = container.querySelector<HTMLButtonElement>(".fiddle-reset");
  const drawer = createDrawerHandle(container);
  if (
    !codePane ||
    !canvasBox ||
    !canvasMedia ||
    !animationPane ||
    !runButton ||
    !resetButton ||
    !drawer
  ) {
    return false;
  }

  const staticCode = codePane.querySelector<HTMLElement>(".code-shell");
  const poster = canvasMedia.querySelector<HTMLImageElement>(".fiddle-poster");
  const staticControls = animationPane.querySelector<HTMLElement>(".mc-controls[data-mc-static]");

  let revealed = false;
  const revealAnimation = (): void => {
    if (revealed) return;
    revealed = true;
    poster?.remove();
    // The first real frame is the "activation actually succeeded" signal —
    // stamping here (not at module load) means a failed activation never
    // poisons the eager path for the next page load.
    stampEagerFiddle(manifest.stamp);
  };

  // The static code-shell block's rendered height, taken right before it's
  // removed: CodeMirror's own font-size/line-height/padding already match
  // it (see editor.ts's theme), so this is a belt-and-braces pin rather than
  // the sizing mechanism itself — the frame's auto-size no-relayout
  // guarantee holds even if the two renderers ever drift by a sub-pixel.
  const staticHeight = staticCode?.getBoundingClientRect().height;

  const editorMount = document.createElement("div");
  editorMount.className = "fiddle-editor-host";
  if (staticHeight) editorMount.style.height = `${staticHeight}px`;
  const controls = document.createElement("mc-player-controls") as McPlayerControls;

  let host: FiddleHost | undefined;
  let editor: FiddleEditor | undefined;

  try {
    let autoPlayed = false;
    host = createFiddleHost({
      container: canvasMedia,
      manifest,
      width: Number(container.dataset.width) || undefined,
      height: Number(container.dataset.height) || undefined,
      onDiagnostics: (diagnostics) => {
        editor?.setDiagnostics(diagnostics);
        for (const diagnostic of diagnostics) {
          appendDrawerLine(drawer, diagnostic.severity, diagnostic.message);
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
      onError: (kind, message) => appendDrawerLine(drawer, "error", `[${kind}] ${message}`),
      onConsole: (level, args) => appendDrawerLine(drawer, level, args.join(" ")),
      onState: (paused) => {
        canvasBox.dataset.paused = String(paused);
        controls.setPlaying(!paused);
        // The first state report is proof the scene just mounted; whether
        // that starts playback depends on the call site (a click always
        // plays, the eager path defers to reduced-motion).
        if (!autoPlayed) {
          autoPlayed = true;
          if (options.autoPlay ?? true) host?.play();
        }
      },
    });

    tsDocInstanceCounter += 1;
    editor = createFiddleEditor({
      parent: editorMount,
      doc: source,
      onChange: (doc) => host?.setSource(doc),
      tsDocId: `${hash}-${tsDocInstanceCounter}`,
      typesUrl: manifest.typesUrl,
    });
  } catch (error) {
    console.error("[fiddle] Failed to construct the editor:", error);
    host?.dispose();
    editor?.destroy();
    return false;
  }

  if (!host || !editor) return false;

  // The harness's canvas lives inside a sandboxed iframe, which captures
  // its own pointer events — a "click" listener on the box itself never
  // sees them. `mc-player-controls`' own button, appended below the box
  // (not over the iframe), is the one real play/pause surface; there's no
  // click-anywhere-on-canvas fallback.
  controls.configure(HARNESS_FPS, {
    onToggle: (playing) => (playing ? host.play() : host.pause()),
    onSeek: (frame) => host.seek(frame),
  });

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

  instances.push({ container, host, editor });
  container.dataset.fiddleInitialized = "true";
  return true;
}

// Fast path: BaseLayout's boot script checked the `fiddle-runtime`
// localStorage stamp before importing this module, so every fiddle on the
// page hydrates immediately instead of waiting for a click — mirrors
// motion-canvas/runtime.ts's initializeAllContainers().
export function initializeAllFiddles(autoPlay: boolean): void {
  ensureSetup();
  const containers = document.querySelectorAll<HTMLElement>("[data-fiddle]");
  for (const container of containers) {
    // activateFiddle itself de-dupes against fiddleInitialized and any
    // in-flight promise for this container (pendingActivations) — a click
    // racing this loop joins the same promise instead of being dropped.
    void activateFiddle(container, { autoPlay });
  }
}
