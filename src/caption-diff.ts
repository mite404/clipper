// CLIP-36: where burned-in captions show, found by comparing a captioned render with its clean
// twin. Pure: the caller decodes and downscales both videos to luma frames; the pixels that differ
// are the caption, so its timing comes out frame-exact. Text is not read here.
import { CAPTION_MIN_FRAMES } from './captions';
import type { SubtitleStyle } from './subtitle-style';

/** Same-sized luma frames of the clean and the captioned render, `width * height` bytes each. */
export type FramePair = {
  plain: ArrayLike<number>[];
  burned: ArrayLike<number>[];
  width: number;
  height: number;
};

/** The choices a real pair may need tuned. */
export type CaptionDiffOptions = {
  /** Luma difference, 0 to 255, a pixel must exceed to count as caption. Default 24. */
  noise?: number;
  /** Fewest differing pixels, as a share of the frame, that make a caption. Default 0.002. */
  minArea?: number;
  /** A frame keeping less than this share of the previous frame's changed pixels still changed
   * starts a new caption. Default 0.5. */
  retain?: number;
  /** Fewest frames a caption lasts; shorter flickers are dropped. Default CAPTION_MIN_FRAMES. */
  minFrames?: number;
};

type Box = { x: number; y: number; width: number; height: number };

/** One caption as it shows: from `start` for `duration` frames, in `box` (frame pixels). */
export type CaptionSpan = {
  start: number;
  duration: number;
  box: Box;
  position: SubtitleStyle['position'];
};

// A frame's caption ink: which pixels differ, how many, and their bounding box.
type Ink = { lit: Uint8Array; count: number; box: Box };

// The pixels that differ by more than `noise`, or undefined when there are none or under `least`.
function inkOf(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  width: number,
  noise: number,
  least: number,
): Ink | undefined {
  const lit = new Uint8Array(a.length);
  let [count, x0, y0, x1, y1] = [0, Infinity, Infinity, -1, -1];
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) <= noise) continue;
    const [x, y] = [i % width, Math.floor(i / width)];
    lit[i] = 1;
    [count, x0, y0, x1, y1] = [
      count + 1,
      Math.min(x0, x),
      Math.min(y0, y),
      Math.max(x1, x),
      Math.max(y1, y),
    ];
  }
  if (count === 0 || count < least) return undefined;
  return { lit, count, box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}

// The share of `was`'s changed pixels that `now` still has changed.
function retained(was: Ink, now: Ink): number {
  let kept = 0;
  for (let i = 0; i < was.lit.length; i++) kept += was.lit[i] & now.lit[i];
  return kept / was.count;
}

// The smallest box holding both.
function union(a: Box, b: Box): Box {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

// Which third of the frame a box's centre sits in.
const positionOf = (box: Box, height: number): CaptionSpan['position'] => {
  const centre = box.y + box.height / 2;
  return centre < height / 3 ? 'top' : centre >= (2 * height) / 3 ? 'bottom' : 'middle';
};

/**
 * The burned-in captions of a pair: a caption runs while each frame keeps at least `retain` of the
 * previous frame's changed pixels, and ends where they empty or are mostly replaced, so
 * back-to-back captions split even with no gap or the same bounds, while a growing line continues.
 * Each caption's box holds every frame it covered.
 * ponytail: one box per frame; two captions on screen at once read as one tall box.
 * @throws {RangeError} When the two renders differ in frame count or frame size.
 */
export function captionSpans(pair: FramePair, options: CaptionDiffOptions = {}): CaptionSpan[] {
  const { plain, burned, width, height } = pair;
  const size = width * height;
  if (plain.length !== burned.length || [...plain, ...burned].some((f) => f.length !== size))
    throw new RangeError('The captioned and clean renders must match in length and frame size.');
  const { noise = 24, minArea = 0.002, retain = 0.5, minFrames = CAPTION_MIN_FRAMES } = options;

  const spans: CaptionSpan[] = [];
  let open: { start: number; box: Box; last: Ink } | undefined;
  const close = (end: number) => {
    if (open && end - open.start >= minFrames) {
      const { start, box } = open;
      spans.push({ start, duration: end - start, box, position: positionOf(box, height) });
    }
    open = undefined;
  };
  plain.forEach((frame, f) => {
    const ink = inkOf(frame, burned[f], width, noise, minArea * size); // → Ink | undefined
    if (open && ink && retained(open.last, ink) >= retain)
      return void (open = { ...open, box: union(open.box, ink.box), last: ink });
    close(f);
    if (ink) open = { start: f, box: ink.box, last: ink };
  });
  close(plain.length);
  return spans;
}
