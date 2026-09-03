import { DEFAULT_RENDER_SIZE, GenerationTracker } from "./protocol";
import type { ConsoleLevel, ErrorKind, HarnessToHostMessage, HostToHarnessMessage } from "./protocol";
import type { FiddleVendorManifest } from "./manifest";
import type { WorkerCompileRequest, WorkerCompileResponse } from "./worker";
import type { FiddleDiagnostic } from "./compiler";

// Edits shorter than this apart collapse into one compile — short enough to
// feel live, long enough that per-keystroke Babel runs never queue up.
const DEFAULT_DEBOUNCE_MS = 250;

// How long the harness iframe has to post its `ready` before the host calls
// the frame dead. Generous next to a local frame's real handshake, but a
// 404'd or CSP-blocked frame never posts at all, and without a deadline the
// fiddle just sits there looking live.
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 15000;

export interface FiddleHostOptions {
  container: HTMLElement;
  manifest: FiddleVendorManifest;
  /** The fence's declared render size — the harness renders its project at
   *  this resolution (default 1920x1080 when omitted), so a non-16:9 scene
   *  keeps its aspect ratio instead of stretching to its box. */
  width?: number;
  height?: number;
  /** Backing-store multiplier for the render size — see
   *  packages/site/src/motion-canvas/render-scale.ts. Defaults to 1. */
  resolutionScale?: number;
  debounceMs?: number;
  handshakeTimeoutMs?: number;
  onDiagnostics?: (diagnostics: FiddleDiagnostic[]) => void;
  onState?: (paused: boolean) => void;
  onFrame?: (frame: number) => void;
  onDuration?: (duration: number) => void;
  onError?: (kind: ErrorKind, message: string, stack?: string) => void;
  onConsole?: (level: ConsoleLevel, args: string[]) => void;
  // Overridable so tests can inject a throwing factory without a real
  // Worker environment; production callers never pass this.
  createWorker?: () => Worker;
}

export interface FiddleHost {
  setSource(code: string): void;
  setResolutionScale(scale: number): void;
  recompile(code: string): void;
  play(): void;
  pause(): void;
  seek(frame: number): void;
  dispose(): void;
}

export function createFiddleHost(options: FiddleHostOptions): FiddleHost {
  const { container, manifest } = options;
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
  // The manifest is the single source of what the frame can resolve; the
  // compiler's allowlist extends to exactly those specifiers, so an import
  // can't pass compilation and then 404 in the iframe (or vice versa).
  const extraSpecifiers = Object.keys(manifest.importMap.imports);

  // Worker construction happens before any DOM mutation: if it throws (a
  // real risk — worker scripts can fail to instantiate), createFiddleHost
  // throws too, and the caller's try/catch never assigns `host`, so there's
  // nothing for it to dispose(). Building the iframe first would leave that
  // iframe stranded with no host reference to remove it.
  // Babel's weight (@babel/standalone) must live in the worker chunk, not
  // here — this constructor form is a bundler-recognized code-split point,
  // so host.ts never statically imports compiler.ts.
  const worker =
    options.createWorker?.() ??
    new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

  const iframe = document.createElement("iframe");
  iframe.sandbox.add("allow-scripts");
  // Sized entirely by the host page's own CSS (`.fiddle-canvas-media
  // iframe`) — no inline width/height/border here, since an inline style
  // would always win over that stylesheet rule and defeat its letterboxing.
  iframe.src = manifest.frameUrl;
  container.appendChild(iframe);

  // Compile and harness traffic track staleness independently: a failed
  // compile advances the compile side but sends nothing to the harness, so
  // the running scene's telemetry (stamped with the last successful run's
  // generation) must not be judged against the compile counter.
  const compileGenerations = new GenerationTracker();
  const harnessGenerations = new GenerationTracker();
  let port: MessagePort | null = null;
  let outboundQueue: HostToHarnessMessage[] = [];
  let compileTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingSource: string | null = null;
  let pendingGeneration = -1;
  let disposed = false;
  let workerFailed = false;

  // Both failure channels report through the same onError the harness's own
  // `error` messages use, so the drawer is the one place a reader looks. Same
  // degradation shape as ts-client.ts: reported once, and the host stays
  // constructed so dispose() still tears the iframe down.
  function reportFailure(kind: ErrorKind, message: string): void {
    if (disposed) return;
    options.onError?.(kind, message);
  }

  const handshakeTimer = setTimeout(() => {
    if (disposed || port) return;
    reportFailure(
      "runtime",
      `The preview frame never finished loading (no handshake after ${handshakeTimeoutMs}ms). ` +
        `Check that ${manifest.frameUrl} is reachable.`,
    );
  }, handshakeTimeoutMs);

  function sendToHarness(message: HostToHarnessMessage): void {
    if (!port) {
      outboundQueue.push(message);
      return;
    }
    port.postMessage(message);
  }

  function handleReadyMessage(event: MessageEvent): void {
    if (event.source !== iframe.contentWindow) return;
    const data = event.data as HarnessToHostMessage | undefined;
    if (!data || data.type !== "ready") return;
    window.removeEventListener("message", handleReadyMessage);
    clearTimeout(handshakeTimer);

    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = (portEvent: MessageEvent<HarnessToHostMessage>) =>
      handlePortMessage(portEvent.data);
    port.start();

    // The sandboxed iframe's origin is opaque, so the parent has no real
    // targetOrigin to address — "*" is required for this one handoff. Every
    // message after it flows over the transferred port instead.
    iframe.contentWindow?.postMessage(null, "*", [channel.port2]);

    for (const queued of outboundQueue) port.postMessage(queued);
    outboundQueue = [];
  }

  function handlePortMessage(message: HarnessToHostMessage): void {
    if (message.type === "ready") return;
    if (!harnessGenerations.observe(message.generation)) return;
    switch (message.type) {
      case "state":
        options.onState?.(message.paused);
        break;
      case "frame":
        options.onFrame?.(message.frame);
        break;
      case "duration":
        options.onDuration?.(message.duration);
        break;
      case "error":
        options.onError?.(message.kind, message.message, message.stack);
        break;
      case "console":
        options.onConsole?.(message.level, message.args);
        break;
    }
  }

  // A worker script that fails to instantiate (404, CSP, a syntax error in
  // the bundle) never reaches onmessage, and a mid-session crash surfaces
  // here too — without it the editor keeps accepting edits that compile into
  // silence. Compilation is dead from here on, so scheduled work is dropped
  // rather than posted into a worker that will never answer.
  worker.onerror = (event: ErrorEvent) => {
    if (workerFailed) return;
    workerFailed = true;
    if (compileTimer !== null) {
      clearTimeout(compileTimer);
      compileTimer = null;
    }
    reportFailure(
      "compile",
      `The compiler worker failed; edits will no longer recompile: ${event.message}`,
    );
  };

  worker.onmessage = (event: MessageEvent<WorkerCompileResponse>) => {
    const { generation, result } = event.data;
    if (!compileGenerations.observe(generation)) return;
    options.onDiagnostics?.(result.diagnostics);
    const hasError = result.diagnostics.some((d) => d.severity === "error");
    if (hasError) return;
    sendToHarness({ type: "run", generation, code: result.code });
  };

  function flushCompile(): void {
    if (compileTimer !== null) {
      clearTimeout(compileTimer);
      compileTimer = null;
    }
    if (workerFailed || pendingSource === null) return;
    const request: WorkerCompileRequest = {
      type: "compile",
      generation: pendingGeneration,
      source: pendingSource,
      extraSpecifiers,
    };
    worker.postMessage(request);
  }

  function scheduleCompile(): void {
    if (compileTimer !== null) clearTimeout(compileTimer);
    compileTimer = setTimeout(flushCompile, debounceMs);
  }

  window.addEventListener("message", handleReadyMessage);

  const renderWidth = options.width || DEFAULT_RENDER_SIZE.width;
  const renderHeight = options.height || DEFAULT_RENDER_SIZE.height;
  let resolutionScale = options.resolutionScale ?? 1;

  function sendConfigure(): void {
    sendToHarness({
      type: "configure",
      width: renderWidth,
      height: renderHeight,
      resolutionScale,
    });
  }

  // Queued before any run (setSource comes later, and the outbound queue
  // preserves order across the port handshake), so the harness knows its
  // render size before it ever mounts a player.
  sendConfigure();

  return {
    setSource(code: string): void {
      pendingSource = code;
      // Reserved here, not at debounce expiry: an in-flight compile of the
      // previous source is stale the moment new source arrives, and the
      // observe() in worker.onmessage can only drop it if this allocation
      // has already happened when it lands.
      pendingGeneration = compileGenerations.next();
      scheduleCompile();
    },
    // Bypasses the debounce: the manual "Run" affordance compiles `code`
    // immediately instead of waiting out DEFAULT_DEBOUNCE_MS.
    recompile(code: string): void {
      pendingSource = code;
      pendingGeneration = compileGenerations.next();
      flushCompile();
    },
    setResolutionScale(scale: number): void {
      if (scale === resolutionScale) return;
      resolutionScale = scale;
      sendConfigure();
    },
    play(): void {
      sendToHarness({ type: "play", generation: harnessGenerations.current });
    },
    pause(): void {
      sendToHarness({ type: "pause", generation: harnessGenerations.current });
    },
    seek(frame: number): void {
      sendToHarness({ type: "seek", generation: harnessGenerations.current, frame });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearTimeout(handshakeTimer);
      if (compileTimer !== null) clearTimeout(compileTimer);
      window.removeEventListener("message", handleReadyMessage);
      worker.terminate();
      port?.close();
      port = null;
      outboundQueue = [];
      pendingSource = null;
      iframe.remove();
    },
  };
}
