/** The contract between Sentry.astro's inline snippet and the lazy chunk. */
export interface SentryQueue {
  dsn: string;
  release: string;
  environment: string;
  events: unknown[];
  capture: (error: unknown) => void;
  load?: () => void;
}

declare global {
  interface Window {
    __sentry?: SentryQueue;
  }
}
