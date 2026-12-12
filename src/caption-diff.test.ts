import { describe, expect, it } from 'vitest';
import { captionSpans } from './caption-diff';

// Downscaled luma of a clean render and its captioned twin, 160 x 90. The captioned copy carries
// ±4 compression noise on every pixel; a caption paints its box white.
const [W, H] = [160, 90];
let seed = 7;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
type Box = { x: number; y: number; width: number; height: number };
type Ink = (x: number, y: number) => boolean;
// Paint the lit pixels of `box` white.
function paint(out: Uint8Array, { x, y, width, height }: Box, ink: Ink) {
  for (let r = y; r < y + height; r++)
    for (let c = x; c < x + width; c++) if (ink(c, r)) out[r * W + c] = 235;
}
// What shows when: [first frame, frame past the last, box, which pixels of the box are lit].
function pair(frames: number, captions: [from: number, to: number, box: Box, ink?: Ink][]) {
  const plain = Array.from({ length: frames }, () =>
    Uint8Array.from({ length: W * H }, () => 60 + Math.floor(rnd() * 130)),
  );
  const burned = plain.map((frame, f) => {
    const out = frame.map((v) => v + Math.round(rnd() * 8 - 4));
    for (const [from, to, box, ink = () => true] of captions)
      if (f >= from && f < to) paint(out, box, ink);
    return out;
  });
  return { plain, burned, width: W, height: H };
}
const wide = { x: 20, y: 70, width: 120, height: 10 };
const narrow = { x: 55, y: 70, width: 50, height: 10 }; // keeps 50 of `wide`'s 120 columns lit
const top = { x: 30, y: 5, width: 100, height: 10 };
const middle = { x: 40, y: 40, width: 80, height: 10 };

describe('captionSpans', () => {
  it('finds each burned-in caption, splitting back-to-back ones and ignoring noise and flicker', () => {
    const spans = captionSpans(
      pair(120, [
        [10, 40, wide],
        [40, 75, narrow], // no gap: only the box changes
        [90, 100, top],
        [110, 113, middle], // 3 frames, under the 6-frame minimum
      ]),
    );
    expect(spans.map(({ start, duration, position }) => [start, duration, position])).toEqual([
      [10, 30, 'bottom'],
      [40, 35, 'bottom'],
      [90, 10, 'top'],
    ]);
    expect(spans[0].box).toEqual(wide);
    expect(spans[1].box).toEqual(narrow);
  });

  it('keeps one caption when a lower retain share is asked for', () => {
    const spans = captionSpans(
      pair(60, [
        [10, 30, wide],
        [30, 50, narrow],
      ]),
      { retain: 0.4 },
    );
    expect(spans.map(({ start, duration }) => [start, duration])).toEqual([[10, 40]]);
  });

  it('splits when the lit pattern is replaced inside identical bounds', () => {
    // Two different six-frame glyph patterns, both lighting the box's edge columns.
    const edge = (x: number) => x === wide.x || x === wide.x + wide.width - 1;
    const first: Ink = (x) => edge(x) || x % 4 < 2;
    const second: Ink = (x) => edge(x) || x % 4 >= 2;
    const spans = captionSpans(
      pair(30, [
        [10, 16, wide, first],
        [16, 22, wide, second],
      ]),
    );
    expect(spans.map(({ start, duration, box }) => [start, duration, box])).toEqual([
      [10, 6, wide],
      [16, 6, wide],
    ]);
  });

  it('keeps a line that grows as one caption, boxed by all it covered', () => {
    // 8 px tall, then the same ink plus more, 20 px tall.
    const spans = captionSpans(
      pair(50, [
        [10, 20, { x: 20, y: 70, width: 120, height: 8 }],
        [20, 40, { x: 20, y: 62, width: 120, height: 20 }],
      ]),
    );
    expect(spans.map(({ start, duration, box }) => [start, duration, box])).toEqual([
      [10, 30, { x: 20, y: 62, width: 120, height: 20 }],
    ]);
  });

  it('finds no caption in identical frames, whatever the floors', () => {
    const { plain } = pair(5, []);
    expect(
      captionSpans({ plain, burned: plain, width: W, height: H }, { minArea: 0, minFrames: 1 }),
    ).toEqual([]);
  });

  it('finds nothing in noise or a stray mark smaller than the minimum area', () => {
    expect(captionSpans(pair(30, []))).toEqual([]);
    // A 3 x 3 spot, 9 pixels against the default floor of 0.2% of 14,400, on every frame.
    expect(captionSpans(pair(30, [[0, 30, { x: 5, y: 5, width: 3, height: 3 }]]))).toEqual([]);
  });

  it('refuses a pair whose frames differ in count or size', () => {
    const { plain, burned } = pair(10, []);
    expect(() => captionSpans({ plain, burned: burned.slice(1), width: W, height: H })).toThrow(
      RangeError,
    );
    expect(() =>
      captionSpans({ plain, burned: burned.map((f) => f.slice(1)), width: W, height: H }),
    ).toThrow(RangeError);
  });
});
