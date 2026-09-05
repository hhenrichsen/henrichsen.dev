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
// Both replaced by the harness's esbuild plugin: the resolved
// @canvas-commons version this render runs against, and the compiled fence.
// @ts-expect-error virtual module, resolved at bundle time
import { ENGINE_VERSION } from "virtual:engine-version";
// @ts-expect-error virtual module, resolved at bundle time
import sceneDescription from "virtual:poster-scene";

export type PosterSpec =
  | { kind: "seconds"; value: number }
  | { kind: "fraction"; value: number };

export interface PosterRenderResult {
  dataUrl: string;
  durationFrames: number;
  fps: number;
  slides: { name: string; time: number }[];
}

declare global {
  interface Window {
    __renderPoster?: (
      spec: PosterSpec,
      width: number,
      height: number,
      fps: number,
    ) => Promise<PosterRenderResult>;
  }
}

const VERSIONS: Versions = {
  core: ENGINE_VERSION,
  two: ENGINE_VERSION,
  ui: null,
  vitePlugin: null,
};

const RENDER_TIMEOUT_MS = 20000;

function buildProject(
  scene: SceneDescription,
  name: string,
  logger: Logger,
): Project {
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
    variables: {},
  } satisfies Project;
  project.meta = new ProjectMetadata(project);
  return project;
}

window.__renderPoster = (spec, width, height, fps) => {
  return new Promise<PosterRenderResult>((resolve, reject) => {
    let settled = false;
    // Assigned once player.onRender is subscribed, below — finish() can run
    // before that (a logger error during project construction).
    let unsubscribe: (() => void) | null = null;
    const finish = (run: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      run();
    };

    const timer = setTimeout(() => {
      finish(() => reject(new Error("Timed out rendering poster frame")));
    }, RENDER_TIMEOUT_MS);

    const logger = new Logger();
    logger.onLogged.subscribe((payload: LogPayload) => {
      if (payload.level === LogLevel.Error) {
        finish(() => reject(new Error(payload.message)));
      }
    });

    const meta = sceneDescription.meta ?? createSceneMetadata();
    const project = buildProject(
      { ...sceneDescription, meta },
      "poster-scene",
      logger,
    );
    const size = new Vector2(width, height);
    const player = new Player(project, { size, fps });
    const stage = new Stage();
    stage.configure({ size });

    let targetFrame: number | null = null;
    let seekRequested = false;
    let renderCount = 0;

    unsubscribe = player.onRender.subscribe(async () => {
      if (settled) return;

      if (targetFrame === null) {
        renderCount++;
        const duration = player.playback.duration;
        // Duration may not have settled from recalculation on the very first
        // render — wait one more tick before trusting it. A genuinely
        // zero-duration scene still resolves after that, and captures frame 0
        // instead of hanging until the timeout.
        // A static scene never re-renders on its own; ask for the tick.
        if (renderCount < 2 && duration <= 0) {
          player.requestRender();
          return;
        }

        const rawTarget =
          spec.kind === "seconds"
            ? Math.round(spec.value * fps)
            : Math.round(duration * spec.value);
        targetFrame = Math.max(0, Math.min(rawTarget, duration));
      }

      if (!seekRequested) {
        seekRequested = true;
        player.requestSeek(targetFrame);
        // Seeking to the frame already shown is a no-op; force the render.
        player.requestRender();
        return;
      }

      if (player.playback.frame !== targetFrame) return;

      try {
        await stage.render(
          player.playback.currentScene,
          player.playback.previousScene,
        );
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("2d canvas context unavailable");
        ctx.drawImage(stage.finalBuffer, 0, 0);
        const dataUrl = canvas.toDataURL("image/png");
        const slides = player.playback.slides.map((slide) => ({
          name: slide.name,
          time: slide.time,
        }));
        finish(() =>
          resolve({
            dataUrl,
            durationFrames: player.playback.duration,
            fps,
            slides,
          }),
        );
      } catch (error) {
        finish(() =>
          reject(error instanceof Error ? error : new Error(String(error))),
        );
      }
    });

    player.togglePlayback(false);
  });
};
