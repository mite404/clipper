import { describe, expect, it } from 'vitest';
import { rangeOfPoints, teaserOf, usedAssets } from './derive-project';
import { sliceEdit } from './derive';
import { parseProject, type Edit } from './project';
import { DEFAULT_SUBTITLE_STYLE } from './subtitle-style';
import { DEFAULT_TRACKS, type Clip } from './timeline-model';

const clip = (over: Partial<Clip> & Pick<Clip, 'id' | 'track'>): Clip => ({
  assetId: 'a',
  start: 0,
  duration: 300,
  offset: 0,
  ...over,
});
const base = (over: Partial<Edit> = {}): Edit => ({
  clips: [
    clip({ id: 'c1', track: 'screen' }),
    clip({ id: 'c2', track: 'camera', linkId: 'L' }),
    clip({ id: 'c3', track: 'screen', assetId: 'b', start: 300, duration: 100, linkId: 'L' }),
  ],
  zooms: [{ id: 'z1', start: 50, duration: 60, scale: 2, x: 40, y: 60, rampIn: 10, rampOut: 10 }],
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
  tracks: DEFAULT_TRACKS,
  chapters: [{ frame: 100, title: 'x' }],
  captions: {
    style: DEFAULT_SUBTITLE_STYLE,
    items: [{ id: 'k1', start: 60, duration: 60, text: 'hello there friend', clipId: 'c1' }],
  },
  ...over,
});

// A project file for an edit, as Save writes one: version 5 carries the registry and clip links.
const media = ['a', 'b'].map((id) => ({
  id,
  name: `${id}.mp4`,
  data: 'data:video/mp4;base64,AAAA',
}));
const file = (edit: Edit) =>
  JSON.stringify({
    version: 5,
    fps: 30,
    ...edit,
    media,
    muted: [],
    solo: [],
    locked: [],
    selectedTracks: [],
  });

describe('a derived edit is a project Open accepts', () => {
  it('reads back a slice and a teaser of repeated and different ranges, whole', () => {
    const slice = sliceEdit(base(), { start: 40, end: 200 }).edit;
    expect(parseProject(file(slice)).edit).toEqual(slice);
    const teaser = teaserOf(base(), [
      { start: 40, end: 200 },
      { start: 40, end: 200 },
      { start: 280, end: 350 },
    ]);
    expect(parseProject(file(teaser)).edit).toEqual(teaser);
    // The repeated range's linked clips stay two links, not one.
    expect(new Set(teaser.clips.flatMap((c) => (c.linkId ? [c.linkId] : []))).size).toBeGreaterThan(
      1,
    );
  });
});

describe('rangeOfPoints', () => {
  const end = 400;
  it('ends one frame after the Out point, which includes the frame it is set on', () => {
    expect(rangeOfPoints({ in: 10, out: 20 }, end)).toEqual({ start: 10, end: 21 });
    expect(rangeOfPoints({ in: 10, out: 10 }, end)).toEqual({ start: 10, end: 11 });
  });

  it('takes the start or the end of the sequence for a point that is not set, and none for neither', () => {
    expect(rangeOfPoints({ in: 10, out: null }, end)).toEqual({ start: 10, end });
    expect(rangeOfPoints({ in: null, out: 20 }, end)).toEqual({ start: 0, end: 21 });
    expect(rangeOfPoints({ in: null, out: null }, end)).toBeNull();
  });

  it('stops at the sequence end, and refuses In after Out or In past the end', () => {
    expect(rangeOfPoints({ in: 10, out: end - 1 }, end)).toEqual({ start: 10, end });
    expect(rangeOfPoints({ in: 10, out: 999 }, end)).toEqual({ start: 10, end });
    expect(rangeOfPoints({ in: 21, out: 20 }, end)).toBeNull();
    expect(rangeOfPoints({ in: end, out: null }, end)).toBeNull();
    expect(rangeOfPoints({ in: null, out: 0 }, end)).toEqual({ start: 0, end: 1 });
  });

  it('refuses a negative or fractional frame, which no range holds', () => {
    for (const points of [
      { in: -1, out: 3 },
      { in: -1, out: null },
      { in: 2, out: -1 },
      { in: null, out: -1 },
      { in: 1.5, out: 8 },
      { in: 2, out: 7.5 },
      { in: Number.NaN, out: null },
    ])
      expect(rangeOfPoints(points, 10)).toBeNull();
    expect(rangeOfPoints({ in: 0, out: 3 }, 10)).toEqual({ start: 0, end: 4 });
  });

  it('is a range sliceEdit accepts, at the last frame of the sequence', () => {
    const range = rangeOfPoints({ in: 399, out: 399 }, end)!;
    expect(sliceEdit(base(), range).frames).toBe(1);
  });
});

describe('usedAssets', () => {
  it('keeps the assets a derived edit uses, in library order', () => {
    const library = [{ id: 'b' }, { id: 'unused' }, { id: 'a' }];
    expect(usedAssets(base(), library)).toEqual([{ id: 'b' }, { id: 'a' }]);
    // A range that only touches clips of `a` leaves `b` out.
    const slice = sliceEdit(base(), { start: 0, end: 100 }).edit;
    expect(usedAssets(slice, library)).toEqual([{ id: 'a' }]);
  });
});

describe('teaserOf', () => {
  it('joins the ranges in the order given, each part as long as its range', () => {
    const teaser = teaserOf(base(), [
      { start: 280, end: 350 },
      { start: 0, end: 30 },
    ]);
    const screens = teaser.clips.filter((c) => c.track === 'screen');
    expect(screens.map((c) => [c.assetId, c.start, c.duration])).toEqual([
      ['a', 0, 20],
      ['b', 20, 50],
      ['a', 70, 30],
    ]);
  });

  it('keeps whatever layout aspect the edit has', () => {
    const square = base({ layout: { ...base().layout, aspect: 'square' } });
    expect(teaserOf(square, [{ start: 0, end: 50 }]).layout.aspect).toBe('square');
  });

  it('names the range a slice refuses', () => {
    const ranges = [
      { start: 0, end: 50 },
      { start: 100, end: 100 },
    ];
    expect(() => teaserOf(base(), ranges)).toThrow('Range 2: A range cannot be empty or reversed.');
    expect(() => teaserOf(base(), [{ start: 0, end: 999 }])).toThrow(/^Range 1: .*past the end/);
    expect(() => teaserOf(base(), [])).toThrow('A program needs at least one part.');
  });

  it('refuses a last range that ends in a gap, which playback would cut off, and names it', () => {
    // Clips at [0,10) and [100,110): a final range [0,20) holds only 10 playable frames.
    const gappy = base({
      clips: [
        clip({ id: 'g1', track: 'screen', duration: 10 }),
        clip({ id: 'g2', track: 'screen', start: 100, duration: 10 }),
      ],
      captions: undefined,
      chapters: [{ frame: 17, title: 'late' }],
    });
    const last = [{ start: 0, end: 20 }];
    expect(() => teaserOf(gappy, last)).toThrow(
      /^Range 1: ends 10 frames after its last clip, in a gap/,
    );
    expect(() => teaserOf(gappy, [{ start: 0, end: 50 }, ...last])).toThrow(/^Range 2: .*gap/);
    // A gap inside the teaser is fine, and so is a last range that ends on its last clip.
    expect(
      teaserOf(gappy, [...last.map((r) => ({ ...r, end: 10 })), { start: 100, end: 110 }]).clips,
    ).toHaveLength(2);
    expect(
      teaserOf(gappy, [
        { start: 0, end: 20 },
        { start: 100, end: 110 },
      ]).clips,
    ).toHaveLength(2);
    expect(teaserOf(gappy, [{ start: 0, end: 10 }]).clips).toHaveLength(1);
    expect(() => teaserOf(gappy, [{ start: 0, end: 25 }])).toThrow(/ends 15 frames after/);
    // One frame past the last clip is already a gap.
    expect(() => teaserOf(gappy, [{ start: 0, end: 11 }])).toThrow(/^Range 1: .*gap/);
  });

  it('does not change the edit it is given', () => {
    const edit = base();
    const snapshot = structuredClone(edit);
    teaserOf(edit, [{ start: 40, end: 200 }]);
    expect(edit).toStrictEqual(snapshot);
  });
});
