import { describe, it, expect } from "vitest";
import { GenerationTracker, isStaleGeneration } from "../src/protocol";

describe("isStaleGeneration", () => {
  it("treats a lower generation as stale", () => {
    expect(isStaleGeneration(1, 3)).toBe(true);
  });

  it("treats an equal generation as not stale", () => {
    expect(isStaleGeneration(3, 3)).toBe(false);
  });

  it("treats a higher generation as not stale", () => {
    expect(isStaleGeneration(4, 3)).toBe(false);
  });
});

describe("GenerationTracker", () => {
  it("allocates monotonically increasing generations", () => {
    const tracker = new GenerationTracker();
    expect(tracker.next()).toBe(0);
    expect(tracker.next()).toBe(1);
    expect(tracker.next()).toBe(2);
  });

  it("accepts a message at or above the current generation", () => {
    const tracker = new GenerationTracker();
    tracker.next();
    tracker.next();
    expect(tracker.observe(1)).toBe(true);
    expect(tracker.current).toBe(1);
  });

  it("drops a message generation below the latest observed", () => {
    const tracker = new GenerationTracker();
    tracker.observe(5);
    expect(tracker.observe(2)).toBe(false);
    expect(tracker.current).toBe(5);
  });

  it("drops a stale compile result that finishes after a newer run started", () => {
    // Simulates the race the protocol exists to prevent: an old run's async
    // work (a Babel transform + dynamic import) finishes after a newer run
    // has already been issued.
    const tracker = new GenerationTracker();
    const oldGeneration = tracker.next();
    const newGeneration = tracker.next();
    tracker.observe(newGeneration);
    expect(tracker.observe(oldGeneration)).toBe(false);
  });
});
