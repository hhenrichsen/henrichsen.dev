import satori from "satori";
import sharp from "sharp";
import { loadOgFonts } from "./fonts";

const WIDTH = 1200;
const HEIGHT = 630;

/**
 * Mocha hex values, hardcoded — OG cards are theme-independent (rendered
 * once at build time, never re-themed by a reader's toggle), so they can't
 * read the site's CSS custom properties the way live pages do.
 */
const MOCHA = {
  crust: "#11111b",
  mantle: "#181825",
  surface0: "#313244",
  overlay0: "#6c7086",
  subtext0: "#a6adc8",
  text: "#cdd6f4",
  rosewater: "#f5e0dc",
  yellow: "#f9e2af",
  peach: "#fab387",
  green: "#a6e3a1",
  mauve: "#cba6f7",
  blue: "#89b4fa",
} as const;

const TYPE_COLOR: Record<string, string> = {
  guide: MOCHA.green,
  cookbook: MOCHA.green,
  snippet: MOCHA.mauve,
  lecture: MOCHA.blue,
  blog: MOCHA.peach,
  recipe: MOCHA.yellow,
};

const HEAT_DASH: Record<"molten" | "cooling" | "cast", [string, string, string]> = {
  molten: [MOCHA.peach, MOCHA.surface0, MOCHA.surface0],
  cooling: [MOCHA.rosewater, MOCHA.rosewater, MOCHA.surface0],
  cast: [MOCHA.text, MOCHA.text, MOCHA.text],
};

export interface OgCardInput {
  /** frontmatter.type — "blog" | "guide" | "cookbook" | "lecture" | "snippet" | "note" | "recipe" */
  type: string;
  title: string;
  /** Pre-formatted, e.g. "2026.08.06" */
  date: string;
  heat?: "molten" | "cooling" | "cast";
  /** Breadcrumb shown bottom-right, e.g. "blog/2026/code-frames-demo" */
  path: string;
  /** Absolute path of a finished-dish photo to set beside the chrome. */
  photoFile?: string;
}

const PHOTO_WIDTH = 498;
const PHOTO_SEAM = 2;
const CHROME_WIDTH = WIDTH - PHOTO_WIDTH - PHOTO_SEAM;
const BAR_HEIGHT = 4;

/**
 * satori's element parameter is typed against React's `ReactNode` even
 * though it doesn't require React at runtime — the site has no React
 * dependency, so the tree below is built as plain objects and cast at the
 * `satori()` call boundary instead of pulling React in as a real dependency.
 */
interface SatoriElement {
  type: string;
  props: {
    style?: Record<string, string | number>;
    src?: string;
    children?: SatoriElement | string | (SatoriElement | string)[];
  };
}

function el(
  type: string,
  style: Record<string, string | number>,
  children?: SatoriElement | string | (SatoriElement | string)[],
): SatoriElement {
  return { type, props: { style, children } };
}

function img(src: string, style: Record<string, string | number>): SatoriElement {
  return { type: "img", props: { style, src } };
}

function titleFontSize(title: string, narrow: boolean): number {
  const full = title.length > 70 ? 44 : title.length > 44 ? 52 : 62;
  return narrow ? Math.round(full * 0.72) : full;
}

/** The card, with the photo column set beside the chrome when there is one. */
function buildTree(input: OgCardInput, photo?: string): SatoriElement {
  const accent = TYPE_COLOR[input.type] ?? MOCHA.peach;
  const columnWidth = photo ? CHROME_WIDTH : WIDTH;

  const heatRow = input.heat
    ? el(
        "div",
        { display: "flex", flexDirection: "row", gap: "6px", marginTop: "18px" },
        HEAT_DASH[input.heat].map((color) =>
          el("div", { width: "28px", height: "9px", backgroundColor: color }),
        ),
      )
    : null;

  const chrome = el(
    "div",
    {
      width: `${columnWidth}px`,
      height: `${HEIGHT - BAR_HEIGHT}px`,
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      padding: "56px 64px 48px",
    },
    [
          el(
            "div",
            { display: "flex", flexDirection: "row", alignItems: "center", gap: "16px" },
            [
              el(
                "div",
                {
                  display: "flex",
                  color: accent,
                  fontSize: "22px",
                  fontWeight: 600,
                  letterSpacing: "3px",
                  borderWidth: "2px",
                  borderStyle: "solid",
                  borderColor: accent,
                  padding: "7px 16px",
                },
                input.type.toUpperCase(),
              ),
              el(
                "div",
                { display: "flex", color: MOCHA.subtext0, fontSize: "22px", letterSpacing: "1px" },
                input.date,
              ),
            ],
          ),
          el(
            "div",
            { display: "flex", flexDirection: "column", width: `${columnWidth - 128}px` },
            [
              el(
                "div",
                {
                  display: "flex",
                  fontFamily: "Source Serif 4",
                  fontWeight: 600,
                  fontSize: `${titleFontSize(input.title, photo !== undefined)}px`,
                  lineHeight: 1.18,
                  color: MOCHA.text,
                },
                input.title,
              ),
              ...(heatRow ? [heatRow] : []),
            ],
          ),
          el(
            "div",
            {
              display: "flex",
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "flex-end",
            },
            [
              el(
                "div",
                { display: "flex", color: MOCHA.text, fontSize: "20px", fontWeight: 600, letterSpacing: "3px" },
                "henrichsen.dev",
              ),
              el(
                "div",
                { display: "flex", color: MOCHA.overlay0, fontSize: "16px" },
                input.path,
              ),
            ],
          ),
    ],
  );

  return el(
    "div",
    {
      width: `${WIDTH}px`,
      height: `${HEIGHT}px`,
      display: "flex",
      flexDirection: "column",
      backgroundColor: MOCHA.crust,
      fontFamily: "Spline Sans Mono",
    },
    [
      el("div", {
        width: `${WIDTH}px`,
        height: `${BAR_HEIGHT}px`,
        backgroundImage: `linear-gradient(90deg, ${MOCHA.rosewater}, ${MOCHA.yellow} 24%, ${accent} 52%, ${MOCHA.crust} 88%)`,
      }),
      photo
        ? el("div", { display: "flex", flexDirection: "row" }, [
            chrome,
            el("div", {
              width: `${PHOTO_SEAM}px`,
              height: `${HEIGHT - BAR_HEIGHT}px`,
              backgroundColor: accent,
            }),
            img(photo, {
              width: `${PHOTO_WIDTH}px`,
              height: `${HEIGHT - BAR_HEIGHT}px`,
              objectFit: "cover",
            }),
          ])
        : chrome,
    ],
  );
}

/**
 * The photo as a data URI, cropped to the column at build time — satori
 * cannot fetch, and sharp is already here to normalise whatever the author
 * shipped into one PNG the rasteriser understands.
 */
async function embedPhoto(file: string): Promise<string> {
  const png = await sharp(file)
    .resize(PHOTO_WIDTH, HEIGHT - BAR_HEIGHT, { fit: "cover" })
    .png()
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** Renders one OG card as a PNG buffer via satori (SVG) + sharp (rasterize). */
export async function renderOgCard(input: OgCardInput): Promise<Buffer> {
  const photo = input.photoFile ? await embedPhoto(input.photoFile) : undefined;
  const svg = await satori(buildTree(input, photo) as unknown as Parameters<typeof satori>[0], {
    width: WIDTH,
    height: HEIGHT,
    fonts: loadOgFonts(),
  });
  return sharp(Buffer.from(svg)).png().toBuffer();
}
