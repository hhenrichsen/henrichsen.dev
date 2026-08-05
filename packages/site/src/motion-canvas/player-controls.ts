export interface PlayerControlsCallbacks {
  onToggle: (playing: boolean) => void;
  onSeek: (frame: number) => void;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export class McPlayerControls extends HTMLElement {
  private playBtn!: HTMLButtonElement;
  private fullscreenBtn!: HTMLButtonElement;
  private track!: HTMLDivElement;
  private fill!: HTMLDivElement;
  private timeLabel!: HTMLSpanElement;
  private container: HTMLElement | null = null;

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

  private readonly handleFullscreenChange = (): void => {
    const isFullscreen = document.fullscreenElement === this.container;
    this.fullscreenBtn.setAttribute(
      "aria-label",
      isFullscreen ? "Exit fullscreen" : "Fullscreen",
    );
  };

  connectedCallback(): void {
    this.className = "mc-controls mc-player-controls";

    const playBtn = document.createElement("button");
    playBtn.className = "mc-ctrl-btn mc-play-btn";
    playBtn.setAttribute("aria-label", "Play");
    playBtn.textContent = "▶";
    playBtn.addEventListener("click", () => {
      // The icon only ever reflects onStateChanged; clicking just requests
      // the opposite of the current (engine-driven) state.
      this.callbacks?.onToggle(!this.playing);
    });

    const wrapper = document.createElement("div");
    wrapper.className = "mc-scrub-wrapper";

    const track = document.createElement("div");
    track.className = "mc-scrub-track";
    track.tabIndex = 0;
    track.setAttribute("role", "slider");
    track.setAttribute("aria-label", "Seek");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "0");
    track.setAttribute("aria-valuenow", "0");

    const fill = document.createElement("div");
    fill.className = "mc-scrub-fill";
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
    timeLabel.className = "mc-time";
    timeLabel.textContent = "0:00 / 0:00";

    const fullscreenBtn = document.createElement("button");
    fullscreenBtn.className = "mc-ctrl-btn mc-fullscreen-btn";
    fullscreenBtn.setAttribute("aria-label", "Fullscreen");
    fullscreenBtn.textContent = "⛶";
    fullscreenBtn.addEventListener("click", () => {
      if (!this.container) return;
      if (document.fullscreenElement === this.container) {
        void document.exitFullscreen();
      } else {
        void this.container.requestFullscreen();
      }
    });

    this.appendChild(playBtn);
    this.appendChild(wrapper);
    this.appendChild(timeLabel);
    this.appendChild(fullscreenBtn);

    this.playBtn = playBtn;
    this.fullscreenBtn = fullscreenBtn;
    this.track = track;
    this.fill = fill;
    this.timeLabel = timeLabel;

    document.addEventListener("pointermove", this.handlePointerMove);
    document.addEventListener("pointerup", this.endDrag);
    document.addEventListener("pointercancel", this.endDrag);
    document.addEventListener("fullscreenchange", this.handleFullscreenChange);
  }

  disconnectedCallback(): void {
    document.removeEventListener("pointermove", this.handlePointerMove);
    document.removeEventListener("pointerup", this.endDrag);
    document.removeEventListener("pointercancel", this.endDrag);
    document.removeEventListener("fullscreenchange", this.handleFullscreenChange);
    this.isDragging = false;
    this.activePointerId = null;
  }

  configure(
    fps: number,
    container: HTMLElement,
    callbacks: PlayerControlsCallbacks,
  ): void {
    this.fps = fps;
    this.container = container;
    this.callbacks = callbacks;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.playBtn.textContent = playing ? "⏸" : "▶";
    this.playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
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
    this.fill.style.width = `${progress * 100}%`;
    this.updateTimeLabel();
  }

  private updateTimeLabel(): void {
    this.timeLabel.textContent = `${formatTime(
      this.currentFrame / this.fps,
    )} / ${formatTime(this.duration / this.fps)}`;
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
