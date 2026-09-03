/**
 * One navigation authority.
 *
 * A tour plate and a motion-canvas scene each carry their own controls. While
 * a deck stages slides the deck owns the step, so those controls ask for one
 * instead of moving themselves: the deck alone decides, paints, and tells its
 * peer windows. Off a deck they keep navigating on their own.
 */

export const DECK_STEP_EVENT = "deck:step";

/** `target` is a tour view (1-based) or a scene's beginSlide wait (0-based). */
export interface DeckStepRequest {
  el: HTMLElement;
  target: number;
}

export function deckActive(): boolean {
  return document.documentElement.dataset.deckActive !== undefined;
}

/** True when the deck owns the move; the caller then does nothing itself. */
export function requestDeckStep(el: HTMLElement, target: number): boolean {
  if (!deckActive()) return false;
  el.dispatchEvent(
    new CustomEvent<DeckStepRequest>(DECK_STEP_EVENT, {
      detail: { el, target },
      bubbles: true,
    }),
  );
  return true;
}
