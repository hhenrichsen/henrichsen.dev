export interface MotionCanvasBlock {
  hash: string;
  // Registry/runtime identity — see blockId() in remark-motion-canvas.ts.
  // Callers that construct blocks by hand (fixtures, tests) may leave it
  // unset, in which case `hash` is the key.
  id?: string;
  code: string;
  lang?: string;
  title?: string;
  caption?: string;
  autoplay?: boolean;
  width?: number;
  height?: number;
  sourceFile?: string;
  hasSlides?: boolean;
  // Seconds into the scene to render as the poster frame. Falls back to 20%
  // of scene duration when unset (resolved at render time, since duration
  // isn't known statically).
  poster?: number;
  // "fiddle" blocks compile through the same poster pipeline as
  // "motion-canvas" ones, but the runtime activates an editable fiddle
  // instead of a read-only player. Defaults to "motion-canvas" wherever
  // unset (older callers, existing tests).
  kind?: "motion-canvas" | "fiddle";
}

export interface PosterManifestSlide {
  name: string;
  // Seconds into the scene, matching @canvas-commons/core's Slide.time.
  time: number;
}

export interface PosterManifestEntry {
  src: string;
  width: number;
  height: number;
  // Reserved for a future animated (GIF/WebP) poster tier.
  animated?: string;
  // Total scene length in frames, at `fps`.
  durationFrames: number;
  // The fps the poster harness rendered at (not necessarily the fps the
  // hydrated runtime plays at).
  fps: number;
  // Empty for non-slide scenes.
  slides: PosterManifestSlide[];
}

export interface PosterManifest {
  version: number;
  entries: Record<string, PosterManifestEntry>;
}
