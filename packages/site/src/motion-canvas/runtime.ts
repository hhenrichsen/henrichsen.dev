import "./slide-controls";
import "./player-controls";
import { MotionCanvasPresenter } from "./presenter";
import type { Segment } from "./presenter";
import { colorConfig } from "virtual:motion-canvas-color-config";
import type { McSlideControls } from "./slide-controls";
import type { McPlayerControls } from "./player-controls";
import { ENGINE_VERSION } from "./engine-version";

// Stamped as soon as this module loads (facade activation or eager fast
// path): a matching stamp on the next page load tells BaseLayout's boot
// script the engine chunk is already cached, so it can import and hydrate
// eagerly instead of waiting for a click.
try {
  localStorage.setItem("mc-engine", ENGINE_VERSION);
} catch {
  // Storage disabled (private browsing, etc.) — the fast path just never
  // engages; facade mode still works.
}

interface AnimationInstance {
  container: HTMLElement;
  presenter: MotionCanvasPresenter;
  controls?: McSlideControls | McPlayerControls;
  unsubscribeRender?: () => void;
}

const instances: AnimationInstance[] = [];
const MC_FRAME_ID = "motion-canvas-2d-frame";
let preservedFrame: HTMLDivElement | null = null;

function getCurrentColors(): Record<string, string> {
  const root = document.documentElement;
  const computedStyle = getComputedStyle(root);
  const colors: Record<string, string> = {};
  colorConfig.forEach(({ name, cssVar, fallback }) => {
    const value = computedStyle.getPropertyValue(cssVar).trim();
    colors[name] = value || fallback;
  });
  return colors;
}

function segmentIndexForSlide(
  slideId: string | null,
  waiting: boolean,
  segments: { slideId: string | null }[],
): number {
  if (!slideId) return 0;
  const idx = segments.findIndex((s) => s.slideId === slideId);
  if (idx < 0) return 0;
  return waiting ? Math.max(0, idx - 1) : idx;
}

function preserveMotionCanvasFrame(): void {
  preservedFrame = document.getElementById(MC_FRAME_ID) as HTMLDivElement | null;
}

function restoreMotionCanvasFrame(): void {
  if (preservedFrame && !preservedFrame.isConnected) {
    document.body.prepend(preservedFrame);
  }
  preservedFrame = null;
}

interface InitializeOptions {
  // Facade activation (a click) always starts non-slide playback, matching
  // the pre-existing click-to-play behavior. The eager fast path instead
  // wants presenter.start()'s own autoplay/prefers-reduced-motion logic to
  // decide, so it passes false here.
  forcePlay: boolean;
}

async function initializeContainer(
  container: HTMLElement,
  options: InitializeOptions,
): Promise<boolean> {
  const hash = container.dataset.motionCanvas;
  if (!hash) return false;

  const { getAnimation } = await import("virtual:motion-canvas-registry");
  const animationData = await getAnimation(hash);
  if (!animationData?.scene) return false;

  const width = animationData.width || 1920;
  const height = animationData.height || 1080;

  // The poster stays in the DOM through init and the first render: if
  // hydration or the first frame fails, the poster is still there to fall
  // back to. The caption needs no handling of its own — it lives on the
  // figure's caption line, outside the frame this swaps controls inside.
  const poster = container.querySelector<HTMLImageElement>(".mc-poster");
  // Controls live inside `.mc-frame`'s control bar, not as a direct child
  // of the figure (the figure also carries the frame div and, when set, the
  // caption line below it) — insertion has to target this, not `container`,
  // or hydrated controls render outside the bordered frame. They go BEFORE
  // the bar's fullscreen button, which the swap has to leave in place.
  const bar = container.querySelector<HTMLElement>(".mc-controlbar");
  const body = bar ?? container.querySelector<HTMLElement>(".mc-body") ?? container;
  const fullscreenButton = bar?.querySelector<HTMLElement>(".mc-frame__fullscreen") ?? null;
  const mountControls = (controls: HTMLElement): void => {
    body.insertBefore(controls, fullscreenButton);
  };
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.hidden = true;
  // The media rect (`.mc-canvas-media`) sizes and positions the canvas via
  // CSS (see global.css) — appending it there instead of directly on
  // `container` is what puts it inside the letterboxed, hatch-backed box.
  const mediaBox = container.querySelector<HTMLElement>(".mc-canvas-media");
  (mediaBox ?? container).appendChild(canvas);

  const presenter = new MotionCanvasPresenter();

  try {
    await presenter.initializeWithScene(
      animationData.scene,
      canvas,
      {
        fps: 60,
        width,
        height,
        hasSlides: animationData.hasSlides,
        autoplay: animationData.autoplay,
        variables: getCurrentColors(),
      },
      hash,
    );
  } catch (error) {
    console.error("[motion-canvas] Failed to initialize:", hash, error);
    canvas.remove();
    return false;
  }

  let revealed = false;
  const revealCanvas = (): void => {
    if (revealed) return;
    revealed = true;
    poster?.remove();
    canvas.hidden = false;
  };
  const unsubscribeReveal = presenter.onRender(() => revealCanvas());

  const instance: AnimationInstance = { container, presenter };

  if (presenter.slidesAvailable) {
    const controls = document.createElement(
      "mc-slide-controls",
    ) as McSlideControls;
    // Same classes as the static chrome (`mc-controls`), so swapping it out
    // right before insertion is a no-op visually — no overlay button, no
    // layout jump.
    container.querySelector(".mc-controls[data-mc-static]")?.remove();
    mountControls(controls);

    // hasSlides is known up front (compile-time detection), but segment
    // timings only exist after the Presenter's first recalculation, which
    // happens inside start(). The controls appear immediately; the segment
    // bar populates once onSegmentsAvailable fires.
    let segments: Segment[] = [];
    let pendingAdvance = false;

    const unsubscribeFrame = presenter.onRender(() => {
      if (pendingAdvance && presenter.isWaiting()) {
        pendingAdvance = false;
        presenter.resumeSlide();
      }

      const currentSlideId = presenter.getCurrentSlideId();
      const waiting = presenter.isWaiting();
      const activeIdx = segmentIndexForSlide(currentSlideId, waiting, segments);

      controls.setActive(activeIdx);
      controls.setWaiting(pendingAdvance ? activeIdx + 1 : -1);
      controls.setLooping(waiting && !pendingAdvance);
      controls.setSegmentProgress(presenter.currentFrame);
      controls.setTime(presenter.currentFrame, presenter.totalFrames);
    });

    const unsubscribeSegments = presenter.onSegmentsAvailable(
      (availableSegments) => {
        segments = availableSegments;
        controls.configure(
          segments.map((s) => ({
            slideName: s.slideName,
            start: s.start,
            end: s.end,
          })),
          presenter.fps,
          (targetIndex: number, currentIndex: number) => {
            const seg = segments[targetIndex];
            if (!seg) return;

            if (targetIndex === currentIndex + 1) {
              if (presenter.isWaiting()) {
                presenter.resumeSlide();
              } else if (pendingAdvance) {
                pendingAdvance = false;
                const targetSeg = segments[targetIndex];
                if (targetSeg?.slideId) {
                  presenter
                    .seekToSlide(targetSeg.slideId)
                    .then(() => {
                      presenter.resumeSlide();
                      controls.setActive(targetIndex);
                    })
                    .catch((error: unknown) => {
                      console.error(
                        "[motion-canvas] Failed to seek to slide:",
                        error,
                      );
                    });
                }
              } else {
                pendingAdvance = true;
              }
              return;
            }

            if (!seg.slideId) {
              presenter
                .seekToBeginning()
                .then(() => {
                  controls.setActive(targetIndex);
                })
                .catch((error: unknown) => {
                  console.error(
                    "[motion-canvas] Failed to seek to beginning:",
                    error,
                  );
                });
            } else {
              presenter
                .seekToSlide(seg.slideId)
                .then(() => {
                  presenter.resumeSlide();
                  controls.setActive(targetIndex);
                })
                .catch((error: unknown) => {
                  console.error(
                    "[motion-canvas] Failed to seek to slide:",
                    error,
                  );
                });
            }
          },
          (frame: number) => {
            presenter.seekWithinSegment(frame);
            controls.setSegmentProgress(frame);
          },
        );
      },
    );

    instance.controls = controls;
    instance.unsubscribeRender = () => {
      unsubscribeReveal();
      unsubscribeFrame();
      unsubscribeSegments();
    };
  } else {
    const controls = document.createElement(
      "mc-player-controls",
    ) as McPlayerControls;
    container.querySelector(".mc-controls[data-mc-static]")?.remove();
    mountControls(controls);

    controls.configure(presenter.fps, {
      onToggle: (playing) => presenter.togglePlayback(playing),
      onSeek: (frame) => presenter.requestSeek(frame),
    });

    const unsubscribeFrame = presenter.onFrameChanged((frame) => {
      controls.setFrame(frame);
    });
    const unsubscribeDuration = presenter.onDurationChanged((duration) => {
      controls.setDuration(duration);
    });
    // Play/pause icon follows engine state only, not the intent behind a
    // click — togglePlayback() still requests the change, but this event is
    // what actually flips the icon (and self-corrects after stop()).
    const unsubscribeState = presenter.onStateChanged((paused) => {
      controls.setPlaying(!paused);
    });

    instance.controls = controls;
    instance.unsubscribeRender = () => {
      unsubscribeReveal();
      unsubscribeFrame();
      unsubscribeDuration();
      unsubscribeState();
    };
  }


  try {
    await presenter.start();
  } catch (error) {
    console.error("[motion-canvas] Failed to start:", hash, error);
    unsubscribeReveal();
    instance.unsubscribeRender?.();
    instance.controls?.remove();
    canvas.remove();
    presenter.dispose();
    return false;
  }

  // Facade activation is itself the play action: a click/keypress reached
  // this point on intent, so non-slide scenes start regardless of the
  // `autoplay` meta or prefers-reduced-motion (a no-op on slide scenes,
  // which have no player). The eager fast path passes forcePlay: false and
  // instead relies on presenter.start()'s own autoplay/reduced-motion logic.
  if (options.forcePlay) {
    presenter.togglePlayback(true);
  }

  // start() resolving is itself evidence the scene is running even if
  // onRender hasn't fired yet (e.g. a paused, non-autoplay scene).
  revealCanvas();
  unsubscribeReveal();

  instances.push(instance);
  if (import.meta.env.DEV) {
    (window as unknown as { __mcInstances?: AnimationInstance[] }).__mcInstances = instances;
  }
  return true;
}

let setupDone = false;

function ensureSetup(): void {
  if (setupDone) return;
  setupDone = true;
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  document.addEventListener("astro:before-swap", () => {
    preserveMotionCanvasFrame();
    disposeAll();
  });
  document.addEventListener("astro:page-load", restoreMotionCanvasFrame);
}

// Initializes exactly one container, on user activation. Previously-activated
// containers don't survive a view-transition swap (new DOM), and they're not
// reactivated automatically — they come back as facades (static chrome +
// poster) unless the fast path (below) kicks in.
export async function activateContainer(container: HTMLElement): Promise<boolean> {
  ensureSetup();
  if (container.dataset.motionCanvasInitialized) return false;
  const success = await initializeContainer(container, { forcePlay: true });
  if (success) {
    container.dataset.motionCanvasInitialized = "true";
  }
  return success;
}

// Fast path: the engine chunk is already cached (BaseLayout's boot script
// checked the `mc-engine` localStorage stamp before importing this module),
// so every container on the page hydrates immediately with its original
// autoplay semantics instead of waiting for a click.
export function initializeAllContainers(): void {
  ensureSetup();
  const containers = document.querySelectorAll<HTMLElement>("[data-motion-canvas]");
  for (const container of containers) {
    if (container.dataset.motionCanvasInitialized) continue;
    if (container.dataset.motionCanvasActivating) continue;
    container.dataset.motionCanvasActivating = "true";
    void initializeContainer(container, { forcePlay: false }).then((success) => {
      delete container.dataset.motionCanvasActivating;
      if (success) {
        container.dataset.motionCanvasInitialized = "true";
      }
    });
  }
}

function disposeAll(): void {
  for (const instance of instances) {
    instance.unsubscribeRender?.();
    instance.presenter.dispose();
    instance.controls?.remove();
    const canvas = instance.container.querySelector("canvas");
    canvas?.remove();
    delete instance.container.dataset.motionCanvasInitialized;
  }
  instances.length = 0;
}

const themeObserver = new MutationObserver(() => {
  const colors = getCurrentColors();
  for (const instance of instances) {
    instance.presenter.updateColors(colors);
  }
});
