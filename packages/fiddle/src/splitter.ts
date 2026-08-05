export interface FiddleSplitterOptions {
  // The split layout root: setPercent writes the --fiddle-split custom
  // property here, which the site's CSS reads (flex-basis on the code
  // pane). Its computed flexDirection is also read at interaction time to
  // pick an axis — the site stacks the panes into a column below ~720px.
  container: HTMLElement;
  // The draggable handle, already in the DOM between the two panes.
  divider: HTMLElement;
  min?: number;
  max?: number;
  initial?: number;
}

export interface FiddleSplitter {
  reset(): void;
  destroy(): void;
}

export type SplitOrientation = "row" | "column";

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const DEFAULT_MIN = 20;
const DEFAULT_MAX = 80;
const DEFAULT_PERCENT = 50;
const KEYBOARD_STEP = 5;

export function clampPercent(pct: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, pct));
}

// Pure so it's unit-testable without a DOM: takes the orientation and rect
// as plain values rather than reading them off `container` itself.
export function percentFromPoint(
  orientation: SplitOrientation,
  point: { x: number; y: number },
  rect: Rect,
  fallback: number,
): number {
  if (orientation === "column") {
    if (rect.height === 0) return fallback;
    return ((point.y - rect.top) / rect.height) * 100;
  }
  if (rect.width === 0) return fallback;
  return ((point.x - rect.left) / rect.width) * 100;
}

// Maps a keyboard event's key to a signed nudge, or null if the key isn't
// one of this orientation's nudge keys (Home/End are handled by the caller —
// they mean the same thing, min/max, in both orientations).
export function keyToStep(
  key: string,
  orientation: SplitOrientation,
  step: number,
): number | null {
  const decreaseKey = orientation === "column" ? "ArrowUp" : "ArrowLeft";
  const increaseKey = orientation === "column" ? "ArrowDown" : "ArrowRight";
  if (key === decreaseKey) return -step;
  if (key === increaseKey) return step;
  return null;
}

export function createFiddleSplitter(options: FiddleSplitterOptions): FiddleSplitter {
  const { container, divider } = options;
  const min = options.min ?? DEFAULT_MIN;
  const max = options.max ?? DEFAULT_MAX;
  const initial = clampPercent(options.initial ?? DEFAULT_PERCENT, min, max);

  function orientation(): SplitOrientation {
    return getComputedStyle(container).flexDirection === "column" ? "column" : "row";
  }

  function currentPercent(): number {
    const parsed = parseFloat(container.style.getPropertyValue("--fiddle-split"));
    return Number.isFinite(parsed) ? parsed : initial;
  }

  function setPercent(pct: number): void {
    const clamped = clampPercent(pct, min, max);
    container.style.setProperty("--fiddle-split", `${clamped}%`);
    divider.setAttribute("aria-valuenow", String(Math.round(clamped)));
    divider.setAttribute("aria-orientation", orientation());
  }

  let dragging = false;

  function handlePointerDown(event: PointerEvent): void {
    dragging = true;
    divider.setPointerCapture(event.pointerId);
    divider.focus();
    event.preventDefault();
  }

  function handlePointerMove(event: PointerEvent): void {
    if (!dragging) return;
    const box = container.getBoundingClientRect();
    setPercent(
      percentFromPoint(
        orientation(),
        { x: event.clientX, y: event.clientY },
        box,
        currentPercent(),
      ),
    );
  }

  function handlePointerUp(event: PointerEvent): void {
    if (!dragging) return;
    dragging = false;
    divider.releasePointerCapture(event.pointerId);
  }

  function handleDoubleClick(): void {
    setPercent(DEFAULT_PERCENT);
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === "Home") {
      setPercent(min);
    } else if (event.key === "End") {
      setPercent(max);
    } else {
      const delta = keyToStep(event.key, orientation(), KEYBOARD_STEP);
      if (delta === null) return;
      setPercent(currentPercent() + delta);
    }
    event.preventDefault();
  }

  divider.tabIndex = 0;
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-valuemin", String(min));
  divider.setAttribute("aria-valuemax", String(max));
  setPercent(initial);

  divider.addEventListener("pointerdown", handlePointerDown);
  divider.addEventListener("pointermove", handlePointerMove);
  divider.addEventListener("pointerup", handlePointerUp);
  divider.addEventListener("dblclick", handleDoubleClick);
  divider.addEventListener("keydown", handleKeyDown);

  return {
    reset(): void {
      setPercent(DEFAULT_PERCENT);
    },
    destroy(): void {
      divider.removeEventListener("pointerdown", handlePointerDown);
      divider.removeEventListener("pointermove", handlePointerMove);
      divider.removeEventListener("pointerup", handlePointerUp);
      divider.removeEventListener("dblclick", handleDoubleClick);
      divider.removeEventListener("keydown", handleKeyDown);
    },
  };
}
