// Static, pre-hydration control chrome. Both the motion-canvas player and
// the fiddle frame render it, and both swap it for the live custom element
// on activation.

import { MC_CLASS, MC_CONTROL, controlMarkup, timeReadout } from "./mc-controls";
import type { McGlyphControl, McIcons } from "./mc-controls";
import type { MdxJsxFlowElement } from "./mdx-jsx";
import type { PosterManifestEntry } from "./types";

export function controlButton(
  className: string,
  control: McGlyphControl,
  icons: McIcons | undefined,
  disabled = false,
): MdxJsxFlowElement {
  const markup = controlMarkup(control, icons);
  return {
    type: "mdxJsxFlowElement",
    name: "button",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: className },
      { type: "mdxJsxAttribute", name: "type", value: "button" },
      ...(disabled
        ? [{ type: "mdxJsxAttribute" as const, name: "disabled", value: null }]
        : []),
      { type: "mdxJsxAttribute", name: "aria-label", value: MC_CONTROL[control].label },
    ],
    children: [
      markup.startsWith("<")
        ? { type: "html", value: markup }
        : { type: "text", value: markup },
    ],
  };
}

// Restart and speed close every control row. They are hidden wherever the
// player is inline (global.css) and revealed only by the deck's fullscreen
// animation overlay, so both renderings share one control implementation.
export function createExtraControls(icons: McIcons | undefined): MdxJsxFlowElement[] {
  const extra = `${MC_CLASS.button} ${MC_CLASS.extra}`;
  return [
    controlButton(`${extra} ${MC_CLASS.restart}`, "restart", icons),
    {
      type: "mdxJsxFlowElement",
      name: "button",
      attributes: [
        { type: "mdxJsxAttribute", name: "class", value: `${extra} ${MC_CLASS.speed}` },
        { type: "mdxJsxAttribute", name: "type", value: "button" },
        { type: "mdxJsxAttribute", name: "aria-label", value: MC_CONTROL.speed.label },
      ],
      children: [{ type: "text", value: MC_CONTROL.speed.glyph }],
    },
  ];
}

// Static, pre-hydration player chrome for a non-slide scene. Mirrors the
// structure McPlayerControls builds at runtime (mc-ctrl-btn play button,
// mc-scrub-wrapper > mc-scrub-track > mc-scrub-fill, mc-time label) so
// global.css styles both identically and activation can swap one for the
// other with no layout jump.
export function createStaticPlayerControls(
  entry: PosterManifestEntry | null,
  icons: McIcons | undefined,
): MdxJsxFlowElement {
  const durationFrames = entry?.durationFrames ?? 0;
  const fps = entry?.fps ?? 30;

  return {
    type: "mdxJsxFlowElement",
    name: "div",
    attributes: [
      { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.controls },
      { type: "mdxJsxAttribute", name: "data-mc-static", value: "true" },
    ],
    children: [
      controlButton(
        `${MC_CLASS.button} ${MC_CLASS.play}`,
        "play",
        icons,
      ),
      {
        type: "mdxJsxFlowElement",
        name: "div",
        attributes: [
          { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.scrubWrapper },
        ],
        children: [
          {
            type: "mdxJsxFlowElement",
            name: "div",
            attributes: [
              { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.scrubTrack },
              { type: "mdxJsxAttribute", name: "role", value: "slider" },
              {
                type: "mdxJsxAttribute",
                name: "aria-label",
                value: MC_CONTROL.seek.label,
              },
              { type: "mdxJsxAttribute", name: "aria-valuemin", value: "0" },
              {
                type: "mdxJsxAttribute",
                name: "aria-valuemax",
                value: String(durationFrames),
              },
              { type: "mdxJsxAttribute", name: "aria-valuenow", value: "0" },
            ],
            children: [
              {
                type: "mdxJsxFlowElement",
                name: "div",
                attributes: [
                  { type: "mdxJsxAttribute", name: "class", value: MC_CLASS.scrubFill },
                  {
                    type: "mdxJsxAttribute",
                    name: "style",
                    value: "transform: scaleX(0)",
                  },
                ],
                children: [],
              },
            ],
          },
        ],
      },
      {
        type: "mdxJsxFlowElement",
        name: "span",
        attributes: [{ type: "mdxJsxAttribute", name: "class", value: MC_CLASS.time }],
        children: [{ type: "text", value: timeReadout(0, durationFrames, fps) }],
      },
      ...createExtraControls(icons),
    ],
  };
}
