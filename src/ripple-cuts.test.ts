import { describe, expect, it } from 'vitest';
import { createCaptions } from './caption-edit';
import type { Edit } from './project';
import { rippleRemove } from './ripple-cuts';
import { DEFAULT_TRACKS, type Clip } from './timeline-model';

const clip = (over: Partial<Clip> & Pick<Clip, 'id'>): Clip => ({
  assetId: 'v',
  track: 'voice',
  start: 0,
  duration: 300,
  offset: 0,
  ...over,
});
const edit = (over: Partial<Edit> = {}): Edit => ({
  clips: [clip({ id: 'a' })],
  zooms: [],
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
  tracks: DEFAULT_TRACKS,
  ...over,
});
const span = (c: Clip) => [c.id, c.track, c.start, c.duration, c.offset];

describe('rippleRemove clips', () => {
  it('cuts a clip around the range and closes the gap, keeping the source offsets', () => {
    const out = rippleRemove(edit(), [{ start: 100, end: 130 }]);
    expect(out.clips.map(span)).toEqual([
      ['a', 'voice', 0, 100, 0],
      ['a-100-130', 'voice', 100, 170, 130],
    ]);
  });

  it('ripples every track: a music bed is cut and a later clip moves up by the gap', () => {
    const out = rippleRemove(
      edit({
        clips: [
          clip({ id: 'a', duration: 100 }),
          clip({ id: 'm', track: 'audio', assetId: 'm', duration: 300 }),
          clip({ id: 'z', track: 'screen', assetId: 's', start: 200, duration: 50, offset: 7 }),
        ],
      }),
      [{ start: 40, end: 70 }],
    );
    expect(out.clips.map(span)).toEqual([
      ['a', 'voice', 0, 40, 0],
      ['a-40-70', 'voice', 40, 30, 70],
      ['m', 'audio', 0, 40, 0],
      ['m-40-70', 'audio', 40, 230, 70],
      ['z', 'screen', 170, 50, 7],
    ]);
  });

  it('drops a clip inside the range and trims one that starts in it', () => {
    const out = rippleRemove(
      edit({
        clips: [
          clip({ id: 'in', track: 'screen', start: 105, duration: 10 }),
          clip({ id: 'half', track: 'audio', start: 110, duration: 100, offset: 5 }),
        ],
      }),
      [{ start: 100, end: 130 }],
    );
    expect(out.clips.map(span)).toEqual([['half-130', 'audio', 100, 80, 25]]);
  });

  it('keeps linked pieces in sync: both right halves share one fresh link, apart from the left', () => {
    const out = rippleRemove(
      edit({
        clips: [
          clip({ id: 'v', track: 'screen', duration: 200, linkId: 'L' }),
          clip({ id: 'au', track: 'audio', duration: 200, linkId: 'L' }),
        ],
      }),
      [{ start: 50, end: 80 }],
    );
    const by = (id: string) => out.clips.find((c) => c.id === id)!;
    expect([by('v-50-80').start, by('au-50-80').start]).toEqual([50, 50]);
    expect(by('v').linkId).toBe('L');
    expect(by('au').linkId).toBe('L');
    expect(by('v-50-80').linkId).toBeDefined();
    expect(by('v-50-80').linkId).toBe(by('au-50-80').linkId);
    expect(by('v-50-80').linkId).not.toBe('L');
  });

  it('applies several ranges as one, whatever their order, merging ranges that overlap or touch', () => {
    const together = rippleRemove(edit(), [
      { start: 200, end: 230 },
      { start: 100, end: 130 },
    ]);
    const stepwise = rippleRemove(rippleRemove(edit(), [{ start: 200, end: 230 }]), [
      { start: 100, end: 130 },
    ]);
    expect(together.clips.map(span)).toEqual(stepwise.clips.map(span));
    expect(together.clips.map((c) => c.duration)).toEqual([100, 70, 70]);
    const merged = rippleRemove(edit(), [
      { start: 120, end: 140 },
      { start: 100, end: 120 },
      { start: 110, end: 125 },
    ]);
    const one = rippleRemove(edit(), [{ start: 100, end: 140 }]).clips.map(span);
    expect(merged.clips.map(span)).toEqual(one);
    // One range inside another, and one that only touches: each is one cut, not a gap too many.
    const nested = rippleRemove(edit(), [
      { start: 100, end: 140 },
      { start: 110, end: 120 },
    ]);
    expect(nested.clips.map(span)).toEqual(one);
    const touching = rippleRemove(edit(), [
      { start: 100, end: 120 },
      { start: 120, end: 140 },
    ]);
    expect(touching.clips.map(span)).toEqual(one);
  });

  it('leaves the edit alone for no ranges, an empty or reversed range, or one past the end', () => {
    const base = edit();
    expect(rippleRemove(base, [])).toBe(base);
    expect(rippleRemove(base, [{ start: 50, end: 50 }])).toBe(base);
    expect(rippleRemove(base, [{ start: 90, end: 60 }])).toBe(base);
    expect(rippleRemove(base, [{ start: 400, end: 450 }]).clips.map(span)).toEqual(
      base.clips.map(span),
    );
  });

  it('removes a range that reaches the end or the start of a clip without leaving a sliver', () => {
    expect(rippleRemove(edit(), [{ start: 270, end: 300 }]).clips.map(span)).toEqual([
      ['a', 'voice', 0, 270, 0],
    ]);
    expect(rippleRemove(edit(), [{ start: 0, end: 30 }]).clips.map(span)).toEqual([
      ['a-30', 'voice', 0, 270, 30],
    ]);
  });

  it('does not change its input and refuses frames that are not whole', () => {
    const base = edit();
    const snapshot = structuredClone(base);
    rippleRemove(base, [{ start: 100, end: 130 }]);
    expect(base).toStrictEqual(snapshot);
    expect(() => rippleRemove(base, [{ start: 1.5, end: 20 }])).toThrow(RangeError);
    expect(() => rippleRemove(base, [{ start: -5, end: 20 }])).toThrow(RangeError);
    expect(() => rippleRemove(base, [{ start: 5, end: Infinity }])).toThrow(RangeError);
  });
});

describe('rippleRemove zooms and chapters', () => {
  const zoom = (id: string, start: number, duration: number) => ({
    id,
    start,
    duration,
    scale: 2,
    x: 50,
    y: 50,
  });

  it('shifts later zooms, shortens one that spans or overlaps the range and drops what is left too short', () => {
    const out = rippleRemove(
      edit({
        zooms: [
          zoom('before', 10, 20),
          zoom('after', 200, 40),
          zoom('spans', 60, 100),
          zoom('inside', 105, 20),
          zoom('tail', 90, 20), // ends at 110, 10 inside the range: 10 frames stay
          zoom('head', 120, 15), // starts at 120, 10 frames inside, 5 left, under the minimum
        ],
      }),
      [{ start: 100, end: 130 }],
    );
    const by = (id: string) => out.zooms.find((z) => z.id === id);
    expect([by('before')!.start, by('before')!.duration]).toEqual([10, 20]);
    expect(by('after')!.start).toBe(170);
    expect([by('spans')!.start, by('spans')!.duration]).toEqual([60, 70]);
    expect(by('inside')).toBeUndefined();
    expect([by('tail')!.start, by('tail')!.duration]).toEqual([90, 10]);
    expect(by('head')).toBeUndefined();
  });

  it('keeps a zoom with exactly the minimum length left', () => {
    const out = rippleRemove(edit({ zooms: [zoom('z', 94, 36)] }), [{ start: 100, end: 130 }]);
    expect([out.zooms[0].start, out.zooms[0].duration]).toEqual([94, 6]);
  });

  it('starts a zoom that began inside the range at the cut', () => {
    const out = rippleRemove(edit({ zooms: [zoom('z', 110, 60)] }), [{ start: 100, end: 130 }]);
    expect([out.zooms[0].start, out.zooms[0].duration]).toEqual([100, 40]);
  });

  it('moves chapters up, pulls ones inside the range to the cut and keeps one chapter per frame', () => {
    const out = rippleRemove(
      edit({
        chapters: [
          { frame: 10, title: 'One' },
          { frame: 100, title: 'At the cut' },
          { frame: 115, title: 'Inside' },
          { frame: 130, title: 'At the end' },
          { frame: 200, title: 'Later' },
        ],
      }),
      [{ start: 100, end: 130 }],
    );
    expect(out.chapters).toEqual([
      { frame: 10, title: 'One' },
      { frame: 100, title: 'At the cut' },
      { frame: 170, title: 'Later' },
    ]);
    expect(rippleRemove(edit(), [{ start: 100, end: 130 }])).not.toHaveProperty('chapters');
  });
});

describe('rippleRemove masks', () => {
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
  const spans = (out: Edit) => out.masks?.map((m) => [m.id, m.start, m.duration]);

  it('shortens a mask the range cuts through, so it still covers what it covered on both sides', () => {
    expect(
      spans(rippleRemove(edit({ masks: [mask('m', 30, 30)] }), [{ start: 40, end: 50 }])),
    ).toEqual([['m', 30, 20]]);
  });

  it('drops a mask wholly inside the range, moves a later one up and keeps an earlier one', () => {
    const masks = [mask('before', 0, 20), mask('inside', 42, 6), mask('after', 70, 30)];
    expect(spans(rippleRemove(edit({ masks }), [{ start: 40, end: 50 }]))).toEqual([
      ['before', 0, 20],
      ['after', 60, 30],
    ]);
  });

  it('keeps a mask cut to one frame exactly, and leaves no field when none is left', () => {
    // [35, 41) loses 40..49: frames 35 to 40 stay covered, none of the footage after the cut.
    expect(
      spans(rippleRemove(edit({ masks: [mask('edge', 35, 6)] }), [{ start: 36, end: 50 }])),
    ).toEqual([['edge', 35, 1]]);
    expect(
      'masks' in rippleRemove(edit({ masks: [mask('gone', 40, 6)] }), [{ start: 40, end: 50 }]),
    ).toBe(false);
  });
});

describe('rippleRemove captions', () => {
  const sources = [
    {
      id: 'v',
      transcript: {
        segments: [
          { start: 1, end: 3, text: 'first words here' },
          { start: 5, end: 8, text: 'second line of speech' },
        ],
      },
    },
  ];
  const captioned = () => createCaptions(edit(), [], [], sources, null).edit;

  it('moves a later caption up with its clip and keeps one before the range', () => {
    const out = rippleRemove(captioned(), [{ start: 100, end: 130 }]);
    expect(out.captions!.items.map((c) => c.start)).toEqual([30, 120]);
  });

  it('removes a caption whose speech lies wholly in the range', () => {
    const out = rippleRemove(captioned(), [{ start: 20, end: 100 }]);
    expect(out.captions!.items.map((c) => c.start)).toEqual([70]);
  });
});
