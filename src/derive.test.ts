import { describe, expect, it } from 'vitest';
import { rebaseSpans, sliceEdit } from './derive';
import type { Edit } from './project';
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
