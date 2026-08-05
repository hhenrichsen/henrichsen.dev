export interface MotionCanvasBlock {
  hash: string;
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
}

export interface PosterManifestEntry {
  src: string;
  width: number;
  height: number;
  // Reserved for a future animated (GIF/WebP) poster tier.
  animated?: string;
}

export interface PosterManifest {
  version: number;
  entries: Record<string, PosterManifestEntry>;
}
