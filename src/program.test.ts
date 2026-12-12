import { describe, expect, it } from 'vitest';
import { sliceEdit } from './derive';
import { assembleProgram } from './program';
import type { Edit } from './project';
import { DEFAULT_SUBTITLE_STYLE, parseCaptions, type Caption } from './subtitle-style';
import { DEFAULT_TRACKS, MAX_FRAMES, type Clip, type Zoom } from './timeline-model';

const clip = (over: Partial<Clip> & Pick<Clip, 'id'>): Clip => ({
  assetId: 'a',
  track: 'screen',
  start: 0,
  duration: 100,
  offset: 0,
  ...over,
});
const zoom = (id: string, start: number, duration = 30): Zoom => ({
  id,
  start,
  duration,
  scale: 2,
  x: 40,
  y: 60,
  rampIn: 10,
  rampOut: 12,
});
const caption = (id: string, start: number, over: Partial<Caption> = {}): Caption => ({
  id,
  start,
  duration: 20,
  text: 'hello',
  ...over,
});
const edit = (over: Partial<Edit> = {}): Edit => ({
  clips: [clip({ id: 'c1' })],
  zooms: [],
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
  tracks: DEFAULT_TRACKS,
  ...over,
});
const part = (over: Partial<Edit> = {}, frames = 100) => ({ edit: edit(over), frames });

describe('assembleProgram', () => {
  it('joins parts end to end and moves clips, zooms, captions and chapters by each start', () => {
    const first = part({
      zooms: [zoom('z1', 10)],
      chapters: [{ frame: 5, title: 'one' }],
      captions: { style: DEFAULT_SUBTITLE_STYLE, items: [caption('k1', 40)] },
    });
    const second = part(
      {
        clips: [clip({ id: 'd1', start: 20, duration: 70, offset: 9 })],
        zooms: [zoom('y1', 50)],
        chapters: [{ frame: 0, title: 'two' }],
        captions: { style: DEFAULT_SUBTITLE_STYLE, items: [caption('k2', 30)] },
      },
      120,
    );
    const { edit: out, starts } = assembleProgram([first, second]);
    expect(starts).toEqual([0, 100]);
    expect(out.clips.map((c) => [c.id, c.start, c.duration, c.offset])).toEqual([
      ['c1', 0, 100, 0],
      ['d1', 120, 70, 9], // → the source offset is the footage's, not the program's
    ]);
    expect(out.zooms.map((z) => [z.id, z.start])).toEqual([
      ['z1', 10],
      ['y1', 150],
    ]);
    expect(out.captions?.items.map((c) => [c.id, c.start])).toEqual([
      ['k1', 40],
      ['k2', 130],
    ]);
    expect(out.chapters).toEqual([
      { frame: 5, title: 'one' },
      { frame: 100, title: 'two' },
    ]);
    expect(parseCaptions(out.captions)).toEqual(out.captions);
  });

  it('starts a part where the last one ends, whatever the frames say, with no gap', () => {
    const empty = (frames: number) => part({ clips: [] }, frames);
    const { starts } = assembleProgram([empty(100), empty(7), empty(300), empty(1)]);
    expect(starts).toEqual([0, 100, 107, 407]);
  });

  it('keeps the first part, and suffixes a later name an earlier part uses', () => {
    const named = (extra: Partial<Edit> = {}) =>
      part({
        clips: [clip({ id: 'c1' }), clip({ id: 'c1.2', track: 'camera' })],
        zooms: [zoom('z', 10)],
        captions: { style: DEFAULT_SUBTITLE_STYLE, items: [caption('k', 40, { clipId: 'c1' })] },
        ...extra,
      });
    const { edit: out } = assembleProgram([named(), named(), named()]);
    const names = [...out.clips.map((c) => c.id), ...out.zooms.map((z) => z.id)];
    expect(new Set(names).size).toBe(names.length); // → one namespace, as the project file needs
    expect(out.clips.map((c) => c.id)).toEqual([
      'c1',
      'c1.2',
      'c1.3', // → part 2's c1, its c1.2 already used
      'c1.2.2',
      'c1.4',
      'c1.2.3',
    ]);
    expect(out.zooms.map((z) => z.id)).toEqual(['z', 'z.2', 'z.3']);
    const items = out.captions!.items;
    expect(items.map((c) => c.id)).toEqual(['k', 'k.2', 'k.3']);
    // A caption follows the clip it was built from into its new name.
    expect(items.map((c) => c.clipId)).toEqual(['c1', 'c1.3', 'c1.4']);
  });

  it('keeps a link, and a split origin, inside the part that made it', () => {
    const linked = () =>
      part({
        clips: [
          clip({ id: 'v', linkId: 'L', originId: 's' }),
          clip({ id: 'a', track: 'voice', linkId: 'L', originId: 's' }),
          clip({ id: 'w', start: 50, duration: 20, originId: 'v' }), // → an origin that names a clip
        ],
      });
    const { edit: out } = assembleProgram([linked(), linked()]);
    const [v, a, w, v2, a2, w2] = out.clips;
    expect([v.linkId, a.linkId]).toEqual(['L', 'L']);
    expect([v2.linkId, a2.linkId]).toEqual(['L.2', 'L.2']);
    expect([v.originId, v2.originId]).toEqual(['s', 's.2']);
    // The origin that was a clip's ID moves with that clip, so the pair still matches.
    expect(w.originId).toBe(v.id);
    expect(w2.originId).toBe(v2.id);
  });

  it('drops a chapter at or past its own part end, and has none when none are left', () => {
    const marked = part({
      chapters: [
        { frame: 99, title: 'last' },
        { frame: 100, title: 'gone' },
      ],
    });
    const { edit: out } = assembleProgram([marked, part()]);
    expect(out.chapters).toEqual([{ frame: 99, title: 'last' }]);
    expect('chapters' in assembleProgram([part(), part()]).edit).toBe(false);
  });

  it('matches tracks by ID in order of first appearance, the first part winning', () => {
    const extra = { id: 'music2', label: 'Theme', kind: 'audio', gain: 0.5 } as const;
    const loud = DEFAULT_TRACKS.map((t) => (t.kind === 'audio' ? { ...t, gain: 0.9 } : t));
    const { edit: out } = assembleProgram([
      part(),
      part({ tracks: [...loud, extra] }),
      part({ tracks: [extra] }),
    ]);
    expect(out.tracks.map((t) => t.id)).toEqual(['screen', 'camera', 'voice', 'music', 'music2']);
    expect(out.tracks).toEqual([...DEFAULT_TRACKS, extra]);
  });

  it('refuses a track ID that is two kinds of track, or paints in two places', () => {
    const as = (id: string, over: object) => ({ ...DEFAULT_TRACKS[0], id, ...over }) as never;
    expect(() =>
      assembleProgram([
        part({ tracks: [as('t', {})] }),
        part({ tracks: [as('t', { role: 'camera' })] }),
      ]),
    ).toThrow(/different kind of track/);
    const audio = { id: 't', label: 'x', kind: 'audio', gain: 1 } as never;
    expect(() =>
      assembleProgram([part({ tracks: [as('t', {})] }), part({ tracks: [audio] })]),
    ).toThrow(/different kind of track/);
  });

  it('takes the layout from the first part, and the captions style from the first that has any', () => {
    const wide = part({ layout: { ...edit().layout, radius: 5, fill: '#112233' } });
    const styled = part({
      layout: { ...edit().layout, radius: 9 },
      captions: { style: { ...DEFAULT_SUBTITLE_STYLE, size: 50 }, items: [], hidden: true },
    });
    const other = part({ captions: { style: { ...DEFAULT_SUBTITLE_STYLE, size: 70 }, items: [] } });
    const { edit: out } = assembleProgram([wide, styled, other]);
    expect(out.layout).toMatchObject({ radius: 5, fill: '#112233' });
    expect(out.captions).toMatchObject({ style: { size: 50 }, hidden: true });
    expect('captions' in assembleProgram([part(), part()]).edit).toBe(false);
  });

  it('refuses parts it cannot join, naming the problem', () => {
    const square = part({ layout: { ...edit().layout, aspect: 'square' } });
    const bad: [Parameters<typeof assembleProgram>[0], RegExp][] = [
      [[], /at least one part/],
      [[part({}, 0)], /whole number/],
      [[part({}, 1.5)], /whole number/],
      [[part(), part({}, 99)], /Part 2 has content past its 99 frames/],
      [[part({ zooms: [zoom('z', 90, 20)] })], /Part 1 has content past/],
      [[part({ clips: [] }, MAX_FRAMES), part({ clips: [] }, 1)], /24 hours/],
      [[part(), square], /same aspect/],
    ];
    for (const [parts, message] of bad) expect(() => assembleProgram(parts)).toThrow(message);
    expect(() => assembleProgram([])).toThrow(RangeError);
    expect(assembleProgram([square, square]).edit.layout.aspect).toBe('square');
  });

  it('copies its parts in: it shares no object with them, and they are left as they were', () => {
    const parts = [part({ zooms: [zoom('z', 10)], chapters: [{ frame: 1, title: 't' }] }), part()];
    const snapshot = structuredClone(parts);
    const { edit: out } = assembleProgram(parts);
    out.clips[0]!.gain = 9;
    out.zooms[0]!.scale = 3;
    out.chapters![0]!.title = 'changed';
    out.layout.radius = 1;
    out.tracks[0]!.label = 'changed';
    expect(parts).toEqual(snapshot);
  });

  it('joins slices of one edit: the teaser, then the whole, with every name unique', () => {
    const source = edit({
      clips: [
        clip({ id: 'v', track: 'voice', duration: 600, linkId: 'L' }),
        clip({ id: 's', linkId: 'L', duration: 600 }),
      ],
      zooms: [zoom('z', 250)],
      captions: {
        style: DEFAULT_SUBTITLE_STYLE,
        items: [caption('k1', 120, { clipId: 'v' }), caption('k2', 300, { clipId: 'v' })],
      },
    });
    const [early, late] = [
      sliceEdit(source, { start: 100, end: 200 }),
      sliceEdit(source, { start: 200, end: 400 }),
    ];
    const { edit: out, starts } = assembleProgram([early, late, { edit: source, frames: 600 }]);
    expect(starts).toEqual([0, 100, 300]);
    const names = [...out.clips.map((c) => c.id), ...out.zooms.map((z) => z.id)];
    expect(new Set(names).size).toBe(names.length);
    const items = out.captions!.items;
    expect(parseCaptions(out.captions)).toEqual(out.captions); // → in order, no overlap, unique
    // Every caption links to a clip of the program, in its own part.
    const clipIds = new Set(out.clips.map((c) => c.id));
    expect(items.every((c) => !c.clipId || clipIds.has(c.clipId))).toBe(true);
    // The source's own captions arrive whole, 300 frames in.
    expect(items.filter((c) => c.start >= 300).map((c) => c.start - 300)).toEqual([120, 300]);
    // The three parts' links are three links.
    expect(new Set(out.clips.map((c) => c.linkId)).size).toBe(3);
  });
});

describe('masks', () => {
  const mask = {
    id: 'm',
    kind: 'solid',
    start: 30,
    duration: 30,
    x: 0.1,
    y: 0.1,
    width: 0.5,
    height: 0.5,
    opacity: 1,
  } as const;
  const masked: Edit = {
    clips: [clip({ id: 's', duration: 120 })],
    zooms: [],
    layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
    tracks: DEFAULT_TRACKS,
    masks: [mask],
  };

  it('gives each part its own copy of its masks at the part start, also for a repeated range', () => {
    const part = sliceEdit(masked, { start: 20, end: 70 }); // → mask at [10, 40) of 50 frames
    const { edit } = assembleProgram([part, part]);
    expect(edit.masks?.map((m) => [m.start, m.duration])).toEqual([
      [10, 30],
      [60, 30],
    ]);
    expect(new Set([...edit.clips, ...edit.masks!].map((item) => item.id)).size).toBe(4);
    expect(edit.masks?.[0]).not.toBe(part.edit.masks?.[0]);
  });

  it('keeps a two-frame piece of a teaser part exactly, next to the following part', () => {
    // The review's teaser: 58..59 then 60..79 over spotlights at [30, 60) and [60, 90).
    const spots: Edit = {
      ...masked,
      masks: [
        { ...mask, id: 'left', kind: 'spotlight', x: 0, width: 0.5 },
        { ...mask, id: 'right', kind: 'spotlight', start: 60, x: 0.5, width: 0.5 },
      ],
    };
    const parts = [
      sliceEdit(spots, { start: 58, end: 60 }),
      sliceEdit(spots, { start: 60, end: 80 }),
    ];
    expect(assembleProgram(parts).edit.masks?.map((m) => [m.start, m.duration])).toEqual([
      [0, 2],
      [2, 20],
    ]);
  });

  it('cuts a mask that runs past its part, so it never covers the next part', () => {
    const { edit } = assembleProgram([
      { edit: { ...masked, clips: [clip({ id: 's', duration: 40 })] }, frames: 45 },
      { edit: masked, frames: 120 },
    ]);
    expect(edit.masks?.map((m) => [m.start, m.duration])).toEqual([
      [30, 15],
      [75, 30],
    ]);
  });
});
