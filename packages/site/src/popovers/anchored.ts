// The parts the footnote card and the garden hover card agree on: when a
// hover counts as intent, and where a box anchored under a marker sits so it
// stays inside its column.

export const HOVER_QUERY = "(hover: hover) and (pointer: fine)";
export const HOVER_OPEN_MS = 140;
export const HOVER_CLOSE_MS = 280;

export interface AnchoredBoxInput {
  /** The element the box points at. */
  anchor: DOMRect;
  /** Bounds the box is kept inside. */
  container: DOMRect;
  maxWidth: number;
  /** Gap between the anchor's bottom and the box's top. */
  offset: number;
}

/** Viewport coordinates for a box set under `anchor`, clamped to `container`. */
export function anchoredBox({ anchor, container, maxWidth, offset }: AnchoredBoxInput): {
  left: number;
  top: number;
  width: number;
} {
  const width = Math.min(maxWidth, container.width);
  const center = anchor.left + anchor.width / 2;
  return {
    width,
    left: Math.max(container.left, Math.min(center - width / 2, container.right - width)),
    top: anchor.bottom + offset,
  };
}
