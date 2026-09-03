export interface RenderSize {
  width: number;
  height: number;
}

// A scene never renders below its own declared resolution, and never above
// twice it: the visible canvas is the Stage's buffer, so the scale is the
// only thing standing between a 3x screen and a nine-fold pixel budget.
export const MAX_RESOLUTION_SCALE = 2;
export const MAX_RENDER_PIXELS = 3840 * 2160;

// The scale that makes one scene pixel cover one device pixel across
// `displayWidth` CSS pixels, clamped to [1, MAX_RESOLUTION_SCALE] and to a
// 4K total-pixel ceiling. A scene already declared above that ceiling still
// renders at its own resolution — the scale never drops below 1.
export function computeResolutionScale(
  scene: RenderSize,
  displayWidth: number,
  devicePixelRatio: number,
): number {
  const scenePixels = scene.width * scene.height;
  if (!Number.isFinite(scenePixels) || scenePixels <= 0) return 1;
  if (!Number.isFinite(displayWidth) || displayWidth <= 0) return 1;
  if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0) return 1;

  return Math.max(
    1,
    Math.min(
      (displayWidth * devicePixelRatio) / scene.width,
      MAX_RESOLUTION_SCALE,
      Math.sqrt(MAX_RENDER_PIXELS / scenePixels),
    ),
  );
}

function currentDevicePixelRatio(): number {
  return typeof window === "undefined" ? 1 : window.devicePixelRatio;
}

export function boxResolutionScale(box: HTMLElement, scene: RenderSize): number {
  return computeResolutionScale(
    scene,
    box.getBoundingClientRect().width,
    currentDevicePixelRatio(),
  );
}

// The scale for the largest box a player can ever occupy — its own frame
// gone fullscreen, letterboxed to the scene's aspect ratio.
export function fullscreenResolutionScale(scene: RenderSize): number {
  if (typeof window === "undefined") return 1;
  const { width, height } = window.screen;
  const aspectRatio = scene.width / scene.height;
  return computeResolutionScale(
    scene,
    Math.min(width, height * aspectRatio),
    currentDevicePixelRatio(),
  );
}

// Resize storms (a drag, a fullscreen transition) settle before the scale
// moves: every change reallocates three Stage buffers and recalculates the
// scene.
const SETTLE_MS = 150;

// Reports the box's device-pixel scale whenever it changes — on layout
// (fullscreen included) and on a devicePixelRatio change from a zoom or a
// move between monitors.
export function watchBoxResolutionScale(
  box: HTMLElement,
  scene: RenderSize,
  onChange: (scale: number) => void,
): () => void {
  let current = boxResolutionScale(box, scene);
  let timer: ReturnType<typeof setTimeout> | null = null;

  const settle = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const next = boxResolutionScale(box, scene);
      if (next === current) return;
      current = next;
      onChange(next);
    }, SETTLE_MS);
  };

  const observer = new ResizeObserver(settle);
  observer.observe(box);
  const stopRatioWatch = watchDevicePixelRatio(settle);

  return () => {
    if (timer !== null) clearTimeout(timer);
    observer.disconnect();
    stopRatioWatch();
  };
}

// A resolution media query only matches one ratio, so each change re-arms
// the watch against the new one.
function watchDevicePixelRatio(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }

  let query: MediaQueryList | null = null;
  let stopped = false;

  const handle = (): void => {
    if (stopped) return;
    arm();
    onChange();
  };

  const arm = (): void => {
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener("change", handle, { once: true });
  };

  arm();

  return () => {
    stopped = true;
    query?.removeEventListener("change", handle);
    query = null;
  };
}
