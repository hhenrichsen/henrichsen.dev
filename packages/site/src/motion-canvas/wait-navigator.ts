/**
 * Parks a slide scene at the wait the deck asked for.
 *
 * A seek is asynchronous, so the engine's current wait is not what the deck
 * wants — it is what the deck wanted one request ago. This holds the asked-for
 * wait, supersedes a seek still in flight, and re-seeks when one settles
 * somewhere else, so a reversal faster than the engine can follow still lands
 * where the rail says.
 */

export interface WaitScene {
  /** beginSlide ids in scene order; empty until the engine has recalculated. */
  readonly waitIds: string[];
  /** The wait the scene sits at, or the one it is playing towards. */
  waitIndex(): number;
  currentId(): string | null;
  seek(id: string): Promise<void>;
  /** Plays on to the next wait, rather than seeking to it. */
  advance(): void;
  cancelAdvance(): void;
  reducedMotion(): boolean;
}

export interface WaitNavigator {
  goTo(target: number): void;
  /** Replays a request made before the scene had any waits to seek against. */
  ready(): void;
}

export function createWaitNavigator(scene: WaitScene): WaitNavigator {
  let pending: number | null = null;
  let desired: number | null = null;
  let token = 0;

  // A seek runs the scene forward without playing it, which is both the
  // backward step and the whole of the reduced-motion path.
  const seekTo = (want: number): void => {
    const mine = ++token;
    scene.cancelAdvance();
    void scene
      .seek(scene.waitIds[want]!)
      .catch((error: unknown) => {
        console.error("[motion-canvas] Failed to seek to slide:", error);
      })
      .finally(() => {
        if (mine !== token || desired === null) return;
        const targetId = scene.waitIds[desired];
        if (targetId && scene.currentId() !== targetId) seekTo(desired);
        else desired = null;
      });
  };

  const goTo = (target: number): void => {
    const ids = scene.waitIds;
    if (ids.length === 0) {
      pending = target;
      return;
    }
    const want = Math.min(Math.max(target, 0), ids.length - 1);
    if (desired !== null) {
      if (want === desired) return;
      desired = want;
      seekTo(want);
      return;
    }
    const at = scene.waitIndex();
    if (want === at) return;
    if (want === at + 1 && !scene.reducedMotion()) {
      scene.advance();
      return;
    }
    desired = want;
    seekTo(want);
  };

  return {
    goTo,
    ready(): void {
      if (pending === null) return;
      const target = pending;
      pending = null;
      goTo(target);
    },
  };
}
