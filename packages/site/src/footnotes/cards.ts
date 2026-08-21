// Kept in sync by hand with global.css's footnote media queries — no
// shared constant between a page script and a stylesheet. See the
// footnote CSS comment (global.css) for the breakpoint's derivation.
const FOOTNOTE_BREAKPOINT = "(min-width: 1680px)";
const FOOTNOTE_GAP_PX = 24;
const FOOTNOTE_HOVER_QUERY = "(hover: hover) and (pointer: fine)";
const FOOTNOTE_HOVER_OPEN_MS = 140;
const FOOTNOTE_HOVER_CLOSE_MS = 280;
const FOOTNOTE_CARD_MAX_PX = 380;

// Margin notes are position:absolute with no `top` set, so each one's
// vertical position is its CSS static position (see global.css). Two notes
// whose markers sit close together can still overlap in the shared gutter,
// so this walks them in document order and pushes a later note down (an
// explicit inline `top`) just far enough to clear the one before it —
// never the reverse. Every note's inline `top` resets first so a note that
// no longer collides drops the override instead of carrying a stale nudge.
function syncFootnoteStacking(): void {
  const notes = Array.from(document.querySelectorAll<HTMLElement>(".footnote-note")).filter(
    (el) => !el.classList.contains("footnote-note--card"),
  );
  notes.forEach((el) => {
    el.style.top = "";
  });
  if (!window.matchMedia(FOOTNOTE_BREAKPOINT).matches) return;

  let prevBottom = -Infinity;
  for (const el of notes) {
    const rect = el.getBoundingClientRect();
    if (rect.top < prevBottom) {
      const shift = prevBottom - rect.top;
      const currentTop = parseFloat(getComputedStyle(el).top) || 0;
      el.style.top = `${currentTop + shift}px`;
    }
    prevBottom = el.getBoundingClientRect().bottom + FOOTNOTE_GAP_PX;
  }
}

// Below the margin-note breakpoint a footnote's `.footnote-note` element
// is display:none and its marker is a plain anchor down to the collected
// `## Footnotes` row — the whole no-JS story. With JS, the marker's click
// is intercepted and the same element is restyled into a card anchored at
// the marker, rather than cloning the collected row into a third copy.
let openNote: HTMLElement | null = null;
let openMarker: HTMLElement | null = null;
let openedByClick = false;
let hoverOpenTimer = 0;
let hoverCloseTimer = 0;
let bound = false;

function positionFootnoteCard(): void {
  if (!openNote || !openMarker) return;
  const parent = openNote.offsetParent;
  if (!(parent instanceof HTMLElement)) return;
  const column = openMarker.closest(".e-content") ?? parent;
  const parentRect = parent.getBoundingClientRect();
  const columnRect = column.getBoundingClientRect();
  const markerRect = openMarker.getBoundingClientRect();

  const width = Math.min(FOOTNOTE_CARD_MAX_PX, columnRect.width);
  const markerCenter = markerRect.left + markerRect.width / 2;
  const left = Math.max(
    columnRect.left,
    Math.min(markerCenter - width / 2, columnRect.right - width),
  );

  openNote.style.width = `${width}px`;
  openNote.style.left = `${left - parentRect.left}px`;
  openNote.style.top = `${markerRect.bottom - parentRect.top + 10}px`;
  openNote.style.setProperty("--footnote-caret-x", `${markerCenter - left}px`);
}

// The card's placement lives in inline styles, so they can't be cleared
// until the exit animation has finished playing against them — otherwise
// the card snaps back to its static position and animates from there.
function finishFootnoteClose(note: HTMLElement): void {
  note.classList.remove("footnote-note--card", "footnote-note--closing");
  note.style.top = "";
  note.style.left = "";
  note.style.width = "";
  note.style.removeProperty("--footnote-caret-x");
}

// `animate` is off for the two closes that aren't dismissals — reopening
// onto another marker, and the breakpoint flip out of card mode.
function closeFootnoteCard(returnFocus: boolean, animate = true): void {
  window.clearTimeout(hoverOpenTimer);
  window.clearTimeout(hoverCloseTimer);
  if (!openNote || !openMarker) return;
  const marker = openMarker;
  const note = openNote;
  marker.setAttribute("aria-expanded", "false");
  marker.removeAttribute("aria-controls");
  openNote = null;
  openMarker = null;
  openedByClick = false;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (animate && !reduced) {
    note.classList.add("footnote-note--closing");
    note.addEventListener(
      "animationend",
      () => {
        // A reopen mid-exit clears the class; this listener then no-ops
        // instead of stripping the card state off a card that's back.
        if (note.classList.contains("footnote-note--closing")) {
          finishFootnoteClose(note);
        }
      },
      { once: true },
    );
  } else {
    finishFootnoteClose(note);
  }
  if (returnFocus) marker.focus();
}

function openFootnoteCard(marker: HTMLElement): void {
  const number = marker.dataset.footnote;
  if (!number) return;
  const note = document.querySelector<HTMLElement>(`[data-footnote-note="${number}"]`);
  if (!note) return;
  if (openNote === note) return;
  closeFootnoteCard(false, false);
  note.classList.remove("footnote-note--closing");
  note.classList.add("footnote-note--card");
  marker.setAttribute("aria-expanded", "true");
  marker.setAttribute("aria-controls", note.id);
  openNote = note;
  openMarker = marker;
  positionFootnoteCard();
}

function footnoteMarkerFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const marker = target.closest(".footnote-marker__link");
  return marker instanceof HTMLElement ? marker : null;
}

function resyncFootnotes(): void {
  syncFootnoteStacking();
  positionFootnoteCard();
}

function bindFootnoteListeners(): void {
  // Capture phase, ahead of ClientRouter's bubble-phase click listener, for
  // the same reason BaseLayout's search activator uses it: ClientRouter
  // checks `ev.defaultPrevented` before it takes over an href.
  document.addEventListener(
    "click",
    (e) => {
      const marker = footnoteMarkerFrom(e.target);
      if (marker) {
        // At margin width the note is already set in the gutter; the marker
        // stays an ordinary link down to the collected row.
        if (window.matchMedia(FOOTNOTE_BREAKPOINT).matches) return;
        e.preventDefault();
        window.clearTimeout(hoverOpenTimer);
        window.clearTimeout(hoverCloseTimer);
        // A hover-opened card is pinned by the click rather than toggled
        // shut — only a card the reader opened by clicking closes on a
        // second click.
        if (openMarker === marker && openedByClick) {
          closeFootnoteCard(true);
          return;
        }
        openFootnoteCard(marker);
        openedByClick = true;
        return;
      }
      if (!openNote) return;
      if (!(e.target instanceof Element)) {
        closeFootnoteCard(false);
        return;
      }
      // The card's own dismiss control is the one thing inside the card that
      // closes it — every other click in there is a reader interacting with
      // the note's prose and leaves it open.
      if (e.target.closest("[data-footnote-dismiss]")) {
        e.preventDefault();
        closeFootnoteCard(true);
        return;
      }
      if (e.target.closest(".footnote-note--card")) return;
      closeFootnoteCard(false);
    },
    { capture: true },
  );

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && openNote) closeFootnoteCard(true);
  });

  // Hover-open on fine-pointer devices only, with an open delay and a close
  // grace period so brushing past a marker mid-sentence doesn't flash a
  // card. Touch never reaches this path (no `hover: hover`), and a click
  // always wins over a pending hover.
  document.addEventListener("mouseover", (e) => {
    if (!window.matchMedia(FOOTNOTE_HOVER_QUERY).matches) return;
    if (window.matchMedia(FOOTNOTE_BREAKPOINT).matches) return;
    const marker = footnoteMarkerFrom(e.target);
    if (marker) {
      window.clearTimeout(hoverCloseTimer);
      if (openMarker === marker) return;
      window.clearTimeout(hoverOpenTimer);
      hoverOpenTimer = window.setTimeout(
        () => openFootnoteCard(marker),
        FOOTNOTE_HOVER_OPEN_MS,
      );
      return;
    }
    if (e.target instanceof Element && e.target.closest(".footnote-note--card")) {
      window.clearTimeout(hoverCloseTimer);
      return;
    }
    window.clearTimeout(hoverOpenTimer);
    if (!openNote || openedByClick) return;
    hoverCloseTimer = window.setTimeout(
      () => closeFootnoteCard(false),
      FOOTNOTE_HOVER_CLOSE_MS,
    );
  });

  window.matchMedia(FOOTNOTE_BREAKPOINT).addEventListener("change", () => {
    closeFootnoteCard(false, false);
    syncFootnoteStacking();
  });
  window.addEventListener("resize", resyncFootnotes);
}

/**
 * Binds the footnote card behavior (once per page session) and lays out the
 * current page's margin notes. Idempotent: BaseLayout calls it on every
 * navigation that lands on a page carrying footnote markers.
 */
export function initFootnoteCards(): void {
  if (!bound) {
    bound = true;
    bindFootnoteListeners();
  }
  syncFootnoteStacking();
}

/**
 * Drops the open card and any pending hover timers ahead of a view
 * transition swap. Both timers hold a marker from the outgoing page: a
 * pending open would fire against detached markers, and a pending close
 * against a card that no longer exists.
 */
export function disposeFootnoteCards(): void {
  window.clearTimeout(hoverOpenTimer);
  window.clearTimeout(hoverCloseTimer);
  openNote = null;
  openMarker = null;
  openedByClick = false;
}
