import { captureException, init } from "@sentry/browser";
import type { SentryQueue } from "./queue";

// GlobalHandlers would double-report every error the inline snippet already
// forwards; BrowserSession sends a session envelope on init, which a static
// site loading the SDK only after a failure has nothing to say about.
const DROPPED_INTEGRATIONS = new Set(["GlobalHandlers", "BrowserSession"]);

export function start(queue: SentryQueue): void {
  init({
    dsn: queue.dsn,
    release: queue.release,
    environment: queue.environment,
    sendDefaultPii: true,
    tracesSampleRate: 0,
    integrations: (defaults) =>
      defaults.filter((integration) => !DROPPED_INTEGRATIONS.has(integration.name)),
  });

  queue.capture = (error) => captureException(error);
  queue.load = () => {};
  for (const error of queue.events.splice(0)) captureException(error);
}
