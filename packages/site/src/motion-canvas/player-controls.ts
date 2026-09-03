import {
  MC_CLASS,
  MC_CONTROL,
  formatTime,
  timeReadout,
  controlMarkup,
} from "@henrichsen.dev/plugins/mc-controls";
import { MC_ICONS } from "../icons/controls";
import { createExtraControls, type ExtraControls } from "./extra-controls";

export interface PlayerControlsCallbacks {
  onToggle: (playing: boolean) => void;
  onSeek: (frame: number) => void;
  onRestart?: () => void;
  /** Omitted where the player cannot change speed (the fiddle harness). */
  onSpeed?: (speed: number) => void;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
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
  private isDragging = false;
  private activePointerId: number | null = null;

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.isDragging || event.pointerId !== this.activePointerId) return;
    this.seekFromClientX(event.clientX);
  };

  private readonly endDrag = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.isDragging = false;
    this.activePointerId = null;
    if (this.track.hasPointerCapture(event.pointerId)) {
      this.track.releasePointerCapture(event.pointerId);
    }
  };

  connectedCallback(): void {
    this.className = `${MC_CLASS.controls} mc-player-controls`;

    const playBtn = document.createElement("button");
    playBtn.className = `${MC_CLASS.button} ${MC_CLASS.play}`;
    playBtn.setAttribute("aria-label", MC_CONTROL.play.label);
    playBtn.innerHTML = controlMarkup("play", MC_ICONS);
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

    track.addEventListener("pointerdown", (event) => {
      this.isDragging = true;
      this.activePointerId = event.pointerId;
      track.setPointerCapture(event.pointerId);
      this.seekFromClientX(event.clientX);
      event.preventDefault();
    });
    track.addEventListener("lostpointercapture", this.endDrag);
    track.addEventListener("keydown", (event) => {
      const step = event.shiftKey ? 1 : this.fps;
      let frame = this.currentFrame;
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
          frame = 0;
          break;
        case "End":
          frame = this.duration;
          break;
        default:
          return;
      }
      event.preventDefault();
      frame = Math.min(this.duration, Math.max(0, frame));
      this.callbacks?.onSeek(frame);
    });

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

    document.addEventListener("pointermove", this.handlePointerMove);
    document.addEventListener("pointerup", this.endDrag);
    document.addEventListener("pointercancel", this.endDrag);
  }

  disconnectedCallback(): void {
    document.removeEventListener("pointermove", this.handlePointerMove);
    document.removeEventListener("pointerup", this.endDrag);
    document.removeEventListener("pointercancel", this.endDrag);
    this.isDragging = false;
    this.activePointerId = null;
  }

  configure(fps: number, callbacks: PlayerControlsCallbacks): void {
    this.fps = fps;
    this.callbacks = callbacks;
    this.extras?.configure(callbacks.onRestart ?? null, callbacks.onSpeed ?? null);
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    const control = playing ? MC_CONTROL.pause : MC_CONTROL.play;
    this.playBtn.innerHTML = controlMarkup(playing ? "pause" : "play", MC_ICONS);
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
    const progress = this.duration > 0 ? clamp01(frame / this.duration) : 0;
    this.fill.style.transform = `scaleX(${progress})`;
    this.updateTimeLabel();
  }

  private updateTimeLabel(): void {
    this.timeLabel.textContent = timeReadout(this.currentFrame, this.duration, this.fps);
  }

  private seekFromClientX(clientX: number): void {
    if (this.duration <= 0) return;
    const rect = this.track.getBoundingClientRect();
    const progress = clamp01((clientX - rect.left) / rect.width);
    const frame = Math.floor(progress * this.duration);
    this.callbacks?.onSeek(frame);
  }
}

customElements.define("mc-player-controls", McPlayerControls);
