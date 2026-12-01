import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captionGlyphs,
  captionLayout,
  captionText,
  loadCaptionFont,
  paintCaptions,
  showsCaptions,
} from './subtitle-paint';
import { DEFAULT_SUBTITLE_STYLE, type Captions, type SubtitleStyle } from './subtitle-style';

const STAGE = { width: 1280, height: 720 };
// Half an em a character: 'abcd' at 32 is 64 wide.
const measure = (text: string, size: number) => text.length * size * 0.5;
const style = (over: Partial<SubtitleStyle> = {}): SubtitleStyle => ({
  ...DEFAULT_SUBTITLE_STYLE,
  ...over,
});
const layout = (text: string, over: Partial<SubtitleStyle> = {}) =>
  captionLayout(text, style(over), STAGE, measure);
const captions = (over: Partial<Captions> = {}): Captions => ({
  style: DEFAULT_SUBTITLE_STYLE,
  items: [
    { id: 'a', start: 10, duration: 10, text: 'hello', speaker: 'Ann' },
    { id: 'b', start: 30, duration: 10, text: 'bye' },
  ],
  ...over,
});

describe('captionText and showsCaptions', () => {
  it('puts the speaker in front only when the style asks and the caption has one', () => {
    const [named, plain] = [captions().items[0], captions().items[1]];
    expect(captionText(named, style())).toBe('hello');
    expect(captionText(named, style({ showSpeaker: true }))).toBe('Ann: hello');
    expect(captionText(plain, style({ showSpeaker: true }))).toBe('bye');
  });

  it('shows captions that exist, are not hidden and have an item', () => {
    expect(showsCaptions(captions())).toBe(true);
    expect(showsCaptions(undefined)).toBe(false);
    expect(showsCaptions(captions({ hidden: true }))).toBe(false);
    expect(showsCaptions(captions({ items: [] }))).toBe(false);
  });
});

describe('captionLayout', () => {
  it('centres one row, its box padded around it, at the bottom by default', () => {
    const ops = layout('abcd'); // → 64 wide at 32
    expect(ops.size).toBe(32);
    expect(ops.rows).toEqual([{ text: 'abcd', x: 640, y: expect.any(Number), maxWidth: 64 }]);
    const { box } = ops;
    expect(box).toMatchObject({ width: 64 + 2 * 12.8, height: 40 + 2 * 6.4, opacity: 0.6 });
    expect(box!.x).toBeCloseTo((1280 - box!.width) / 2);
    expect(box!.y + box!.height).toBeCloseTo(720 * 0.95); // → 5% above the bottom edge
    expect(ops.rows[0].y).toBeCloseTo(box!.y + 6.4 + 20);
  });

  it('puts the box at the top, the middle or the bottom', () => {
    const y = (position: SubtitleStyle['position']) => layout('abcd', { position }).box!.y;
    expect(y('top')).toBeCloseTo(36);
    expect(y('middle')).toBeCloseTo((720 - 52.8) / 2);
    expect(y('bottom')).toBeCloseTo(684 - 52.8);
  });

  it('keeps a row per line of the text, in order, one line height apart', () => {
    const ops = layout('one\ntwo');
    expect(ops.rows.map((r) => r.text)).toEqual(['one', 'two']);
    expect(ops.rows[1].y - ops.rows[0].y).toBeCloseTo(40);
  });

  it('has no box at zero backing, and a box at any backing above it', () => {
    expect(layout('abcd', { backing: 0 }).box).toBeUndefined();
    expect(layout('abcd', { backing: 0.01 }).box?.opacity).toBe(0.01);
  });

  it('wraps a row wider than the box at a word, and never cuts a word', () => {
    const long = Array.from({ length: 40 }, () => 'word').join(' '); // → 159 chars, 2544 wide
    const ops = layout(long);
    expect(ops.rows.length).toBeGreaterThan(1);
    expect(ops.rows.map((r) => r.text).join(' ')).toBe(long);
    for (const row of ops.rows) expect(row.maxWidth).toBeLessThanOrEqual(1280 * 0.9 - 25.6);
  });

  it('keeps a row that is exactly as wide as the limit whole, and wraps one that is wider', () => {
    // The limit at size 32 is 1280 * 0.9 - 2 * 12.8 = 1126.4, which ten characters of 112.64 fill.
    const wide = (text: string) => text.length * 112.64;
    const rows = (text: string) =>
      captionLayout(text, style(), STAGE, wide).rows.map((r) => r.text);
    expect(rows('aaaa bbbbb')).toEqual(['aaaa bbbbb']);
    expect(rows('aaaa bbbbbb')).toEqual(['aaaa', 'bbbbbb']);
  });

  it('gives a word wider than the limit its own row, condensed to the limit by maxWidth', () => {
    const ops = layout(`aa ${'w'.repeat(200)} bb`); // → 'w'x200 is 3200 wide
    expect(ops.rows.map((r) => r.text)).toEqual(['aa', 'w'.repeat(200), 'bb']);
    expect(ops.rows[1].maxWidth).toBeCloseTo(1280 * 0.9 - 25.6);
    expect(ops.rows[0].maxWidth).toBe(32);
  });

  it('shrinks the size until the block fits the stage', () => {
    const small = layout(Array.from({ length: 14 }, (_, i) => `r${i}`).join('\n'), { size: 48 });
    expect(small.size).toBe(34); // → 48, 43, 38, 34: each step a tenth off, the first that fits
    const last = small.rows.at(-1)!;
    expect(last.y + small.size * 0.625).toBeLessThanOrEqual(720 * 0.95 + 1e-6);
    expect(small.rows[0].y - small.size * 0.625).toBeGreaterThanOrEqual(36 - 1e-6);
  });

  describe('a block too tall at half the size', () => {
    const inside = (ops: ReturnType<typeof layout>, lines: number) => {
      const half = ops.size * 0.625;
      expect(ops.rows).toHaveLength(lines);
      expect(ops.rows[0].y - half).toBeGreaterThanOrEqual(0);
      expect(ops.rows.at(-1)!.y + half).toBeLessThanOrEqual(720 + 1e-6);
      expect(ops.box!.y).toBeGreaterThanOrEqual(0);
      expect(ops.box!.y + ops.box!.height).toBeLessThanOrEqual(720 + 1e-6);
    };
    const sixteen = Array.from({ length: 16 }, (_, i) => `line${i}`).join('\n');

    it('keeps shrinking past half until every line fits, whatever the position', () => {
      for (const position of ['bottom', 'middle', 'top'] as const) {
        const ops = layout(sixteen, { size: 96, position });
        expect(ops.size).toBeLessThan(48);
        inside(ops, 16);
        expect(ops.rows.map((r) => r.text)).toEqual(sixteen.split('\n'));
      }
    });

    it('keeps every word of a long wrapped text, however small it must be', () => {
      const long = Array.from({ length: 900 }, (_, i) => `w${i}`).join(' ');
      const ops = layout(long, { size: 96 });
      expect(ops.size).toBeGreaterThanOrEqual(1);
      expect(ops.rows.map((r) => r.text).join(' ')).toBe(long);
      expect(ops.rows[0].y - ops.size * 0.625).toBeGreaterThanOrEqual(0);
      expect(ops.rows.at(-1)!.y + ops.size * 0.625).toBeLessThanOrEqual(720 + 1e-6);
    });

    it('keeps a top block that is just under the stage height inside the stage', () => {
      // 560 rows at size 1 are 700.4 tall: the top margin of 36 would push the box past the bottom.
      const ops = layout(Array.from({ length: 560 }, (_, i) => `l${i}`).join('\n'), {
        size: 96,
        position: 'top',
      });
      expect(ops.size).toBe(1);
      expect(ops.box!.y + ops.box!.height).toBeLessThanOrEqual(720 + 1e-6);
    });

    it('scales rows and box together under one pixel when even size 1 cannot fit the block', () => {
      // 600 rows of one letter are 1,199 characters, so the parser accepts them; at size 1 they
      // are 750.4 tall, taller than the stage.
      const rows = Array.from({ length: 600 }, () => 'x').join('\n');
      for (const position of ['bottom', 'middle', 'top'] as const) {
        const ops = layout(rows, { size: 96, position });
        expect(ops.size).toBeGreaterThan(0);
        expect(ops.size).toBeLessThan(1);
        inside(ops, 600);
        expect(ops.rows[1].y - ops.rows[0].y).toBeCloseTo(ops.size * 1.25);
        expect(ops.box!.radius).toBeCloseTo(ops.size * 0.2);
      }
    });
  });

  it('keeps the colour, and rounds the corners with the size', () => {
    const ops = layout('abcd', { color: '#ffcc00' });
    expect(ops.color).toBe('#ffcc00');
    expect(ops.box!.radius).toBeCloseTo(6.4);
  });

  it('lays a square stage out on its own size', () => {
    const ops = captionLayout(
      'abcd',
      style({ position: 'top' }),
      { width: 720, height: 720 },
      measure,
    );
    expect(ops.rows[0].x).toBe(360);
  });
});

type Call = [string, ...unknown[]];
// A canvas context that records what is called on it and what is set.
function recorder() {
  const calls: Call[] = [];
  const state: Record<string, unknown> = {};
  const context = new Proxy(
    {},
    {
      get: (_, name: string) =>
        name === 'measureText'
          ? (text: string) => ({
              width: measure(text, Number(String(state.font).match(/(\d+)px/)![1])),
            })
          : (...args: unknown[]) => calls.push([name, ...args]),
      set: (_, name: string, value) => {
        state[name] = value;
        calls.push([`set ${name}`, value]);
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { context, calls };
}
const draws = (calls: Call[]) => calls.filter(([name]) => name === 'fillText');

describe('paintCaptions', () => {
  const paint = (c: Captions | undefined, frame: number) => {
    const { context, calls } = recorder();
    paintCaptions(context, c, frame, STAGE);
    return calls;
  };

  it('draws nothing for no captions, hidden ones, empty ones or a frame between captions', () => {
    expect(paint(undefined, 12)).toEqual([]);
    expect(paint(captions({ hidden: true }), 12)).toEqual([]);
    expect(paint(captions({ items: [] }), 12)).toEqual([]);
    for (const frame of [0, 9, 20, 25, 29, 40, 99]) expect(paint(captions(), frame)).toEqual([]);
  });

  it('draws the caption active at the frame, the end being exclusive', () => {
    expect(draws(paint(captions(), 10)).map((c) => c[1])).toEqual(['hello']);
    expect(draws(paint(captions(), 19)).map((c) => c[1])).toEqual(['hello']);
    expect(draws(paint(captions(), 30)).map((c) => c[1])).toEqual(['bye']);
  });

  it('draws the backing before the text, with the style, and passes each row its maxWidth', () => {
    const calls = paint(captions({ style: style({ color: '#ffcc00', backing: 0.5 }) }), 12);
    const names = calls.map(([name]) => name);
    expect(names.indexOf('fill')).toBeLessThan(names.indexOf('fillText'));
    expect(calls).toContainEqual(['set fillStyle', 'rgba(0, 0, 0, 0.5)']);
    expect(calls).toContainEqual(['set fillStyle', '#ffcc00']);
    const [, text, x, , maxWidth] = draws(calls)[0];
    expect([text, x, maxWidth]).toEqual(['hello', 640, 5 * 32 * 0.5]);
    expect(names[0]).toBe('save');
    expect(names.at(-1)).toBe('restore');
  });

  it('draws no backing at zero opacity, and the speaker only when the style asks', () => {
    const plain = paint(captions({ style: style({ backing: 0 }) }), 12);
    expect(plain.some(([name]) => name === 'fill')).toBe(false);
    const spoken = paint(captions({ style: style({ showSpeaker: true }) }), 12);
    expect(draws(spoken)[0][1]).toBe('Ann: hello');
  });
});

describe('the glyphs captions need', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists the text of every caption and every speaker once', () => {
    const glyphs = captionGlyphs(
      captions({
        items: [
          { id: 'a', start: 0, duration: 5, text: 'ŁŘ', speaker: 'Žofie' },
          { id: 'b', start: 5, duration: 5, text: 'Ł\nx' },
        ],
      }),
    );
    for (const char of ['Ł', 'Ř', 'Ž', 'o', 'f', 'i', 'e', 'x']) expect(glyphs).toContain(char);
    expect(glyphs.split('Ł').length - 1).toBe(1);
    expect(glyphs).not.toContain('\n');
  });

  it('asks for those glyphs in the caption font, and for nothing when none show', async () => {
    const load = vi.fn<(font: string, text: string) => Promise<FontFace[]>>(() =>
      Promise.resolve([]),
    );
    vi.stubGlobal('document', { fonts: { load } });
    await loadCaptionFont(undefined);
    await loadCaptionFont(captions({ hidden: true }));
    expect(load).not.toHaveBeenCalled();
    await loadCaptionFont(
      captions({ items: [{ id: 'a', start: 0, duration: 5, text: 'ŁŘ', speaker: 'Žofie' }] }),
    );
    expect(load).toHaveBeenCalledTimes(1);
    const [font, text] = load.mock.calls[0];
    expect(font).toBe('700 32px "Public Sans", sans-serif');
    for (const char of ['Ł', 'Ř', 'Ž']) expect(text).toContain(char);
  });
});
