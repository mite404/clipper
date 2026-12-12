import { describe, expect, it } from 'vitest';
import { rebaseSpans, sliceEdit } from './derive';
import type { Edit } from './project';
import { DEFAULT_SUBTITLE_STYLE, parseCaptions, type Caption } from './subtitle-style';
import { DEFAULT_TRACKS, ZOOM_LIMITS, type Clip } from './timeline-model';

const clip = (over: Partial<Clip> & Pick<Clip, 'id' | 'track'>): Clip => ({
  assetId: 'a',
  start: 0,
  duration: 360,
  offset: 0,
  ...over,
});

const edit = (over: Partial<Edit> = {}): Edit => ({
  clips: [
    clip({ id: 's1', track: 'screen', offset: 10 }),
    clip({ id: 'c1', track: 'camera', offset: 5 }),
    clip({ id: 'a1', track: 'voice', start: 20, duration: 300, offset: 0, gain: -3 }),
  ],
  zooms: [],
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
  tracks: DEFAULT_TRACKS,
  ...over,
});

const zoom = (id: string, start: number, duration: number) => ({
  id,
  start,
  duration,
  scale: 2,
  x: 40,
  y: 60,
  rampIn: 10,
  rampOut: 12,
});

describe('rebaseSpans', () => {
  it('clips each span to the range and shifts it to start at the range start', () => {
    const range = { start: 60, end: 200 };
    const spans = [
      { id: 'before', start: 0, duration: 60 }, // → ends exactly at the range start
      { id: 'cross-in', start: 40, duration: 60 },
      { id: 'inside', start: 100, duration: 20 },
      { id: 'cross-out', start: 180, duration: 60 },
      { id: 'after', start: 200, duration: 30 }, // → starts exactly at the range end
    ];
    expect(rebaseSpans(spans, range)).toEqual([
      { id: 'cross-in', start: 0, duration: 40 },
      { id: 'inside', start: 40, duration: 20 },
      { id: 'cross-out', start: 120, duration: 20 },
    ]);
  });

  it('drops a span that clipping leaves under the minimum, and keeps one exactly at it', () => {
    const range = { start: 100, end: 200 };
    const spans = [
      { id: 'short', start: 97, duration: 8 }, // → 5 frames left
      { id: 'exact', start: 94, duration: 12 }, // → 6 frames left
    ];
    expect(rebaseSpans(spans, range, 6).map((s) => s.id)).toEqual(['exact']);
    expect(rebaseSpans(spans, range, 1).map((s) => s.id)).toEqual(['short', 'exact']);
  });

  it('drops a span that only touches an edge or is empty, even with no minimum', () => {
    const range = { start: 100, end: 200 };
    const spans = [
      { id: 'ends-at-start', start: 40, duration: 60 },
      { id: 'starts-at-end', start: 200, duration: 30 },
      { id: 'empty-inside', start: 150, duration: 0 },
      { id: 'empty-at-start', start: 100, duration: 0 },
      { id: 'kept', start: 150, duration: 10 },
    ];
    expect(rebaseSpans(spans, range, 0).map((s) => s.id)).toEqual(['kept']);
  });
});

describe('sliceEdit', () => {
  it('cuts a clip that crosses the start, advancing its source offset by the cut frames', () => {
    const { edit: out, frames } = sliceEdit(edit(), { start: 60, end: 180 });
    const screen = out.clips.find((c) => c.track === 'screen')!;
    expect([screen.start, screen.duration, screen.offset]).toEqual([0, 120, 70]);
    expect(frames).toBe(120);
  });

  it('keeps every clip on the same source frame at the same moment, whatever its track', () => {
    const source = edit();
    const range = { start: 100, end: 250 };
    const { edit: out } = sliceEdit(source, range);
    expect(out.clips).toHaveLength(3);
    for (const kept of out.clips) {
      const original = source.clips.find((c) => c.id === (kept.originId ?? kept.id))!;
      // source frame = offset + (timeline frame - start), before and after the move by `start`
      expect(kept.offset - kept.start).toBe(original.offset - original.start + range.start);
      expect(kept.start).toBeGreaterThanOrEqual(0);
      expect(kept.start + kept.duration).toBeLessThanOrEqual(range.end - range.start);
      expect(kept.track).toBe(original.track);
    }
  });

  it('starts a clip that begins inside the range at its offset from the start, and trims one that ends inside', () => {
    const { edit: out } = sliceEdit(edit(), { start: 10, end: 200 });
    const voice = out.clips.find((c) => c.track === 'voice')!;
    expect([voice.start, voice.duration, voice.offset, voice.gain]).toEqual([10, 180, 0, -3]);
  });

  it('keeps a clip that ends exactly at the range end whole, and drops ones that only touch it', () => {
    const source = edit({
      clips: [
        clip({ id: 'a', track: 'screen', start: 0, duration: 100 }),
        clip({ id: 'b', track: 'screen', start: 100, duration: 100 }),
        clip({ id: 'c', track: 'screen', start: 200, duration: 100 }),
      ],
    });
    const { edit: out } = sliceEdit(source, { start: 100, end: 200 });
    expect(out.clips.map((c) => [c.id, c.start, c.duration])).toEqual([['b', 0, 100]]);
  });

  it("clips zooms to the range, keeps a crossing zoom's authored ramps, and drops one left short", () => {
    const source = edit({
      zooms: [
        zoom('out', 0, 40), // → wholly before the range
        zoom('in', 40, 60), // → crosses the start
        zoom('mid', 100, 30),
        zoom('end', 180, 60), // → crosses the end
      ],
    });
    const { edit: out } = sliceEdit(source, { start: 60, end: 200 });
    expect(out.zooms.map((z) => [z.id, z.start, z.duration])).toEqual([
      ['in', 0, 40],
      ['mid', 40, 30],
      ['end', 120, 20],
    ]);
    // A cut edge becomes a fresh ramp: the authored ramp lengths are kept, not reset.
    expect(out.zooms[0]).toMatchObject({ scale: 2, x: 40, y: 60, rampIn: 10, rampOut: 12 });
    const stubbed = edit({ zooms: [zoom('stub', 57, ZOOM_LIMITS.minFrames + 2)] });
    expect(sliceEdit(stubbed, { start: 60, end: 200 }).edit.zooms).toEqual([]);
    const exact = edit({ zooms: [zoom('exact', 55, ZOOM_LIMITS.minFrames + 5)] });
    expect(sliceEdit(exact, { start: 60, end: 200 }).edit.zooms[0]).toMatchObject({
      start: 0,
      duration: ZOOM_LIMITS.minFrames,
    });
  });

  it('shifts the chapters inside the range, puts one at the start on frame 0, and drops the rest', () => {
    const source = edit({
      chapters: [
        { frame: 10, title: 'before' },
        { frame: 60, title: 'at start' },
        { frame: 100, title: 'inside' },
        { frame: 180, title: 'at end' },
      ],
    });
    const { edit: out } = sliceEdit(source, { start: 60, end: 180 });
    expect(out.chapters).toEqual([
      { frame: 0, title: 'at start' },
      { frame: 40, title: 'inside' },
    ]);
  });

  it('leaves no chapters field when none survive, as an edit without chapters has none', () => {
    const source = edit({ chapters: [{ frame: 10, title: 'early' }] });
    expect('chapters' in sliceEdit(source, { start: 60, end: 180 }).edit).toBe(false);
    expect('chapters' in sliceEdit(edit(), { start: 60, end: 180 }).edit).toBe(false);
  });

  it('copies the layout and the track registry unchanged', () => {
    const source = edit({
      layout: { ...edit().layout, mode: 'pip', corner: 'top-left', fill: '#112233' },
    });
    const { edit: out } = sliceEdit(source, { start: 30, end: 90 });
    expect(out.layout).toEqual(source.layout);
    expect(out.tracks).toEqual(source.tracks);
  });

  it('leaves its input untouched, and shares no object with the result', () => {
    const source = edit({
      zooms: [zoom('z', 70, 40)],
      chapters: [{ frame: 80, title: 'c' }],
    });
    const snapshot = structuredClone(source);
    const { edit: out } = sliceEdit(source, { start: 60, end: 180 });
    expect(source).toEqual(snapshot);
    out.layout.radius = 1;
    out.clips[0]!.gain = 9;
    out.zooms[0]!.scale = 3;
    out.chapters![0]!.title = 'changed';
    out.tracks[0]!.label = 'changed';
    expect(source).toEqual(snapshot);
  });

  it('slices the whole sequence into an equal edit shifted by nothing', () => {
    const source = edit({ zooms: [zoom('z', 70, 40)] });
    const { edit: out, frames } = sliceEdit(source, { start: 0, end: 360 });
    expect(frames).toBe(360);
    expect(out.clips).toEqual(source.clips);
    expect(out.zooms).toEqual(source.zooms);
  });

  it('gives a clip piece an ID no kept zoom owns, since selection is one namespace', () => {
    // Cutting s1 at frame 100 names its right half `s1-100`, which this zoom already holds.
    const source = edit({ zooms: [zoom('s1-100', 150, 30)] });
    const { edit: out } = sliceEdit(source, { start: 100, end: 250 });
    const ids = [...out.clips.map((c) => c.id), ...out.zooms.map((z) => z.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(out.zooms.map((z) => z.id)).toEqual(['s1-100']);
    // The renamed piece is still the cut right half of s1.
    const piece = out.clips.find((c) => c.originId === 's1')!;
    expect([piece.id, piece.start, piece.duration, piece.offset]).toEqual([
      's1-100.2',
      0,
      150,
      110,
    ]);
  });

  it('keeps the plain piece ID when no kept zoom owns it, and ignores a dropped zoom', () => {
    const dropped = edit({ zooms: [zoom('s1-100', 0, 40)] }); // → outside the range
    const { edit: out } = sliceEdit(dropped, { start: 100, end: 250 });
    expect(out.clips.map((c) => c.id).sort()).toEqual(['a1-100', 'c1-100', 's1-100']);
  });

  it('measures the sequence end of a very large edit without overflowing the stack', () => {
    const clips = Array.from({ length: 200_000 }, (_, i) =>
      clip({ id: `c${i}`, track: 'screen', start: i, duration: 1 }),
    );
    const { frames } = sliceEdit(edit({ clips }), { start: 0, end: 200_000 });
    expect(frames).toBe(200_000);
  });

  describe('captions', () => {
    const voice = clip({ id: 'v', track: 'voice', start: 0, duration: 600 });
    const caption = (over: Partial<Caption> & Pick<Caption, 'id' | 'start'>): Caption => ({
      duration: 60,
      text: 'hello there',
      clipId: 'v',
      ...over,
    });
    const withCaptions = (items: Caption[], zooms: Edit['zooms'] = []) =>
      edit({
        clips: [voice],
        zooms,
        captions: { style: { ...DEFAULT_SUBTITLE_STYLE, size: 40 }, items, hidden: true },
      });
    const placed = (out: Edit) => out.captions?.items.map((c) => [c.id, c.start, c.duration]);

    it('moves a caption inside the range with the footage it was built from', () => {
      const { edit: out } = sliceEdit(withCaptions([caption({ id: 'c1', start: 300 })]), {
        start: 200,
        end: 400,
      });
      expect(placed(out)).toEqual([['c1', 100, 60]]);
      // The result is a valid captions block: in order, no overlap, and it keeps its style.
      expect(parseCaptions(out.captions)).toEqual(out.captions);
      expect(out.captions).toMatchObject({ style: { size: 40 }, hidden: true });
    });

    it('drops captions outside the range and cuts one that crosses an edge, text in proportion', () => {
      const source = withCaptions([
        caption({ id: 'before', start: 100, duration: 60 }),
        caption({ id: 'cross-in', start: 180, duration: 80, text: 'a b c d' }), // → 25% cut off
        caption({ id: 'cross-out', start: 380, duration: 80, text: 'w x y z' }), // → 25% kept
        caption({ id: 'after', start: 450, duration: 60 }),
      ]);
      const { edit: out } = sliceEdit(source, { start: 200, end: 400 });
      expect(out.captions?.items.map((c) => [c.id, c.start, c.duration, c.text])).toEqual([
        ['cross-in', 0, 60, 'b c d'],
        ['cross-out', 180, 20, 'w'],
      ]);
    });

    it('relinks every caption to a clip the slice kept', () => {
      // The range cuts v at 200 and 400; the caption at 300 sits on the piece between.
      const { edit: out } = sliceEdit(withCaptions([caption({ id: 'c1', start: 300 })]), {
        start: 200,
        end: 400,
      });
      const ids = out.clips.map((c) => c.id);
      expect(out.captions?.items.every((c) => ids.includes(c.clipId!))).toBe(true);
    });

    it("follows a clip piece renamed away from a zoom's ID", () => {
      // v is cut at 100, so its right half is `v-100`, which this zoom already owns.
      const source = withCaptions([caption({ id: 'c1', start: 150 })], [zoom('v-100', 200, 30)]);
      const { edit: out } = sliceEdit(source, { start: 100, end: 300 });
      expect(out.clips.map((c) => c.id)).toEqual(['v-100.2']);
      expect(out.captions?.items[0]).toMatchObject({ id: 'c1', clipId: 'v-100.2' });
    });

    it('adds no captions to an edit that had none, and keeps the style when none survive', () => {
      expect('captions' in sliceEdit(edit(), { start: 60, end: 180 }).edit).toBe(false);
      const { edit: out } = sliceEdit(withCaptions([caption({ id: 'c1', start: 500 })]), {
        start: 0,
        end: 100,
      });
      expect(out.captions).toMatchObject({ items: [], style: { size: 40 }, hidden: true });
    });

    it('cuts the text once against the whole caption, never twice from the two edges', () => {
      // Word middles sit at 12.5%, 37.5%, 62.5% and 87.5%; [40, 60) is 40% to 60% of the caption.
      const unlinked = caption({ id: 'c1', start: 0, duration: 100, text: 'one two six ten' });
      const { clipId: _gone, ...bare } = unlinked;
      const none = sliceEdit(withCaptions([bare]), { start: 40, end: 60 }).edit;
      expect(none.captions?.items).toEqual([]);
      const some = sliceEdit(withCaptions([bare]), { start: 30, end: 70 }).edit;
      expect(some.captions?.items.map((c) => [c.start, c.duration, c.text])).toEqual([
        [0, 40, 'two six'],
      ]);
    });

    it('unlinks a hand-moved caption whose clip has no piece in the slice, and keeps it', () => {
      // `c1` sits on [30, 40) though it was built from `a` on [0, 20); only `b` is in the range.
      const source = edit({
        clips: [
          clip({ id: 'a', track: 'voice', start: 0, duration: 20 }),
          clip({ id: 'b', track: 'voice', start: 20, duration: 100 }),
        ],
        captions: {
          style: DEFAULT_SUBTITLE_STYLE,
          items: [caption({ id: 'c1', start: 30, duration: 10, clipId: 'a' })],
        },
      });
      const { edit: out } = sliceEdit(source, { start: 20, end: 90 });
      expect(out.captions?.items).toEqual([
        { id: 'c1', start: 10, duration: 10, text: 'hello there' },
      ]);
      expect(out.captions?.items[0]).not.toHaveProperty('clipId');
    });

    describe('a linked caption that runs past its clip across the slice edges', () => {
      // Saved and reopened input: `c1` is linked to c [0, 60) but spans [0, 100), over b as well.
      const crossing = () =>
        edit({
          clips: [
            clip({ id: 'c', track: 'voice', start: 0, duration: 60 }),
            clip({ id: 'b', track: 'voice', start: 60, duration: 40 }),
          ],
          captions: {
            style: DEFAULT_SUBTITLE_STYLE,
            items: [
              caption({ id: 'c1', start: 0, duration: 100, text: 'one two six ten', clipId: 'c' }),
            ],
          },
        });
      const sliced = (start: number, end: number) => {
        const { edit: out } = sliceEdit(crossing(), { start, end });
        return { out, items: out.captions!.items };
      };

      it('cuts the original caption once: [30, 70) keeps two words, not one', () => {
        const { items } = sliced(30, 70);
        expect(items.map((c) => [c.id, c.start, c.duration, c.text])).toEqual([
          ['c1', 0, 40, 'two six'],
        ]);
      });

      it('keeps the words whose middle is inside: [40, 90) keeps six and ten, not nothing', () => {
        const { items } = sliced(40, 90);
        expect(items.map((c) => [c.id, c.start, c.duration, c.text])).toEqual([
          ['c1', 0, 50, 'six ten'],
        ]);
      });

      it('links the result to the retained piece of its clip that covers most of it', () => {
        const { out, items } = sliced(30, 70);
        const piece = out.clips.find((c) => c.originId === 'c')!;
        expect([piece.start, piece.duration]).toEqual([0, 30]); // → c cut at 30, 30 of 40 covered
        expect(items[0].clipId).toBe(piece.id);
        expect(parseCaptions(out.captions)).toEqual(out.captions);
      });

      it('links by geometry, not words: [40, 90) links to c-40 though no word sits on it', () => {
        // c is cut at 40, so c-40 covers 20 of the 50 kept frames; the words 'six ten' are on b.
        const { out, items } = sliced(40, 90);
        const piece = out.clips.find((c) => c.id === 'c-40')!;
        expect([piece.start, piece.duration]).toEqual([0, 20]);
        expect(items[0]).toMatchObject({ text: 'six ten', clipId: 'c-40' });
      });

      it('links a caption moved off its clip to the nearest retained piece of that clip', () => {
        // c-30 is c's only retained piece in [30, 90); the caption sits past it, on b's footage.
        const { items } = sliced(30, 90);
        expect(items[0].clipId).toBe('c-30');
      });

      it('never links to another clip over the same footage and track', () => {
        // `other` [0, 90) and `c` [0, 60) share a track; the caption belongs to c. Cutting at 30
        // and 50 makes pieces of both; the link must be one of c's, though other's overlaps as much.
        const source = edit({
          clips: [
            clip({ id: 'other', track: 'voice', start: 0, duration: 90 }),
            clip({ id: 'c', track: 'voice', start: 0, duration: 60 }),
          ],
          captions: {
            style: DEFAULT_SUBTITLE_STYLE,
            items: [caption({ id: 'c1', start: 30, duration: 20, text: 'one two', clipId: 'c' })],
          },
        });
        const { edit: out } = sliceEdit(source, { start: 30, end: 50 });
        const [item] = out.captions!.items;
        expect(out.clips.map((c) => c.id).sort()).toEqual(['c-30', 'other-30']);
        expect(item.clipId).toBe('c-30');
      });

      it('keeps the owner through a piece cut twice, and through a zoom rename', () => {
        // c is cut at 30, then its right half again at 50: the middle piece is c's, and a zoom named
        // like it sends it to `.2`, still c's.
        const source = edit({
          clips: [
            clip({ id: 'other', track: 'voice', start: 0, duration: 90 }),
            clip({ id: 'c', track: 'voice', start: 0, duration: 120 }),
          ],
          zooms: [zoom('c-30', 35, 10)],
          captions: {
            style: DEFAULT_SUBTITLE_STYLE,
            items: [caption({ id: 'c1', start: 30, duration: 20, text: 'one two', clipId: 'c' })],
          },
        });
        const { edit: out } = sliceEdit(source, { start: 30, end: 50 });
        const [item] = out.captions!.items;
        expect(out.clips.map((c) => c.id).sort()).toEqual(['c-30.2', 'other-30']);
        expect(item.clipId).toBe('c-30.2');
      });

      it('unlinks it when no piece of its clip is in the slice', () => {
        const { items } = sliced(60, 100); // → only b is kept, c has no piece left
        expect(items[0]).toMatchObject({ id: 'c1', start: 0, duration: 40, text: 'six ten' });
        expect(items[0]).not.toHaveProperty('clipId');
      });
    });

    it('leaves the source captions untouched', () => {
      const source = withCaptions([caption({ id: 'c1', start: 300 })]);
      const snapshot = structuredClone(source);
      const { edit: out } = sliceEdit(source, { start: 200, end: 400 });
      out.captions!.items[0]!.text = 'changed';
      expect(source).toEqual(snapshot);
    });
  });

  it('rejects ranges it cannot slice, naming the problem', () => {
    const gap = edit({
      clips: [
        clip({ id: 'a', track: 'screen', start: 0, duration: 100 }),
        clip({ id: 'b', track: 'screen', start: 200, duration: 100 }),
      ],
    });
    const bad: [Edit, { start: number; end: number }, RegExp][] = [
      [edit(), { start: 100, end: 100 }, /empty|reversed/],
      [edit(), { start: 200, end: 100 }, /empty|reversed/],
      [edit(), { start: -1, end: 100 }, /whole frames/],
      [edit(), { start: 0.5, end: 100 }, /whole frames/],
      [edit(), { start: 0, end: 99.5 }, /whole frames/],
      [edit(), { start: 0, end: Number.NaN }, /whole frames/],
      [edit(), { start: 100, end: 361 }, /past the end/],
      [gap, { start: 120, end: 180 }, /no clip/],
    ];
    for (const [source, range, message] of bad)
      expect(() => sliceEdit(source, range)).toThrow(message);
    expect(() => sliceEdit(edit({ clips: [] }), { start: 0, end: 10 })).toThrow(RangeError);
    expect(() => sliceEdit(gap, { start: 120, end: 180 })).toThrow(RangeError);
  });
});

describe('sliceEdit masks', () => {
  const mask = (id: string, start: number, duration: number) =>
    ({
      id,
      kind: 'solid',
      start,
      duration,
      x: 0.1,
      y: 0.1,
      width: 0.5,
      height: 0.5,
      opacity: 1,
    }) as const;

  it('keeps an opaque mask over the range, moved to the range start', () => {
    // The review's case: a mask over [30, 60) and Save range on 30..59.
    const { edit: sliced } = sliceEdit(edit({ masks: [mask('m', 30, 30)] }), {
      start: 30,
      end: 60,
    });
    expect(sliced.masks).toEqual([mask('m', 0, 30)]);
  });

  it('cuts a mask that crosses an edge, drops one outside, and leaves no field when none is left', () => {
    const masks = [mask('in', 20, 20), mask('out', 200, 30), mask('tail', 80, 40)];
    const { edit: sliced } = sliceEdit(edit({ masks }), { start: 30, end: 100 });
    expect(sliced.masks?.map((m) => [m.id, m.start, m.duration])).toEqual([
      ['in', 0, 10],
      ['tail', 50, 20],
    ]);
    const { edit: none } = sliceEdit(edit({ masks: [mask('out', 200, 30)] }), {
      start: 0,
      end: 100,
    });
    expect('masks' in none).toBe(false);
  });

  it('keeps a piece cut short exactly as cut, never widening its window', () => {
    // The review's case: opaque spotlights left over [30, 60) and right over [60, 90). The range
    // 58..79 keeps 2 frames of the left one; grown to 6 it would open the left window over
    // frames that show only the right one.
    const spot = (id: string, start: number, x: number) => ({
      ...mask(id, start, 30),
      kind: 'spotlight' as const,
      x,
      width: 0.5,
    });
    const { edit: sliced } = sliceEdit(
      edit({ masks: [spot('left', 30, 0), spot('right', 60, 0.5)] }),
      {
        start: 58,
        end: 80,
      },
    );
    expect(sliced.masks?.map((m) => [m.id, m.start, m.duration])).toEqual([
      ['left', 0, 2],
      ['right', 2, 20],
    ]);
  });
});
