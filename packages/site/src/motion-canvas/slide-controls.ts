export interface SegmentInfo {
  slideName: string | null;
  start: number;
  end: number;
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
  private fps = 30;
  private isDragging = false;
  private activePointerId: number | null = null;
  private onNavigateCallback:
    | ((targetIndex: number, currentIndex: number) => void)
    | null = null;
  private onScrubCallback: ((frame: number) => void) | null = null;

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.isDragging || event.pointerId !== this.activePointerId) return;
    this.scrubFromClientX(event.clientX);
  };

  private readonly endDrag = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.isDragging = false;
    this.activePointerId = null;
    const activeEl = this.segmentElements[this.activeIndex];
    if (activeEl?.hasPointerCapture(event.pointerId)) {
      activeEl.releasePointerCapture(event.pointerId);
    }
  };

  connectedCallback(): void {
    this.className = "mc-controls";

    const prev = document.createElement("button");
    prev.className = "mc-ctrl-btn";
    prev.setAttribute("aria-label", "Previous slide");
    prev.disabled = true;
    prev.textContent = "«";

    const progressBar = document.createElement("div");
    progressBar.className = "mc-progress-bar";

    const progressWrapper = document.createElement("div");
    progressWrapper.className = "mc-progress-wrapper";
    progressWrapper.appendChild(progressBar);

    const next = document.createElement("button");
    next.className = "mc-ctrl-btn";
    next.setAttribute("aria-label", "Next slide");
    next.textContent = "»";

    const timeLabel = document.createElement("span");
    timeLabel.className = "mc-time";
    timeLabel.textContent = "0:00 / 0:00";

    this.appendChild(prev);
    this.appendChild(progressWrapper);
    this.appendChild(next);
    this.appendChild(timeLabel);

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

  configure(
    segments: SegmentInfo[],
    fps: number,
    onNavigate: (targetIndex: number, currentIndex: number) => void,
    onScrub: (frame: number) => void,
  ): void {
    this.onNavigateCallback = onNavigate;
    this.onScrubCallback = onScrub;
    this.segments = segments;
    this.fps = fps;
    this.segmentElements = [];
    this.segmentFills = [];
    this.progressBar.innerHTML = "";

    for (let i = 0; i < segments.length; i++) {
      const segDiv = document.createElement("div");
      segDiv.className = "mc-segment";
      const seg = segments[i];
      const name = seg.slideName;
      if (name) {
        segDiv.title = name;
      }
      // Duration-proportional width (mockup frame 03's segmented bar), not
      // an equal split — mirrors the `flex: <duration> 1 0` the remark
      // plugin's static markup sets on the corresponding segment.
      segDiv.style.flex = `${Math.max(1, seg.end - seg.start)} 1 0`;

      const railDiv = document.createElement("div");
      railDiv.className = "mc-segment-rail";

      const fillDiv = document.createElement("div");
      fillDiv.className = "mc-segment-fill";
      railDiv.appendChild(fillDiv);
      segDiv.appendChild(railDiv);

      segDiv.addEventListener("click", () => {
        // Dragging fires a click on release; the active segment's clicks are
        // intra-segment scrub territory, handled by pointerdown below.
        if (this.isDragging || i === this.activeIndex) return;
        onNavigate(i, this.activeIndex);
      });
      segDiv.addEventListener("pointerdown", (event) => {
        if (i !== this.activeIndex) return;
        this.isDragging = true;
        this.activePointerId = event.pointerId;
        segDiv.setPointerCapture(event.pointerId);
        this.scrubFromClientX(event.clientX);
        event.preventDefault();
      });
      segDiv.addEventListener("lostpointercapture", this.endDrag);
      segDiv.addEventListener("keydown", (event) => {
        if (i !== this.activeIndex) return;
        const seg = this.segments[i];
        const step = event.shiftKey ? 1 : this.fps;
        let frame = Number(segDiv.getAttribute("aria-valuenow") ?? seg.start);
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
            frame = seg.start;
            break;
          case "End":
            frame = seg.end - 1;
            break;
          default:
            return;
        }
        event.preventDefault();
        frame = Math.min(seg.end - 1, Math.max(seg.start, frame));
        this.onScrubCallback?.(frame);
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
      this.labelRow.className = "mc-label-row";

      for (const [index, seg] of segments.entries()) {
        const label = document.createElement("span");
        label.className = "mc-segment-label";
        // Same duration-weighted flex as the corresponding segment, so the
        // label stays centered under it instead of a plain equal split.
        label.style.flex = `${Math.max(1, seg.end - seg.start)} 1 0`;
        label.textContent = seg.slideName ?? "";
        if (index === 0) {
          label.textContent = "Start";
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
      this.segmentElements[index]?.classList.contains("mc-segment-active")
    ) {
      return;
    }

    this.activeIndex = index;

    for (let i = 0; i < this.segmentElements.length; i++) {
      const el = this.segmentElements[i];
      const isActive = i === index;
      el.classList.toggle("mc-segment-active", isActive);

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
        progress = span > 0 ? clamp01((frame - seg.start) / span) : 0;
      }
      fillEl.style.transform = `scaleX(${progress})`;
    }

    const segEl = this.segmentElements[this.activeIndex];
    if (segEl) {
      segEl.setAttribute("aria-valuenow", String(Math.round(frame)));
      segEl.setAttribute("aria-valuetext", formatTime(frame / this.fps));
    }
  }

  /** Overall elapsed/total readout (mockup frame 03), independent of the
   *  per-segment progress fills above. The raw playback frame keeps
   *  incrementing while a slideshow holds at a beginSlide gate, so the
   *  elapsed value is clamped to the active segment's range (same defense
   *  as setSegmentProgress) — otherwise the readout ticks past the bar's
   *  visual state and can overrun the total during a hold. */
  setTime(currentFrame: number, totalFrames: number): void {
    const seg = this.segments[this.activeIndex];
    const shown = seg
      ? Math.min(Math.max(currentFrame, seg.start), seg.end)
      : Math.min(currentFrame, totalFrames);
    this.timeLabel.textContent = `${formatTime(shown / this.fps)} / ${formatTime(totalFrames / this.fps)}`;
  }

  private scrubFromClientX(clientX: number): void {
    const seg = this.segments[this.activeIndex];
    const segEl = this.segmentElements[this.activeIndex];
    if (!seg || !segEl) return;

    const rect = segEl.getBoundingClientRect();
    const progress = clamp01((clientX - rect.left) / rect.width);
    const span = seg.end - seg.start;
    const frame = Math.min(
      seg.end - 1,
      Math.max(seg.start, Math.floor(seg.start + progress * span)),
    );
    this.onScrubCallback?.(frame);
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

customElements.define("mc-slide-controls", McSlideControls);
