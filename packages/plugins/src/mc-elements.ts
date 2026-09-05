/**
 * The hydrated half of the motion-canvas control bar: the two custom
 * elements that replace the remark plugin's static chrome on activation.
 * Both are built from the same `MC_CLASS` / `MC_CONTROL` vocabulary the
 * static chrome uses, so the swap costs no layout.
 *
 * Register them with `defineMcControls(icons)`; the icons are the only
 * consumer-owned thing here, and this package ships none of its own.
 */

import {
  MC_CLASS,
  MC_CONTROL,
  MC_FIRST_SEGMENT_LABEL,
  MC_SPEEDS,
  controlMarkup,
  formatTime,
  segmentFlex,
  timeReadout,
} from "./mc-controls";
import type { McIcons } from "./mc-controls";

let icons: McIcons | undefined;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------------------
// The pointer/keyboard scrub, shared by both control rows. What differs is
// only which element a drag is over and what frame range it spans — the
// player's is one fixed track over the whole scene, the deck's is whichever
// segment is active.
// ---------------------------------------------------------------------------

export interface ScrubTarget {
  element: HTMLElement;
  /** Lowest and highest frame this target can seek to. */
  min: number;
  max: number;
  /** Frames the target's width covers. */
  span: number;
  /** Where the playhead is now, for a keyboard step. */
  current: number;
}

interface Scrubber {
  readonly dragging: boolean;
  attach(): void;
  detach(): void;
  /** Begins a drag from a pointerdown on the current target. */
  start(event: PointerEvent): void;
  /** Arrow/Home/End over the current target. Returns false if unhandled. */
  key(event: KeyboardEvent): boolean;
  release(event: PointerEvent): void;
}

function createScrubber(
  target: () => ScrubTarget | null,
  onSeek: (frame: number) => void,
  fps: () => number,
): Scrubber {
  let dragging = false;
  let pointerId: number | null = null;

  const seekFromClientX = (clientX: number): void => {
    const t = target();
    if (!t || t.span <= 0) return;
    const rect = t.element.getBoundingClientRect();
    const progress = clamp((clientX - rect.left) / rect.width, 0, 1);
    onSeek(clamp(Math.floor(t.min + progress * t.span), t.min, t.max));
  };

  const move = (event: PointerEvent): void => {
    if (!dragging || event.pointerId !== pointerId) return;
    seekFromClientX(event.clientX);
  };

  const release = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return;
    dragging = false;
    pointerId = null;
    const element = target()?.element;
    if (element?.hasPointerCapture(event.pointerId)) {
      element.releasePointerCapture(event.pointerId);
    }
  };

  return {
    get dragging() {
      return dragging;
    },
    attach() {
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", release);
      document.addEventListener("pointercancel", release);
    },
    detach() {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("pointercancel", release);
      dragging = false;
      pointerId = null;
    },
    start(event) {
      const t = target();
      if (!t) return;
      dragging = true;
      pointerId = event.pointerId;
      t.element.setPointerCapture(event.pointerId);
      seekFromClientX(event.clientX);
      event.preventDefault();
    },
    key(event) {
      const t = target();
      if (!t) return false;
      const step = event.shiftKey ? 1 : fps();
      let frame = t.current;
      switch (event.key) {
        case "ArrowRight":
        case "ArrowUp":
          frame += step;
          break;
        case "ArrowLeft":
        case "ArrowDown":
          frame -= step;
          break;
        case "Home":
          frame = t.min;
          break;
        case "End":
          frame = t.max;
          break;
        default:
          return false;
      }
      event.preventDefault();
      onSeek(clamp(frame, t.min, t.max));
      return true;
    },
    release,
  };
}

// ---------------------------------------------------------------------------
// Restart and speed: the two controls the deck's fullscreen animation overlay
// adds to the end of every control row. They ship in both control elements
// (and in the remark plugin's static chrome) so the overlay reveals them
// rather than building a second control implementation.
// ---------------------------------------------------------------------------

export interface ExtraControls {
  nodes: HTMLButtonElement[];
  /** A control with no callback behind it is dropped, not left inert. */
  configure(
    onRestart: (() => void) | null,
    onSpeed: ((speed: number) => void) | null,
  ): void;
}

export function createExtraControls(): ExtraControls {
  let restartCallback: (() => void) | null = null;
  let speedCallback: ((speed: number) => void) | null = null;
  let index = 0;

  const button = (className: string, label: string, glyph: string): HTMLButtonElement => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = `${MC_CLASS.button} ${MC_CLASS.extra} ${className}`;
    node.setAttribute("aria-label", label);
    node.innerHTML = glyph;
    return node;
  };

  const restart = button(
    MC_CLASS.restart,
    MC_CONTROL.restart.label,
    controlMarkup("restart", icons),
  );
  const speed = button(MC_CLASS.speed, MC_CONTROL.speed.label, MC_CONTROL.speed.glyph);

  restart.addEventListener("click", () => restartCallback?.());
  speed.addEventListener("click", () => {
    index = (index + 1) % MC_SPEEDS.length;
    speed.textContent = `${MC_SPEEDS[index]}×`;
    speedCallback?.(MC_SPEEDS[index]);
  });

  return {
    nodes: [restart, speed],
    configure(onRestart, onSpeed) {
      restartCallback = onRestart;
      speedCallback = onSpeed;
      if (!onRestart) restart.remove();
      if (!onSpeed) speed.remove();
    },
  };
}

// ---------------------------------------------------------------------------
// The player row: one scrub track over the whole scene.
// ---------------------------------------------------------------------------

export interface PlayerControlsCallbacks {
  onToggle: (playing: boolean) => void;
  onSeek: (frame: number) => void;
  onRestart?: () => void;
  /** Omitted where the player cannot change speed (the fiddle harness). */
  onSpeed?: (speed: number) => void;
}

export class McPlayerControls extends HTMLElement {
  private playBtn!: HTMLButtonElement;
  private track!: HTMLDivElement;
  private fill!: HTMLDivElement;
  private timeLabel!: HTMLSpanElement;
  private extras: ExtraControls | null = null;

  private callbacks: PlayerControlsCallbacks | null = null;
  private fps = 30;
  private duration = 0;
  private currentFrame = 0;
  private playing = false;

  private readonly scrubber = createScrubber(
    () =>
      this.track
        ? {
            element: this.track,
            min: 0,
            max: this.duration,
            span: this.duration,
            current: this.currentFrame,
          }
        : null,
    (frame) => this.callbacks?.onSeek(frame),
    () => this.fps,
  );

  connectedCallback(): void {
    this.className = `${MC_CLASS.controls} mc-player-controls`;

    const playBtn = document.createElement("button");
    playBtn.className = `${MC_CLASS.button} ${MC_CLASS.play}`;
    playBtn.setAttribute("aria-label", MC_CONTROL.play.label);
    playBtn.innerHTML = controlMarkup("play", icons);
    playBtn.addEventListener("click", () => {
      // The icon only ever reflects onStateChanged; clicking just requests
      // the opposite of the current (engine-driven) state.
      this.callbacks?.onToggle(!this.playing);
    });

    const wrapper = document.createElement("div");
    wrapper.className = MC_CLASS.scrubWrapper;

    const track = document.createElement("div");
    track.className = MC_CLASS.scrubTrack;
    track.tabIndex = 0;
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", MC_CONTROL.seek.label);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "0");
    track.setAttribute("aria-valuenow", "0");

    const fill = document.createElement("div");
    fill.className = MC_CLASS.scrubFill;
    track.appendChild(fill);

    track.addEventListener("pointerdown", (event) => this.scrubber.start(event));
    track.addEventListener("lostpointercapture", (event) => this.scrubber.release(event));
    track.addEventListener("keydown", (event) => this.scrubber.key(event));

    wrapper.appendChild(track);

    const timeLabel = document.createElement("span");
    timeLabel.className = MC_CLASS.time;
    timeLabel.textContent = timeReadout(0, 0, 1);

    this.appendChild(playBtn);
    this.appendChild(wrapper);
    this.appendChild(timeLabel);
    this.extras = createExtraControls();
    this.append(...this.extras.nodes);

    this.playBtn = playBtn;
    this.track = track;
    this.fill = fill;
    this.timeLabel = timeLabel;

    this.scrubber.attach();
  }

  disconnectedCallback(): void {
    this.scrubber.detach();
  }

  configure(fps: number, callbacks: PlayerControlsCallbacks): void {
    this.fps = fps;
    this.callbacks = callbacks;
    this.extras?.configure(callbacks.onRestart ?? null, callbacks.onSpeed ?? null);
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    const control = playing ? MC_CONTROL.pause : MC_CONTROL.play;
    this.playBtn.innerHTML = controlMarkup(playing ? "pause" : "play", icons);
    this.playBtn.setAttribute("aria-label", control.label);
  }

  setDuration(durationFrames: number): void {
    this.duration = durationFrames;
    this.track.setAttribute("aria-valuemax", String(durationFrames));
    this.updateTimeLabel();
  }

  setFrame(frame: number): void {
    this.currentFrame = frame;
    this.track.setAttribute("aria-valuenow", String(frame));
    this.track.setAttribute("aria-valuetext", formatTime(frame / this.fps));
    const progress = this.duration > 0 ? clamp(frame / this.duration, 0, 1) : 0;
    this.fill.style.transform = `scaleX(${progress})`;
    this.updateTimeLabel();
  }

  private updateTimeLabel(): void {
    this.timeLabel.textContent = timeReadout(this.currentFrame, this.duration, this.fps);
  }
}

// ---------------------------------------------------------------------------
// The deck row: one scrub target per segment, and only the active one scrubs.
// ---------------------------------------------------------------------------

export interface SlideExtraCallbacks {
  onRestart: () => void;
  onSpeed: (speed: number) => void;
}

export interface SegmentInfo {
  slideName: string | null;
  start: number;
  end: number;
}

export class McSlideControls extends HTMLElement {
  private prevBtn!: HTMLButtonElement;
  private nextBtn!: HTMLButtonElement;
  private progressBar!: HTMLDivElement;
  private progressWrapper!: HTMLDivElement;
  private timeLabel!: HTMLSpanElement;
  private segmentElements: HTMLDivElement[] = [];
  private segmentFills: HTMLDivElement[] = [];
  private segments: SegmentInfo[] = [];
  private activeIndex = 0;
  private waitingIndex = -1;
  private labelRow: HTMLDivElement | null = null;
  private extras: ExtraControls | null = null;
  private fps = 30;
  private onNavigateCallback:
    | ((targetIndex: number, currentIndex: number) => void)
    | null = null;
  private onScrubCallback: ((frame: number) => void) | null = null;

  private readonly scrubber = createScrubber(
    () => {
      const seg = this.segments[this.activeIndex];
      const element = this.segmentElements[this.activeIndex];
      if (!seg || !element) return null;
      return {
        element,
        min: seg.start,
        max: seg.end - 1,
        span: seg.end - seg.start,
        current: Number(element.getAttribute("aria-valuenow") ?? seg.start),
      };
    },
    (frame) => this.onScrubCallback?.(frame),
    () => this.fps,
  );

  connectedCallback(): void {
    this.className = MC_CLASS.controls;

    const prev = document.createElement("button");
    prev.className = MC_CLASS.button;
    prev.setAttribute("aria-label", MC_CONTROL.previous.label);
    prev.disabled = true;
    prev.innerHTML = controlMarkup("previous", icons);

    const progressBar = document.createElement("div");
    progressBar.className = MC_CLASS.progressBar;

    const progressWrapper = document.createElement("div");
    progressWrapper.className = MC_CLASS.progressWrapper;
    progressWrapper.appendChild(progressBar);

    const next = document.createElement("button");
    next.className = MC_CLASS.button;
    next.setAttribute("aria-label", MC_CONTROL.next.label);
    next.innerHTML = controlMarkup("next", icons);

    const timeLabel = document.createElement("span");
    timeLabel.className = MC_CLASS.time;
    timeLabel.textContent = timeReadout(0, 0, 1);

    this.appendChild(prev);
    this.appendChild(progressWrapper);
    this.appendChild(next);
    this.appendChild(timeLabel);
    this.extras = createExtraControls();
    this.append(...this.extras.nodes);

    this.prevBtn = prev;
    this.nextBtn = next;
    this.progressBar = progressBar;
    this.progressWrapper = progressWrapper;
    this.timeLabel = timeLabel;

    this.prevBtn.addEventListener("click", () => {
      if (this.activeIndex > 0) {
        this.onNavigateCallback?.(this.activeIndex - 1, this.activeIndex);
      }
    });

    this.nextBtn.addEventListener("click", () => {
      if (this.activeIndex < this.segmentElements.length - 1) {
        this.onNavigateCallback?.(this.activeIndex + 1, this.activeIndex);
      }
    });

    this.scrubber.attach();
  }

  disconnectedCallback(): void {
    this.scrubber.detach();
  }

  configure(
    segments: SegmentInfo[],
    fps: number,
    onNavigate: (targetIndex: number, currentIndex: number) => void,
    onScrub: (frame: number) => void,
    extras: SlideExtraCallbacks,
  ): void {
    this.onNavigateCallback = onNavigate;
    this.onScrubCallback = onScrub;
    this.extras?.configure(extras.onRestart, extras.onSpeed);
    this.segments = segments;
    this.fps = fps;
    this.segmentElements = [];
    this.segmentFills = [];
    this.progressBar.innerHTML = "";

    for (let i = 0; i < segments.length; i++) {
      const segDiv = document.createElement("div");
      segDiv.className = MC_CLASS.segment;
      const seg = segments[i];
      const name = seg.slideName;
      if (name) {
        segDiv.title = name;
      }
      segDiv.style.flex = segmentFlex(seg);

      const railDiv = document.createElement("div");
      railDiv.className = MC_CLASS.segmentRail;

      const fillDiv = document.createElement("div");
      fillDiv.className = MC_CLASS.segmentFill;
      railDiv.appendChild(fillDiv);
      segDiv.appendChild(railDiv);

      segDiv.addEventListener("click", () => {
        // Dragging fires a click on release; the active segment's clicks are
        // intra-segment scrub territory, handled by pointerdown below.
        if (this.scrubber.dragging || i === this.activeIndex) return;
        onNavigate(i, this.activeIndex);
      });
      segDiv.addEventListener("pointerdown", (event) => {
        if (i !== this.activeIndex) return;
        this.scrubber.start(event);
      });
      segDiv.addEventListener("lostpointercapture", (event) => this.scrubber.release(event));
      segDiv.addEventListener("keydown", (event) => {
        if (i !== this.activeIndex) return;
        this.scrubber.key(event);
      });

      this.progressBar.appendChild(segDiv);
      this.segmentElements.push(segDiv);
      this.segmentFills.push(fillDiv);
    }

    if (this.labelRow) {
      this.labelRow.remove();
      this.labelRow = null;
    }

    const hasLabels = segments.some((s) => s.slideName !== null);
    if (hasLabels) {
      this.labelRow = document.createElement("div");
      this.labelRow.className = MC_CLASS.labelRow;

      for (const [index, seg] of segments.entries()) {
        const label = document.createElement("span");
        label.className = MC_CLASS.segmentLabel;
        label.style.flex = segmentFlex(seg);
        label.textContent = seg.slideName ?? "";
        if (index === 0) {
          label.textContent = MC_FIRST_SEGMENT_LABEL;
        } else if (seg.slideName) {
          label.title = seg.slideName;
        }
        this.labelRow.appendChild(label);
      }

      this.progressWrapper.appendChild(this.labelRow);
    }

    this.setActive(0);
  }

  setActive(index: number): void {
    if (
      index === this.activeIndex &&
      this.segmentElements[index]?.classList.contains(MC_CLASS.segmentActive)
    ) {
      return;
    }

    this.activeIndex = index;

    for (let i = 0; i < this.segmentElements.length; i++) {
      const el = this.segmentElements[i];
      const isActive = i === index;
      el.classList.toggle(MC_CLASS.segmentActive, isActive);

      if (!isActive) el.classList.remove("mc-segment-looping");

      if (isActive) {
        const seg = this.segments[i];
        el.tabIndex = 0;
        el.setAttribute("role", "slider");
        el.setAttribute("aria-label", seg?.slideName ?? "Segment progress");
        el.setAttribute("aria-valuemin", String(seg?.start ?? 0));
        el.setAttribute("aria-valuemax", String((seg?.end ?? 1) - 1));
        el.setAttribute("aria-valuenow", String(seg?.start ?? 0));
        el.setAttribute(
          "aria-valuetext",
          formatTime((seg?.start ?? 0) / this.fps),
        );
      } else {
        el.removeAttribute("tabindex");
        el.removeAttribute("role");
        el.removeAttribute("aria-label");
        el.removeAttribute("aria-valuemin");
        el.removeAttribute("aria-valuemax");
        el.removeAttribute("aria-valuenow");
        el.removeAttribute("aria-valuetext");
      }
    }

    this.prevBtn.disabled = index <= 0;
    this.nextBtn.disabled = index >= this.segmentElements.length - 1;
  }

  /** Marks the active segment as holding at a beginSlide gate (scene looping). */
  setLooping(looping: boolean): void {
    const el = this.segmentElements[this.activeIndex];
    el?.classList.toggle("mc-segment-looping", looping);
  }

  // Normalizes every segment's fill each call, not just the active one:
  // frames polled from the presenter's per-frame onRender callback drive
  // this unconditionally, so segments before the active one read 100%,
  // segments after read 0%, and backward navigation (a segment jump back,
  // or a seek that lands earlier) self-corrects without extra bookkeeping.
  setSegmentProgress(frame: number): void {
    for (let i = 0; i < this.segments.length; i++) {
      const seg = this.segments[i];
      const fillEl = this.segmentFills[i];
      if (!seg || !fillEl) continue;

      let progress: number;
      if (i < this.activeIndex) {
        progress = 1;
      } else if (i > this.activeIndex) {
        progress = 0;
      } else {
        const span = seg.end - seg.start;
        progress = span > 0 ? clamp((frame - seg.start) / span, 0, 1) : 0;
      }
      fillEl.style.transform = `scaleX(${progress})`;
    }

    const segEl = this.segmentElements[this.activeIndex];
    if (segEl) {
      segEl.setAttribute("aria-valuenow", String(Math.round(frame)));
      segEl.setAttribute("aria-valuetext", formatTime(frame / this.fps));
    }
  }

  /** Elapsed/total readout, clamped to the active segment's range since the
   *  raw playback frame keeps incrementing while held at a beginSlide gate. */
  setTime(currentFrame: number, totalFrames: number): void {
    const seg = this.segments[this.activeIndex];
    const shown = seg
      ? Math.min(Math.max(currentFrame, seg.start), seg.end)
      : Math.min(currentFrame, totalFrames);
    this.timeLabel.textContent = timeReadout(shown, totalFrames, this.fps);
  }

  setWaiting(index: number): void {
    if (index === this.waitingIndex) return;

    if (
      this.waitingIndex >= 0 &&
      this.waitingIndex < this.segmentElements.length
    ) {
      this.segmentElements[this.waitingIndex].classList.remove(
        "mc-segment-waiting",
      );
    }

    this.waitingIndex = index;

    if (index >= 0 && index < this.segmentElements.length) {
      this.segmentElements[index].classList.add("mc-segment-waiting");
    }
  }
}

/**
 * Registers both control elements with the consumer's icons. Idempotent —
 * the site imports it from more than one entry point.
 */
export function defineMcControls(consumerIcons?: McIcons): void {
  icons = consumerIcons;
  if (!customElements.get("mc-player-controls")) {
    customElements.define("mc-player-controls", McPlayerControls);
  }
  if (!customElements.get("mc-slide-controls")) {
    customElements.define("mc-slide-controls", McSlideControls);
  }
}
