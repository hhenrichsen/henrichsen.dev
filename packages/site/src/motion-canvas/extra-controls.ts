/**
 * Restart and speed: the two controls the deck's fullscreen animation
 * overlay adds to the end of every control row. They ship in both control
 * elements (and in the remark plugin's static chrome) so the overlay
 * reveals them rather than building a second control implementation.
 */

import {
  MC_CLASS,
  MC_CONTROL,
  MC_SPEEDS,
  controlMarkup,
} from "@henrichsen.dev/plugins/mc-controls";
import { MC_ICONS } from "../icons/controls";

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
    controlMarkup("restart", MC_ICONS),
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
