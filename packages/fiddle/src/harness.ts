import {
  Player,
  Stage,
  ProjectMetadata,
  createSettingsMetadata,
  createSceneMetadata,
  Logger,
  LogLevel,
  Vector2,
  ValueDispatcher,
} from "@canvas-commons/core";
import type {
  Project,
  SceneDescription,
  FullSceneDescription,
  LogPayload,
  Versions,
} from "@canvas-commons/core";
import { ENGINE_VERSION } from "./engine-version";
import { DEFAULT_RENDER_SIZE, GenerationTracker } from "./protocol";
import type {
  ConsoleLevel,
  ErrorKind,
  HarnessToHostMessage,
  HostToHarnessMessage,
} from "./protocol";

const SCENE_NAME = "fiddle";
const FPS = 30;
const DEFAULT_SIZE = new Vector2(
  DEFAULT_RENDER_SIZE.width,
  DEFAULT_RENDER_SIZE.height,
);
// Generous: a first activation pays for Babel + vendor + iframe boot all at
// once (dev servers especially), and a premature timeout posts a scary error
// line for a scene that mounts fine moments later.
const RECALCULATION_TIMEOUT_MS = 20000;

const VERSIONS: Versions = {
  core: ENGINE_VERSION,
  two: ENGINE_VERSION,
  ui: null,
  vitePlugin: null,
};

// Marks an error the host already received via the logger subscription;
// handleRun's catch skips re-posting it.
class AlreadyReportedError extends Error {}

function isSceneDescription(value: unknown): value is SceneDescription {
  return (
    typeof value === "object" &&
    value !== null &&
    "klass" in value &&
    typeof (value as { klass: unknown }).klass === "function"
  );
}

function stringifyConsoleArg(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? value.message;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

// makeScene2D() only returns a SceneDescription; Player fills in the
// remaining runtime fields (size, playback, logger, ...) before instantiating
// the scene. onReplaced and name are the exceptions Player reads eagerly —
// see packages/site/src/motion-canvas/presenter.ts for the precedent.
function buildProject(
  description: SceneDescription,
  logger: Logger,
  variables: Record<string, unknown>,
): { project: Project; onReplaced: ValueDispatcher<FullSceneDescription> } {
  const fullScene = description as unknown as FullSceneDescription;
  const onReplaced = new ValueDispatcher(fullScene);
  fullScene.onReplaced = onReplaced;
  fullScene.name = SCENE_NAME;
  const project = {
    name: SCENE_NAME,
    scenes: [fullScene],
    plugins: [],
    logger,
    meta: undefined as unknown as ProjectMetadata,
    settings: createSettingsMetadata(),
    versions: VERSIONS,
    experimentalFeatures: true,
    variables,
  } satisfies Project;
  project.meta = new ProjectMetadata(project);
  return { project, onReplaced };
}

class FiddleHarness {
  private canvas: HTMLCanvasElement;
  private logger: Logger;
  private player: Player | null = null;
  private stage: Stage | null = null;
  private sceneOnReplaced: ValueDispatcher<FullSceneDescription> | null = null;
  private generations = new GenerationTracker();
  private port: MessagePort | null = null;
  // The host's `configure` message (the fence's declared render size and the
  // preview box's device-pixel scale) always precedes the first `run` over
  // the port, so both are set before mount — scenes without one render at the
  // 16:9 default, unscaled.
  private size = DEFAULT_SIZE;
  private resolutionScale = 1;

  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.style.display = "block";
    this.canvas.style.width = "100%";
    this.canvas.style.height = "100%";
    document.body.style.margin = "0";
    document.body.appendChild(this.canvas);

    this.logger = new Logger();
    this.logger.onLogged.subscribe((payload: LogPayload) => {
      if (payload.level === LogLevel.Error) {
        this.postError(this.generations.current, "runtime", payload.message, payload.stack);
      }
    });
  }

  start(): void {
    this.hookConsole();
    window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
      this.postError(this.generations.current, "runtime", event.reason);
    });
    window.addEventListener("error", (event: ErrorEvent) => {
      this.postError(this.generations.current, "runtime", event.error ?? event.message);
    });
    window.addEventListener("message", this.handlePortTransfer, false);
    window.parent.postMessage({ type: "ready" } satisfies HarnessToHostMessage, "*");
  }

  private handlePortTransfer = (event: MessageEvent): void => {
    if (event.source !== window.parent) return;
    const [port] = event.ports;
    if (!port) return;
    window.removeEventListener("message", this.handlePortTransfer, false);
    this.port = port;
    port.onmessage = (portEvent: MessageEvent<HostToHarnessMessage>) =>
      this.handleMessage(portEvent.data);
    port.start();
  };

  private handleMessage(message: HostToHarnessMessage): void {
    switch (message.type) {
      case "configure":
        this.size = new Vector2(message.width, message.height);
        this.resolutionScale = message.resolutionScale;
        this.applyRenderSize();
        break;
      case "run":
        void this.handleRun(message.generation, message.code);
        break;
      case "play":
        if (this.generations.observe(message.generation)) this.player?.togglePlayback(true);
        break;
      case "pause":
        if (this.generations.observe(message.generation)) this.player?.togglePlayback(false);
        break;
      case "seek":
        if (this.generations.observe(message.generation)) {
          this.player?.requestSeek(message.frame);
        }
        break;
    }
  }

  // Every successful compile dynamic-imports a fresh Blob module URL, which
  // permanently occupies the iframe's module map — there's no API to clear
  // an ES module registry. Acceptable for the lifetime of one editing
  // session; the host can recycle the iframe if that ever matters.
  private async handleRun(generation: number, code: string): Promise<void> {
    if (!this.generations.observe(generation)) return;

    const blob = new Blob([code], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    let moduleExports: { default?: unknown };
    try {
      moduleExports = (await import(/* @vite-ignore */ url)) as { default?: unknown };
    } catch (error) {
      this.postError(generation, "runtime", error);
      return;
    } finally {
      URL.revokeObjectURL(url);
    }

    // Babel transforms and dynamic imports are synchronous/non-abortable, so
    // an older run can still finish after a newer one started — drop it.
    if (generation !== this.generations.current) return;

    const description = moduleExports.default;
    if (!isSceneDescription(description)) {
      this.postError(generation, "runtime", new Error("Fiddle module must default-export a scene."));
      return;
    }

    try {
      if (!this.player) {
        await this.mount(description);
      } else {
        await this.reload(description);
      }
    } catch (error) {
      if (!(error instanceof AlreadyReportedError)) {
        this.postError(generation, "runtime", error);
      }
    }
  }

  private async mount(description: SceneDescription): Promise<void> {
    const meta = description.meta ?? createSceneMetadata();
    const { project, onReplaced } = buildProject({ ...description, meta }, this.logger, {});
    this.sceneOnReplaced = onReplaced;

    const player = new Player(project, {
      size: this.size,
      fps: FPS,
      resolutionScale: this.resolutionScale,
    });
    player.toggleLoop(true);
    player.onRender.subscribe(() => this.render());
    // Subscriptions outlive the mounting run: stamp each message with the
    // current generation, not the mount-time one, or every update after the
    // first live reload arrives stale at the host and gets dropped.
    player.onStateChanged.subscribe((state) =>
      this.postState(this.generations.current, state.paused),
    );
    player.onFrameChanged.subscribe((frame) =>
      this.postFrame(this.generations.current, frame),
    );
    player.onDurationChanged.subscribe((duration) =>
      this.postDuration(this.generations.current, duration),
    );
    this.player = player;

    await this.waitForRecalculation();
  }

  private async reload(description: SceneDescription): Promise<void> {
    if (!this.sceneOnReplaced) return;
    const meta = description.meta ?? createSceneMetadata();
    // Scene.reload() only reads `config`/`size`/`resolutionScale`/`stack` off
    // whatever gets dispatched here; the remaining FullSceneDescription
    // fields exist only to satisfy ValueDispatcher's type and are never read
    // on reload (mirrors the construction-time cast above).
    const replacement = { ...description, meta } as unknown as FullSceneDescription;
    const recalculated = this.waitForRecalculation();
    this.sceneOnReplaced.current = replacement;
    await recalculated;
  }

  // Recalculation failures surface through the logger (already forwarded to
  // the host by the constructor subscription), not through onRecalculated —
  // waiting for the full timeout after the real error was reported would
  // stack a misleading second error on top, so a logged error settles the
  // wait immediately with an already-reported rejection.
  private waitForRecalculation(): Promise<void> {
    const player = this.player;
    if (!player) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (action: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsubscribeRecalculated();
        unsubscribeLogged();
        action();
      };
      const timer = setTimeout(() => {
        settle(() => reject(new Error("Timed out waiting for scene recalculation")));
      }, RECALCULATION_TIMEOUT_MS);
      const unsubscribeRecalculated = player.onRecalculated.subscribe(() => {
        settle(resolve);
      });
      const unsubscribeLogged = this.logger.onLogged.subscribe((payload: LogPayload) => {
        if (payload.level !== LogLevel.Error) return;
        settle(() => reject(new AlreadyReportedError(payload.message)));
      });
    });
  }

  private applyRenderSize(): void {
    this.stage?.configure({
      size: this.size,
      resolutionScale: this.resolutionScale,
    });
    this.player
      ?.configure({
        range: [0, Infinity],
        fps: FPS,
        size: this.size,
        audioOffset: 0,
        resolutionScale: this.resolutionScale,
      })
      .catch((error: unknown) => {
        this.postError(this.generations.current, "runtime", error);
      });
  }

  private async render(): Promise<void> {
    if (!this.player) return;
    if (!this.stage) {
      this.stage = new Stage();
      this.stage.configure({
        size: this.size,
        resolutionScale: this.resolutionScale,
      });
    }
    try {
      await this.stage.render(this.player.playback.currentScene, this.player.playback.previousScene);
      this.blit(this.stage.finalBuffer);
    } catch (error) {
      this.postError(this.generations.current, "runtime", error);
    }
  }

  private blit(source: HTMLCanvasElement): void {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    if (this.canvas.width !== source.width) this.canvas.width = source.width;
    if (this.canvas.height !== source.height) this.canvas.height = source.height;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(source, 0, 0);
  }

  private hookConsole(): void {
    const levels: ConsoleLevel[] = ["log", "info", "warn", "error", "debug"];
    for (const level of levels) {
      const original = console[level].bind(console);
      console[level] = (...args: unknown[]) => {
        original(...args);
        this.send({
          type: "console",
          generation: this.generations.current,
          level,
          args: args.map(stringifyConsoleArg),
        });
      };
    }
  }

  private postState(generation: number, paused: boolean): void {
    this.send({ type: "state", generation, paused });
  }

  private postFrame(generation: number, frame: number): void {
    this.send({ type: "frame", generation, frame });
  }

  private postDuration(generation: number, duration: number): void {
    this.send({ type: "duration", generation, duration });
  }

  private postError(
    generation: number,
    kind: ErrorKind,
    error: unknown,
    stack?: string,
  ): void {
    const message = error instanceof Error ? error.message : String(error);
    const errorStack = stack ?? (error instanceof Error ? error.stack : undefined);
    this.send({ type: "error", generation, kind, message, stack: errorStack });
  }

  private send(message: HarnessToHostMessage): void {
    this.port?.postMessage(message);
  }
}

new FiddleHarness().start();
