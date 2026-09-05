// Registers <mc-player-controls> and <mc-slide-controls> with this site's
// icons. The elements themselves live in @henrichsen.dev/plugins beside the
// static chrome they replace on activation; the icons are the only thing
// here that is ours.

import { defineMcControls } from "@henrichsen.dev/plugins/mc-elements";
import { MC_ICONS } from "../icons/controls";

defineMcControls(MC_ICONS);

export type {
  McPlayerControls,
  McSlideControls,
  PlayerControlsCallbacks,
  SegmentInfo,
  SlideExtraCallbacks,
} from "@henrichsen.dev/plugins/mc-elements";
