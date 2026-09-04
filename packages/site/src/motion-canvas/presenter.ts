import {
  Player,
  Presenter as ScenePresenter,
  Stage,
  ProjectMetadata,
  createSettingsMetadata,
  Logger,
  LogLevel,
  Vector2,
  ValueDispatcher,
  createSceneMetadata,
} from "@canvas-commons/core";
import type {
  Project,
  SceneDescription,
  FullSceneDescription,
  LogPayload,
  Versions,
  Slide,
} from "@canvas-commons/core";
import { segmentBounds } from "@henrichsen.dev/plugins/mc-controls";
import { ENGINE_VERSION } from "./engine-version";

export interface Segment {
  start: number;
  end: number;
  slideId: string | null;
  slideName: string | null;
}

export interface PresenterSettings {
  fps?: number;
  width?: number;
  height?: number;
  background?: string | null;
  hasSlides?: boolean;
  autoplay?: boolean;
  resolutionScale?: number;
  variables?: Record<string, unknown>;
}

const DEFAULT_SETTINGS: Required<
  Omit<PresenterSettings, "variables">
> & { variables: Record<string, unknown> } = {
  fps: 30,
  width: 1920,
  height: 1080,
  background: null,
  hasSlides: false,
  autoplay: false,
  resolutionScale: 1,
  variables: {},
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const VERSIONS: Versions = {
  core: ENGINE_VERSION,
  two: ENGINE_VERSION,
  ui: null,
  vitePlugin: null,
};

const ENGINE_EVENT_TIMEOUT_MS = 5000;

function buildProject(
  scene: SceneDescription,
  name: string,
  logger: Logger,
  variables: Record<string, unknown>,
): Project {
  // makeScene2D() only returns a SceneDescription; Player/Presenter fill in
  // the remaining runtime fields. onReplaced is the exception: Presenter
  // reads scene config through `description.onReplaced.current`, so the
  // dispatcher must exist up front. name is likewise required on
  // FullSceneDescription: Slides.toId() uses `${scene.name}:${slideName}`,
  // so a missing name produces "undefined:*" slide ids.
  const fullScene = scene as unknown as FullSceneDescription;
  fullScene.onReplaced = new ValueDispatcher(fullScene);
  fullScene.name = name;
  const project = {
    name,
    scenes: [fullScene],
    plugins: [],
    logger,
    meta: undefined as unknown as ProjectMetadata,
    settings: createSettingsMetadata(),
    versions: VERSIONS,
    experimentalFeatures: true,
    variables,
  } satisfies Project;
  // ProjectMetadata's constructor takes the owning project, so it can only be
  // built after the rest of the project exists.
  project.meta = new ProjectMetadata(project);
  return project;
}

// Awaits `promise`, but rejects early if the logger reports an error or the
// timeout elapses. Player/Presenter catch recalculation and run-loop errors
// internally and never fire their success events afterwards, so a bare await
// on those events would otherwise hang forever on a broken scene.
function raceWithTimeout<T>(
  promise: Promise<T>,
  logger: Logger,
  timeoutMs = ENGINE_EVENT_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (run: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribeError();
      run();
    };
    const timer = setTimeout(() => {
      finish(() =>
        reject(new Error("Timed out waiting for motion canvas engine event")),
      );
    }, timeoutMs);
    const unsubscribeError = logger.onLogged.subscribe(
      (payload: LogPayload) => {
        if (payload.level === LogLevel.Error) {
          finish(() => reject(new Error(payload.message)));
        }
      },
    );
    promise.then(
      (value) => finish(() => resolve(value)),
      (error: unknown) =>
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error))),
        ),
    );
  });
}

export class MotionCanvasPresenter {
  private player: Player | null = null;
  private scenePresenter: ScenePresenter | null = null;
  private stage: Stage | null = null;
  private logger: Logger | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private settings: typeof DEFAULT_SETTINGS;

  private isInitialized = false;
  private isActive = true;
  private hasSlides = false;
  private shouldAutoplay = false;
  private slides: Slide[] = [];
  private duration = 0;
  private segmentsReady = false;
  private segmentsCallbacks: Array<(segments: Segment[]) => void> = [];
  private renderCallbacks: Array<() => void> = [];
  private failureCallbacks: Array<(error: Error) => void> = [];
  private pollLoopId: number | null = null;
  private unsubscribePlayerRender: (() => void) | null = null;
  private unsubscribeSlidesChanged: (() => void) | null = null;
  private scrubSeekInFlight = false;
  private pendingScrubFrame: number | null = null;
  private lastScrubFrame: number | null = null;
  private loggedError: Error | null = null;
  private hasFailed = false;

  constructor() {
    this.settings = { ...DEFAULT_SETTINGS };
  }

  async initializeWithScene(
    sceneDescription: SceneDescription,
    canvas: HTMLCanvasElement,
    settings: PresenterSettings = {},
    sceneId?: string,
  ): Promise<void> {
    if (this.isInitialized) return;

    this.canvas = canvas;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...settings,
      variables: settings.variables ?? DEFAULT_SETTINGS.variables,
    };
    this.hasSlides = this.settings.hasSlides;
    // prefers-reduced-motion overrides an explicit autoplay meta, but only for
    // non-slide Player scenes: autoplay is disabled and playback starts
    // paused, click-to-play. Slide scenes are unaffected — Presenter's
    // present() runs unconditionally, and slide advancement is already
    // gated by each slide's own beginSlide() wait, not by autoplay.
    this.shouldAutoplay = this.settings.autoplay && !prefersReducedMotion();

    this.logger = new Logger();
    this.logger.onLogged.subscribe((payload: LogPayload) => {
      if (payload.level !== LogLevel.Error) return;
      console.error(
        "[MotionCanvasPresenter] Runtime error:",
        payload.message,
        payload.stack ?? "",
      );
      // The engine reports a fatal presentation error only here: it logs and
      // aborts rather than rejecting present(). Kept as the reason the
      // presentation ended, read when present() settles.
      this.loggedError ??= new Error(payload.message);
    });

    const name =
      sceneId || `scene-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const meta = sceneDescription.meta ?? createSceneMetadata();
    const project = buildProject(
      { ...sceneDescription, meta },
      name,
      this.logger,
      this.settings.variables,
    );

    const size = new Vector2(this.settings.width, this.settings.height);

    if (this.hasSlides) {
      // Presenter is the fork's only public class that sets
      // PlaybackState.Presenting, which is what makes beginSlide()'s
      // wait-for-resume gate engage. Player plays straight through slides
      // instead, so slide scenes must use Presenter, never Player.
      this.scenePresenter = new ScenePresenter(project);
      // Segment timings only exist once the Presenter has recalculated,
      // which happens inside present() — there is no synchronous snapshot to
      // read before start(). onSlidesChanged fires once, right after that
      // recalculation, with the project's own duration already populated.
      this.unsubscribeSlidesChanged = this.scenePresenter.onSlidesChanged.subscribe(
        (slides) => {
          this.slides = slides;
          this.duration = this.scenePresenter?.playback.duration ?? 0;
          this.segmentsReady = true;
          const segments = this.getSegments();
          for (const cb of this.segmentsCallbacks) cb(segments);
        },
        false,
      );
    } else {
      this.player = new Player(project, {
        size,
        fps: this.settings.fps,
        resolutionScale: this.settings.resolutionScale,
      });
      this.player.toggleLoop(true);
      this.unsubscribePlayerRender = this.player.onRender.subscribe(() =>
        this.blitPlayerFrame(),
      );
    }

    this.isInitialized = true;
  }

  private configureStage(): void {
    this.stage?.configure({
      size: new Vector2(this.settings.width, this.settings.height),
      resolutionScale: this.settings.resolutionScale,
    });
  }

  // Player scenes only. A Presenter's scale is fixed at present(): reloading
  // a scene mid-presentation clears its slide registry and releases the gate
  // it is waiting on.
  setResolutionScale(scale: number): void {
    if (scale === this.settings.resolutionScale) return;
    this.settings.resolutionScale = scale;
    if (!this.player) return;
    this.configureStage();
    this.player
      .configure({
        range: [0, Infinity],
        fps: this.settings.fps,
        size: new Vector2(this.settings.width, this.settings.height),
        audioOffset: 0,
        resolutionScale: scale,
      })
      .catch((error: unknown) => {
        console.error("[MotionCanvasPresenter] Rescale failed:", error);
      });
  }

  private blitToCanvas(source: HTMLCanvasElement): void {
    if (!this.canvas) return;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    this.canvas.width = source.width;
    this.canvas.height = source.height;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(source, 0, 0);
  }

  private async blitPlayerFrame(): Promise<void> {
    if (!this.player || !this.canvas) return;
    if (!this.stage) {
      this.stage = new Stage();
      this.configureStage();
    }
    try {
      await this.stage.render(
        this.player.playback.currentScene,
        this.player.playback.previousScene,
      );
      this.blitToCanvas(this.stage.finalBuffer);
    } catch (error) {
      // Not rethrown — the run loop keeps going and a later frame may well
      // render. Returning without notifying renderCallbacks is what keeps a
      // failed frame from counting as "the canvas has something on it".
      console.error("[MotionCanvasPresenter] Render error:", error);
      return;
    }
    this.notifyRendered();
  }

  private blitPresenterFrame(): void {
    if (!this.scenePresenter || !this.canvas) return;
    this.blitToCanvas(this.scenePresenter.stage.finalBuffer);
    this.notifyRendered();
  }

  private notifyRendered(): void {
    for (const cb of this.renderCallbacks) cb();
  }

  private startPollLoop(tick: () => void): void {
    if (this.pollLoopId !== null) return;
    const loop = (): void => {
      tick();
      this.pollLoopId = requestAnimationFrame(loop);
    };
    this.pollLoopId = requestAnimationFrame(loop);
  }

  private stopPollLoop(): void {
    if (this.pollLoopId !== null) {
      cancelAnimationFrame(this.pollLoopId);
      this.pollLoopId = null;
    }
  }

  async start(): Promise<void> {
    if (this.player) {
      // Player defaults to paused; only autoplay scenes (and only outside
      // prefers-reduced-motion) start playing here. Non-autoplay scenes stay
      // paused, but the run loop is active from construction, so the first
      // frame still renders.
      if (this.shouldAutoplay) {
        this.player.togglePlayback(true);
      }
      return;
    }

    if (this.scenePresenter) {
      const size = new Vector2(this.settings.width, this.settings.height);
      // dispose() clears this reference, so identity is what separates our own
      // teardown from a presentation that ended on its own.
      const presentation = this.scenePresenter;
      // Presenter has no paused state to defer into; presenting begins as
      // soon as present() is called, and the returned promise only settles
      // when the whole presentation ends — so it can't be awaited here.
      // present() swallows every presentation error (it logs and aborts), so
      // settling at all means the presentation is over: our own dispose is
      // the only clean reason for that, and anything else is a failure
      // callers learn about through onFailure.
      this.scenePresenter
        .present({
          name: "presentation",
          fps: this.settings.fps,
          slide: null,
          size,
          resolutionScale: this.settings.resolutionScale,
          colorSpace: "srgb",
          background: this.settings.background,
        })
        .then(
          () => {
            if (this.scenePresenter !== presentation) return;
            this.fail(this.loggedError ?? new Error("Presentation ended unexpectedly"));
          },
          (error: unknown) => {
            if (this.scenePresenter !== presentation) return;
            this.fail(error);
          },
        );
      this.startPollLoop(() => this.blitPresenterFrame());
    }
  }

  private fail(error: unknown): void {
    if (this.hasFailed) return;
    this.hasFailed = true;
    this.stopPollLoop();
    const reason = error instanceof Error ? error : new Error(String(error));
    console.error("[MotionCanvasPresenter] Presentation failed:", reason);
    // Copied: a handler is expected to dispose this presenter, which clears
    // the list mid-iteration.
    for (const cb of [...this.failureCallbacks]) cb(reason);
  }

  // Fires when a presentation rejects. Player scenes never fire it: their
  // render errors are per-frame and the run loop survives them.
  onFailure(callback: (error: Error) => void): () => void {
    this.failureCallbacks.push(callback);
    return () => {
      const idx = this.failureCallbacks.indexOf(callback);
      if (idx >= 0) this.failureCallbacks.splice(idx, 1);
    };
  }

  resumeSlide(): void {
    this.scenePresenter?.resume();
  }

  /** beginSlide ids in scene order — empty until segments are available. */
  get slideIds(): string[] {
    return this.slides.map((slide) => slide.id);
  }

  setSpeed(value: number): void {
    if (this.player) {
      this.player.setSpeed(value);
      return;
    }
    if (this.scenePresenter) this.scenePresenter.playback.speed = value;
  }

  restart(): void {
    if (this.player) {
      this.player.requestReset();
      return;
    }
    void this.seekToBeginning();
  }

  /**
   * Releases what this wrapper drives when nothing is showing the scene. A
   * Player stops entirely (`deactivate()` cancels its rAF). A Presenter keeps
   * the engine loop canvas-commons owns — 0.3.1 offers only `abort()`, which
   * throws away the slide the deck is parked on — so it drops the blit loop
   * and parks at its wait. Measured on the kitchen sink: an on-screen scene
   * costs ~21% of a core, a parked one ~3.7%, an engineless deck ~0.2%. The
   * residual is per parked scene and adds up across a deck.
   */
  setActive(active: boolean): void {
    if (this.isActive === active) return;
    this.isActive = active;
    if (this.player) {
      if (active) {
        this.player.activate();
      } else {
        this.player.togglePlayback(false);
        this.player.deactivate();
      }
      return;
    }
    if (!this.scenePresenter) return;
    if (active) this.startPollLoop(() => this.blitPresenterFrame());
    else this.stopPollLoop();
  }

  get active(): boolean {
    return this.isActive;
  }

  // No-ops on a slide scene, which uses seekWithinSegment/getSegments.
  togglePlayback(playing?: boolean): void {
    this.player?.togglePlayback(playing);
  }

  requestSeek(frame: number): void {
    this.player?.requestSeek(frame);
  }

  onFrameChanged(callback: (frame: number) => void): () => void {
    return this.player?.onFrameChanged.subscribe(callback) ?? (() => {});
  }

  onDurationChanged(callback: (duration: number) => void): () => void {
    return this.player?.onDurationChanged.subscribe(callback) ?? (() => {});
  }

  // Engine state, so a play/pause icon never seeds from a local boolean.
  onStateChanged(callback: (paused: boolean) => void): () => void {
    return (
      this.player?.onStateChanged.subscribe((state) => callback(state.paused)) ??
      (() => {})
    );
  }

  // The engine's seek is an async mutation that starts at once, so scrub
  // input is serialized here: the newest frame replaces the pending target,
  // and one more seek fires once the one in flight settles.
  seekWithinSegment(frame: number): void {
    if (!this.scenePresenter) return;
    this.pendingScrubFrame = frame;
    if (this.scrubSeekInFlight) return;
    void this.drainScrubSeek();
  }

  private async drainScrubSeek(): Promise<void> {
    this.scrubSeekInFlight = true;
    try {
      while (this.pendingScrubFrame !== null) {
        const target = this.pendingScrubFrame;
        this.pendingScrubFrame = null;
        if (target === this.lastScrubFrame) continue;
        this.lastScrubFrame = target;
        await this.scenePresenter?.playback.seek(target);
      }
    } finally {
      this.scrubSeekInFlight = false;
    }
  }

  async seekToBeginning(): Promise<void> {
    if (!this.scenePresenter) return;
    // The Presenter run loop is a continuous rAF loop, so this reset is
    // consumed on the next iteration. No request-shaped reset yet — the
    // fork gained requestReset() after 0.3.1; switch to it once published.
    await this.scenePresenter.playback.reset();
  }

  async seekToSlide(slideId: string): Promise<void> {
    if (!this.scenePresenter || !this.logger) return;
    const presenter = this.scenePresenter;
    const logger = this.logger;

    if (this.getCurrentSlideId() === slideId) return;

    presenter.requestSlide(slideId);
    // requestSlide() only queues the request; Presenter's loop() consumes it
    // asynchronously. Resolving on request instead of arrival is what let
    // resumeSlide() land on the still-current slide instead of the target
    // one, so this waits for the onInfoChanged dispatch that actually
    // reflects the requested slide as current.
    let announceArrival = (): void => {};
    const arrival = new Promise<void>((resolve) => {
      announceArrival = resolve;
    });
    const unsubscribe = presenter.onInfoChanged.subscribe((info) => {
      if (info.currentSlideId === slideId) announceArrival();
    }, false);

    try {
      await raceWithTimeout(arrival, logger);
    } finally {
      // raceWithTimeout can settle on its own timer or a logged error, in
      // which case the arrival this is waiting for never comes.
      unsubscribe();
    }
  }

  getCurrentSlideId(): string | null {
    if (!this.scenePresenter) return null;
    return this.scenePresenter.playback.currentScene?.slides?.getCurrent()?.id ?? null;
  }

  isWaiting(): boolean {
    if (!this.scenePresenter) return false;
    return this.scenePresenter.playback.currentScene?.slides?.isWaiting() ?? false;
  }

  onRender(callback: () => void): () => void {
    this.renderCallbacks.push(callback);
    return () => {
      const idx = this.renderCallbacks.indexOf(callback);
      if (idx >= 0) this.renderCallbacks.splice(idx, 1);
    };
  }

  // Fires once segment timings become available (after the Presenter's
  // first recalculation), and immediately if they already are by the time of
  // subscription. Callers configure <mc-slide-controls> in this callback
  // instead of reading getSegments() synchronously after initialization.
  onSegmentsAvailable(callback: (segments: Segment[]) => void): () => void {
    this.segmentsCallbacks.push(callback);
    if (this.segmentsReady) callback(this.getSegments());
    return () => {
      const idx = this.segmentsCallbacks.indexOf(callback);
      if (idx >= 0) this.segmentsCallbacks.splice(idx, 1);
    };
  }

  getSegments(): Segment[] {
    if (!this.segmentsReady) return [];
    const slides = this.slides;
    return segmentBounds(
      slides.map((slide) => slide.time),
      this.settings.fps,
      this.duration,
    ).map(({ start, end, wait }) => ({
      start,
      end,
      slideId: wait < 0 ? null : slides[wait].id,
      slideName: wait < 0 ? null : slides[wait].name,
    }));
  }

  get currentFrame(): number {
    return (
      this.player?.playback.frame ?? this.scenePresenter?.playback.frame ?? 0
    );
  }

  get totalFrames(): number {
    return (
      this.player?.playback.duration ??
      this.scenePresenter?.playback.duration ??
      0
    );
  }

  get fps(): number {
    return this.settings.fps;
  }

  get slidesAvailable(): boolean {
    return this.hasSlides;
  }

  updateColors(colors: Record<string, string>): void {
    const playback = this.player?.playback ?? this.scenePresenter?.playback;
    if (!playback) return;

    for (const scene of playback.onScenesRecalculated.current) {
      scene.variables.updateSignals(colors);
    }

    // A paused Player dispatches no render, so new signal values would sit
    // behind the frame already on the canvas. A Presenter renders every tick
    // of its own loop and needs nothing.
    this.player?.requestRender();
  }

  dispose(): void {
    this.stopPollLoop();
    this.unsubscribePlayerRender?.();
    this.unsubscribePlayerRender = null;
    this.unsubscribeSlidesChanged?.();
    this.unsubscribeSlidesChanged = null;
    this.player?.deactivate();
    this.scenePresenter?.abort();
    this.player = null;
    this.scenePresenter = null;
    this.stage = null;
    this.logger = null;
    this.canvas = null;
    this.isInitialized = false;
    this.isActive = true;
    this.hasSlides = false;
    this.shouldAutoplay = false;
    this.slides = [];
    this.duration = 0;
    this.segmentsReady = false;
    this.segmentsCallbacks = [];
    this.renderCallbacks = [];
    this.failureCallbacks = [];
    this.scrubSeekInFlight = false;
    this.pendingScrubFrame = null;
    this.lastScrubFrame = null;
    this.loggedError = null;
  }
}
