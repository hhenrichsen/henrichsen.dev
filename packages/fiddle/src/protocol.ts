// Message shapes shared by the host (parent document) and the harness
// (sandboxed iframe). Handshake: the harness posts `ready` to the parent: the
// host validates `event.source === iframe.contentWindow`, then transfers one
// MessagePort into the iframe and drops its global message listener — every
// later message flows over that port. `run`/`play`/`pause`/`seek` all carry
// the current generation; the harness's `state`/`frame`/`duration`/`error`/
// `console` replies echo it back, so either side can drop a stale message.
// `configure` carries no generation: it's static per-fiddle setup (the
// fence's declared render size), sent once before the first `run` — port
// message order guarantees it lands first.

export type ConsoleLevel = "log" | "info" | "warn" | "error" | "debug";
export type ErrorKind = "compile" | "runtime";

export type HostToHarnessMessage =
  | { type: "configure"; width: number; height: number }
  | { type: "run"; generation: number; code: string }
  | { type: "play"; generation: number }
  | { type: "pause"; generation: number }
  | { type: "seek"; generation: number; frame: number };

export type HarnessToHostMessage =
  | { type: "ready" }
  | { type: "state"; generation: number; paused: boolean }
  | { type: "frame"; generation: number; frame: number }
  | { type: "duration"; generation: number; duration: number }
  | {
      type: "error";
      generation: number;
      kind: ErrorKind;
      message: string;
      stack?: string;
    }
  | {
      type: "console";
      generation: number;
      level: ConsoleLevel;
      args: string[];
    };

export function isStaleGeneration(
  candidateGeneration: number,
  latestKnownGeneration: number,
): boolean {
  return candidateGeneration < latestKnownGeneration;
}

// Tracks the highest generation number seen so far on one side of the
// protocol. `next()` allocates a new outgoing generation (host issuing a
// `run`); `observe()` reports whether an incoming message's generation is
// still current, recording it if so. Both operations share one monotonic
// counter, since an issued generation is by definition the latest one known.
export class GenerationTracker {
  private latest = -1;

  next(): number {
    this.latest += 1;
    return this.latest;
  }

  observe(generation: number): boolean {
    if (isStaleGeneration(generation, this.latest)) return false;
    this.latest = generation;
    return true;
  }

  get current(): number {
    return this.latest;
  }
}
