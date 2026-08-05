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
  variables: {},
};

const VERSIONS: Versions = {
  core: "0.3.1",
  two: "0.3.1",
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
  // the remaining runtime fields (size, playback, logger, ...) before
  // instantiating the scene. onReplaced is the exception: Presenter reads
  // scene config through `description.onReplaced.current`, so the dispatcher
  // must exist up front (Player merely optional-chains a subscription to it).
  // name is likewise required on FullSceneDescription: Slides.toId() uses
  // `${scene.name}:${slideName}`, so a missing name produces "undefined:*"
  // slide ids.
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
  private hasSlides = false;
  private slides: Slide[] = [];
  private duration = 0;
  private segmentsReady = false;
  private segmentsCallbacks: Array<(segments: Segment[]) => void> = [];
  private renderCallbacks: Array<() => void> = [];
  private pollLoopId: number | null = null;
  private unsubscribePlayerRender: (() => void) | null = null;
  private unsubscribeSlidesChanged: (() => void) | null = null;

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

    this.logger = new Logger();
    this.logger.onLogged.subscribe((payload: LogPayload) => {
      if (payload.level === LogLevel.Error) {
        console.error(
          "[MotionCanvasPresenter] Runtime error:",
          payload.message,
          payload.stack ?? "",
        );
      }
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
      });
      this.player.toggleLoop(true);
      this.unsubscribePlayerRender = this.player.onRender.subscribe(() =>
        this.blitPlayerFrame(),
      );
    }

    this.isInitialized = true;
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
      this.stage.configure({
        size: new Vector2(this.settings.width, this.settings.height),
      });
    }
    try {
      await this.stage.render(
        this.player.playback.currentScene,
        this.player.playback.previousScene,
      );
      this.blitToCanvas(this.stage.finalBuffer);
    } catch (error) {
      console.error("[MotionCanvasPresenter] Render error:", error);
    }
  }

  private blitPresenterFrame(): void {
    if (!this.scenePresenter || !this.canvas) return;
    this.blitToCanvas(this.scenePresenter.stage.finalBuffer);
    for (const cb of this.renderCallbacks) {
      cb();
    }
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
      this.player.togglePlayback(true);
      return;
    }

    if (this.scenePresenter) {
      const size = new Vector2(this.settings.width, this.settings.height);
      // Presenter has no paused state to defer into; presenting begins as
      // soon as present() is called.
      void this.scenePresenter.present({
        name: "presentation",
        fps: this.settings.fps,
        slide: null,
        size,
        resolutionScale: 1,
        colorSpace: "srgb",
        background: this.settings.background,
      });
      this.startPollLoop(() => this.blitPresenterFrame());
    }
  }

  stop(): void {
    this.stopPollLoop();
    this.scenePresenter?.abort();
    if (this.player) {
      this.player.togglePlayback(false);
    }
  }

  resumeSlide(): void {
    this.scenePresenter?.resume();
  }

  async seekToBeginning(): Promise<void> {
    if (!this.scenePresenter) return;
    // The Presenter run loop is a continuous rAF loop (loop() ends by
    // re-requesting itself even when playback is finished), so playback state
    // reset here is consumed on the next iteration. The published package has
    // no request-shaped reset yet — the fork's source gained requestReset()
    // after the 0.3.1 release; switch to it once published.
    await this.scenePresenter.playback.reset();
  }

  async seekToSlide(slideId: string): Promise<void> {
    if (!this.scenePresenter || !this.logger) return;
    const presenter = this.scenePresenter;
    const logger = this.logger;

    if (this.getCurrentSlideId() === slideId) return;

    presenter.requestSlide(slideId);
    // requestSlide() only queues the request; Presenter's loop() consumes it
    // asynchronously (and consumes any queued resume() before it, in the
    // same tick). Resolving on request instead of arrival is what let
    // resumeSlide() land on the still-current slide instead of the target
    // one. Wait for the onInfoChanged dispatch that actually reflects the
    // requested slide as current.
    await raceWithTimeout(
      new Promise<void>((resolve) => {
        const unsubscribe = presenter.onInfoChanged.subscribe((info) => {
          if (info.currentSlideId === slideId) {
            unsubscribe();
            resolve();
          }
        }, false);
      }),
      logger,
    );
  }

  getSlides(): string[] {
    if (!this.scenePresenter) return [];
    return this.scenePresenter.playback.slides.map((s) => s.id);
  }

  getCurrentSlideId(): string | null {
    if (!this.scenePresenter) return null;
    return this.scenePresenter.playback.currentScene?.slides?.getCurrent()?.id ?? null;
  }

  isWaiting(): boolean {
    if (!this.scenePresenter) return false;
    return this.scenePresenter.playback.currentScene?.slides?.isWaiting() ?? false;
  }

  getCurrentSlideIndex(): number {
    if (!this.scenePresenter) return 0;
    const { frame, slides } = this.scenePresenter.playback;
    for (let i = slides.length - 1; i >= 0; i--) {
      const slideFrame = slides[i].time * this.settings.fps;
      if (frame >= slideFrame) {
        return i;
      }
    }
    return 0;
  }

  getSlideTimings(): { id: string; startFrame: number; duration: number }[] {
    if (!this.segmentsReady) return [];
    const slides = this.slides;
    const fps = this.settings.fps;
    const totalDurationFrames = this.duration;

    return slides.map((slide, i) => {
      const startFrame = Math.round(slide.time * fps);
      const nextStartFrame =
        i < slides.length - 1
          ? Math.round(slides[i + 1].time * fps)
          : totalDurationFrames;
      const durationSeconds = (nextStartFrame - startFrame) / fps;
      return {
        id: slide.id,
        startFrame,
        duration: durationSeconds,
      };
    });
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
    const fps = this.settings.fps;
    const totalDuration = this.duration;
    const segments: Segment[] = [];
    for (let i = 0; i <= slides.length; i++) {
      const start = i === 0 ? 0 : Math.round(slides[i - 1].time * fps);
      const end =
        i === slides.length ? totalDuration : Math.round(slides[i].time * fps);
      const slideId = i === 0 ? null : slides[i - 1].id;
      const slideName = i === 0 ? null : slides[i - 1].name;
      segments.push({ start, end, slideId, slideName });
    }
    return segments.filter((s) => s.end > s.start);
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

  get initialized(): boolean {
    return this.isInitialized;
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
    this.hasSlides = false;
    this.slides = [];
    this.duration = 0;
    this.segmentsReady = false;
    this.segmentsCallbacks = [];
    this.renderCallbacks = [];
  }
}
