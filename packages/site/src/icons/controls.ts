/**
 * The icons the motion-canvas control row draws. The remark plugin takes
 * these through its options and the hydrated row imports them directly, so
 * static and activated chrome show the same picture.
 */
import type { McIcons } from "@henrichsen.dev/plugins/mc-controls";
import {
  doubleChevronLeft,
  doubleChevronRight,
  fullScreen,
  mediaPause,
  mediaPlay,
  rotateLeft,
} from "./index";
import { iconMarkup } from "./markup";

export const MC_ICONS: McIcons = {
  play: iconMarkup(mediaPlay),
  pause: iconMarkup(mediaPause),
  previous: iconMarkup(doubleChevronLeft),
  next: iconMarkup(doubleChevronRight),
  restart: iconMarkup(rotateLeft),
  fullscreen: iconMarkup(fullScreen),
};
