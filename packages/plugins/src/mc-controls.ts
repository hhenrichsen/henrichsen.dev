/**
 * The one description of a motion-canvas control row: its class names,
 * labels, glyphs, time readout and segment maths. The remark plugin builds
 * static chrome from these, and the site's control elements build the
 * hydrated row from the same values, so activation can swap one for the
 * other with nothing to drift.
 *
 * Browser-safe: values and pure functions only, no DOM and no node built-ins.
 */

export const MC_CLASS = {
  controls: "mc-controls",
  button: "mc-ctrl-btn",
  extra: "mc-ctrl-extra",
  play: "mc-play-btn",
  restart: "mc-restart-btn",
  speed: "mc-speed-btn",
  time: "mc-time",
  scrubWrapper: "mc-scrub-wrapper",
  scrubTrack: "mc-scrub-track",
  scrubFill: "mc-scrub-fill",
  progressWrapper: "mc-progress-wrapper",
  progressBar: "mc-progress-bar",
  segment: "mc-segment",
  segmentActive: "mc-segment-active",
  segmentRail: "mc-segment-rail",
  segmentFill: "mc-segment-fill",
  segmentLabel: "mc-segment-label",
  labelRow: "mc-label-row",
} as const;

export const MC_CONTROL = {
  play: { label: "Play", glyph: "▶" },
  pause: { label: "Pause", glyph: "⏸" },
  previous: { label: "Previous slide", glyph: "«" },
  next: { label: "Next slide", glyph: "»" },
  restart: { label: "Restart", glyph: "↺" },
  fullscreen: { label: "Fullscreen", glyph: "⛶" },
  /** A readout of the current speed, not a glyph — it stays typographic. */
  speed: { label: "Playback speed", glyph: "1×" },
  seek: { label: "Seek" },
} as const;

/** The controls a picture can stand for. Speed and seek are not among them. */
export type McGlyphControl =
  | "play"
  | "pause"
  | "previous"
  | "next"
  | "restart"
  | "fullscreen";

/**
 * Icon markup per control. The site owns the icons and hands them in here;
 * this package bundles none of them and falls back to the text glyph.
 */
export type McIcons = Partial<Record<McGlyphControl, string>>;

/** What a control shows: the injected icon, or its text glyph. */
export function controlMarkup(name: McGlyphControl, icons?: McIcons): string {
  return icons?.[name] ?? MC_CONTROL[name].glyph;
}

/** The label the run before the first `beginSlide()` carries. */
export const MC_FIRST_SEGMENT_LABEL = "Start";

/** Speeds the speed button cycles, in the order it cycles them. */
export const MC_SPEEDS: readonly number[] = [1, 1.5, 2, 0.5];

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/** `0:00 / 1:23` — the readout every control row carries. */
export function timeReadout(frame: number, durationFrames: number, fps: number): string {
  return `${formatTime(frame / fps)} / ${formatTime(durationFrames / fps)}`;
}

export interface McSegmentBounds {
  start: number;
  end: number;
  /** The wait this segment follows, or -1 for the run before the first. */
  wait: number;
}

/**
 * A beginSlide scene's segments in frames: the run before the first wait,
 * then one per wait, cut at `Math.round(time * fps)`. An empty run — a scene
 * whose first wait sits at time 0 — is dropped.
 */
export function segmentBounds(
  waitTimes: readonly number[],
  fps: number,
  durationFrames: number,
): McSegmentBounds[] {
  const bounds: McSegmentBounds[] = [];
  for (let i = 0; i <= waitTimes.length; i++) {
    bounds.push({
      start: i === 0 ? 0 : Math.round(waitTimes[i - 1]! * fps),
      end: i === waitTimes.length ? durationFrames : Math.round(waitTimes[i]! * fps),
      wait: i - 1,
    });
  }
  return bounds.filter((segment) => segment.end > segment.start);
}

/** Duration-weighted flex, so a segment takes its share of the row's width. */
export function segmentFlex(segment: { start: number; end: number }): string {
  return `${Math.max(1, segment.end - segment.start)} 1 0`;
}
