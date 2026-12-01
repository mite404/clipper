import { captionAt } from './captions';
import type { Caption, Captions, SubtitleStyle } from './subtitle-style';

type Stage = { width: number; height: number };
/** The width in stage pixels of a text set at a size. */
type Measure = (text: string, size: number) => number;

/** One row of text: centred on `x`, its middle on `y`, to be drawn no wider than `maxWidth`. */
export type TextOp = { text: string; x: number; y: number; maxWidth: number };
/** What to draw for one caption, in stage pixels. Both painters follow this and nothing else. */
export type CaptionOps = {
  /** The font size after fitting, never under half the style's. */
  size: number;
  color: string;
  /** The backing box, absent when its opacity is 0. */
  box?: { x: number; y: number; width: number; height: number; radius: number; opacity: number };
  /** Every text op must be drawn with its `maxWidth`: canvas `fillText` condenses to fit. */
  rows: TextOp[];
};

const FONT = (size: number) => `700 ${size}px "Public Sans", sans-serif`;
const LINE = 1.25; // line height as a multiple of the size
const MARGIN = 0.05; // of the stage height, between the box and the stage edge
const WIDEST = 0.9; // of the stage width, the box's widest

/** The text a caption shows: with its speaker in front only when the style asks. */
export const captionText = (caption: Caption, { showSpeaker }: SubtitleStyle): string =>
  showSpeaker && caption.speaker ? `${caption.speaker}: ${caption.text}` : caption.text;

// A row cut into rows no wider than `limit` at word boundaries; a word wider than it keeps its own.
function wrapRow(row: string, size: number, limit: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const word of row.split(' ')) {
    const last = out.at(-1);
    if (last !== undefined && measure(`${last} ${word}`, size) <= limit)
      out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  return out;
}

/**
 * Where a caption's text and backing go on a stage. Rows of the text stay, and any row wider than
 * the box's limit wraps at a word. The size shrinks, a tenth at a time, until the block fits the
 * stage, so no word is lost to a limit; each row's `maxWidth` is its measured width capped at the
 * limit, so a word no wrap can help is condensed by the painter, not cut off. Position is the
 * style's: the box sits 5% of the stage height from the top or bottom edge, or in the middle, and
 * is clamped into the stage. When even a one pixel size cannot fit the block, the size goes under
 * one pixel so the rows and the box together are as tall as the stage.
 * ponytail: a block that needs a tiny size is unreadable but whole; the parser's 4000 character
 * limit is the only bound, so cap the lines in the Inspector if that proves too much.
 */
export function captionLayout(
  text: string,
  style: SubtitleStyle,
  stage: Stage,
  measure: Measure,
): CaptionOps {
  const place = (size: number) => {
    const [padX, padY] = [size * 0.4, size * 0.2];
    const limit = stage.width * WIDEST - 2 * padX;
    const rows = text.split('\n').flatMap((row) => wrapRow(row, size, limit, measure));
    const wide = rows.map((row) => Math.min(measure(row, size), limit));
    const height = rows.length * size * LINE + 2 * padY;
    return { size, padX, padY, rows, wide, height };
  };
  let at = place(style.size);
  while (at.height > stage.height * (1 - 2 * MARGIN) && at.size > 1)
    at = place(Math.max(1, Math.floor(at.size * 0.9)));
  // Still too tall at one pixel: scale the whole block, rows and box together, to the stage.
  if (at.height > stage.height) at = place((at.size * stage.height) / at.height);
  const { size, padX, padY, rows, wide, height } = at;
  const boxWidth = Math.max(...wide) + 2 * padX;
  const wanted = {
    top: stage.height * MARGIN,
    middle: (stage.height - height) / 2,
    bottom: stage.height * (1 - MARGIN) - height,
  }[style.position];
  const top = Math.max(0, Math.min(wanted, stage.height - height));
  return {
    size,
    color: style.color,
    ...(style.backing > 0 && {
      box: {
        x: (stage.width - boxWidth) / 2,
        y: top,
        width: boxWidth,
        height,
        radius: size * 0.2,
        opacity: style.backing,
      },
    }),
    rows: rows.map((row, i) => ({
      text: row,
      x: stage.width / 2,
      y: top + padY + (i + 0.5) * size * LINE,
      maxWidth: wide[i],
    })),
  };
}

/** Whether captions draw anything at all: they exist, are not hidden and have an item. */
export const showsCaptions = (captions: Captions | undefined): captions is Captions =>
  captions !== undefined && !captions.hidden && captions.items.length > 0;

/**
 * Every character the captions can draw, once: the text of each caption and each speaker's name.
 * The bundled font is split by unicode range, so a face loads only for the characters asked of it.
 */
export function captionGlyphs({ items }: Captions): string {
  const text = items.flatMap((item) => [item.text, item.speaker ?? '']).join(': ');
  return Array.from(new Set(text.replace(/\n/g, ''))).join('');
}

/**
 * Wait for the bundled font, with the glyphs the captions need, so no frame is set in a fallback.
 * Without text the browser loads only the Latin subset, never the extended one.
 */
export async function loadCaptionFont(
  captions: Captions | undefined,
  fonts: FontFaceSet = document.fonts,
): Promise<void> {
  if (showsCaptions(captions)) await fonts.load(FONT(captions.style.size), captionGlyphs(captions));
}

/**
 * Draw the caption active at a timeline frame on top of what is already on the context, which
 * must be in stage pixels (a scale already applied for a larger raster). This is the one painter:
 * the preview and the export both call it, so they place the same rows in the same box. Draws
 * nothing for no captions, hidden captions, or a frame between captions.
 */
export function paintCaptions(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  captions: Captions | undefined,
  frame: number,
  stage: Stage,
): void {
  if (!showsCaptions(captions)) return;
  const caption = captionAt(captions.items, frame);
  if (!caption) return;
  const { style } = captions;
  context.save(); // measuring sets the font, which must not outlive the caption
  const measure: Measure = (text, size) => {
    context.font = FONT(size);
    return context.measureText(text).width;
  };
  const ops = captionLayout(captionText(caption, style), style, stage, measure);
  if (ops.box) {
    const { x, y, width, height, radius, opacity } = ops.box;
    context.fillStyle = `rgba(0, 0, 0, ${opacity})`;
    context.beginPath();
    context.roundRect(x, y, width, height, radius);
    context.fill();
  }
  context.font = FONT(ops.size);
  context.fillStyle = ops.color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const { text, x, y, maxWidth } of ops.rows) context.fillText(text, x, y, maxWidth);
  context.restore();
}
