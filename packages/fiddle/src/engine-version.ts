// Single source of truth for the pinned @canvas-commons engine version this
// package's vendor bundle and compiled fiddle code target. Mirrors
// packages/site/src/motion-canvas/engine-version.ts; the two stay in sync via
// the exact pin in each package's package.json rather than a shared import —
// this package has no dependency on the site package.
export const ENGINE_VERSION = "0.3.1";
