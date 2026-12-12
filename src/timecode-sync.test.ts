import { describe, expect, it } from 'vitest';
import type { TimecodeResult } from './timecode';
import { MAX_FRAMES, type Clip } from './timeline-model';
import { planTimecodeSync } from './timecode-sync';

// 10:00:00 in seconds after midnight: the reference camera's first frame.
const TEN = 36_000;
const tmcd = (seconds: number, rate = 30, dropFrame = false): TimecodeResult => ({
  found: true,
  seconds,
  rate,
  dropFrame,
  source: 'tmcd',
});
const bext = (seconds: number): TimecodeResult => ({
  found: true,
  seconds,
  rate: null,
  dropFrame: false,
  source: 'bext',
});
const clip = (id: string, fields: Partial<Clip> = {}): Clip => ({
  id,
  assetId: id,
  track: id,
  start: 0,
  duration: 300,
  offset: 0,
  ...fields,
});
// The reference camera at frame 600, its file starting at 10:00:00.
const REF = clip('cam', { start: 600 });

const plan = (
  clips: Clip[],
  timecodes: Record<string, TimecodeResult>,
  { selected = clips.map((c) => c.id), locked = [] as string[] } = {},
) =>
  planTimecodeSync({
    clips,
    selected,
    reference: 'cam',
    timecodes: { cam: tmcd(TEN), ...timecodes },
    locked,
  });

describe('planTimecodeSync', () => {
  it('lands a drop-frame camera and a recorder that started at the same moment together', () => {
    const df = clip('df', { start: 40 });
    const wav = clip('wav', { start: 7 });
    expect(plan([REF, df, wav], { df: tmcd(TEN + 2, 30000 / 1001, true), wav: bext(TEN) })).toEqual(
      {
        reference: 'cam',
        moves: [
          { clipId: 'df', start: 660, residual: 0 },
          { clipId: 'wav', start: 600, residual: 0 },
        ],
        unplaced: [],
      },
    );
  });

  it('rounds a mixed-rate start to the nearest frame and reports what rounding moved', () => {
    // Half a 25 fps frame late is 0.6 of a 30 fps frame: placed one frame on, 0.4 frames early.
    const pal = clip('pal');
    const { moves } = plan([REF, pal], { pal: tmcd(TEN + 0.02, 25) });
    expect(moves).toHaveLength(1);
    expect(moves[0].start).toBe(601);
    expect(moves[0].residual).toBeCloseTo(-0.4, 9);
  });

  it('places a clip trimmed from its source start by the frame it shows first', () => {
    // 90.25 source frames in: three seconds and a quarter frame after the reference began.
    const trimmed = clip('trim', { offset: 90.25 });
    expect(plan([REF, trimmed], { trim: tmcd(TEN) }).moves).toEqual([
      { clipId: 'trim', start: 690, residual: 0.25 },
    ]);
  });

  it('never overwrites: a landing spot that is taken leaves the clip where it is', () => {
    const a = clip('a', { track: 'v2' });
    const b = clip('b', { track: 'v2', start: 2000 });
    const c = clip('c', { track: 'v2', start: 3000 });
    // a and b would land on each other, so both stay; c would then land on a, which stayed.
    const result = plan([REF, a, b, c], { a: tmcd(TEN), b: tmcd(TEN + 5), c: tmcd(TEN - 20) });
    expect(result.moves).toEqual([]);
    expect(result.unplaced).toEqual([
      { clipId: 'a', reason: 'selected-clash' },
      { clipId: 'b', reason: 'selected-clash' },
      { clipId: 'c', reason: 'occupied' },
    ]);
    const blocker = clip('blocker', { track: 'v3', start: 1300, duration: 10 });
    // The unselected blocker sits where d would land.
    const d = clip('d', { track: 'v3' });
    expect(plan([REF, d, blocker], { d: tmcd(TEN + 23) }, { selected: ['cam', 'd'] })).toEqual({
      reference: 'cam',
      moves: [],
      unplaced: [{ clipId: 'd', reason: 'occupied' }],
    });
  });

  it('keeps the reference where it is, and places nothing against a reference without timecode', () => {
    const other = clip('other', { start: 600 });
    expect(plan([REF, other], { other: tmcd(TEN - 10) }).moves).toEqual([
      { clipId: 'other', start: 300, residual: 0 },
    ]);
    const none: TimecodeResult = { found: false, reason: 'none' };
    expect(plan([REF, other], { cam: none, other: tmcd(TEN) }).unplaced).toEqual([
      { clipId: 'cam', reason: 'no-timecode' },
      { clipId: 'other', reason: 'no-timecode' },
    ]);
  });

  it('takes the short way round midnight', () => {
    // The reference rolled at 23:59:50 and this camera 15 seconds later, at 00:00:05.
    const late = clip('late');
    expect(plan([REF, late], { cam: tmcd(86_390), late: tmcd(5) }).moves).toEqual([
      { clipId: 'late', start: 1050, residual: 0 },
    ]);
  });

  it('refuses retimed clips, starts off the timeline and locked lanes', () => {
    const clips = [
      REF,
      clip('fast', { speed: 2 }),
      clip('early', { start: 900 }),
      clip('lock'),
      clip('ok'),
    ];
    const result = plan(
      clips,
      {
        fast: tmcd(TEN),
        early: tmcd(TEN - 30), // 900 frames before the reference's 600
        lock: tmcd(TEN),
        ok: tmcd(TEN),
      },
      { locked: ['lock'] },
    );
    expect(result.moves).toEqual([{ clipId: 'ok', start: 600, residual: 0 }]);
    expect(result.unplaced).toEqual([
      { clipId: 'fast', reason: 'retimed' },
      { clipId: 'early', reason: 'before-start' },
      { clipId: 'lock', reason: 'locked' },
    ]);
    // A reference 400 frames from the end: 30 s later would end 800 frames past it.
    const end = clip('cam', { start: MAX_FRAMES - 400 });
    expect(plan([end, clip('late', { duration: 300 })], { late: tmcd(TEN + 30) }).unplaced).toEqual(
      [{ clipId: 'late', reason: 'past-end' }],
    );
  });

  it('keeps the two halves of a split clip joined', () => {
    const left = clip('left', { assetId: 'cam2', start: 50, duration: 100 });
    const right = clip('right', { assetId: 'cam2', start: 150, duration: 200, offset: 100 });
    expect(plan([REF, left, right], { cam2: tmcd(TEN + 1) }).moves).toEqual([
      { clipId: 'left', start: 630, residual: 0 },
      { clipId: 'right', start: 730, residual: 0 },
    ]);
  });

  it('takes unselected link members along, and refuses links whose timecodes disagree', () => {
    const video = clip('video', { linkId: 'L', assetId: 'cam2' });
    const audio = clip('audio', { linkId: 'L', assetId: 'cam2', track: 'a1' });
    // The linked audio is unselected, so a locked lane under it refuses the move.
    expect(
      plan([REF, video, audio], { cam2: tmcd(TEN) }, { selected: ['cam', 'video'], locked: ['a1'] })
        .unplaced,
    ).toEqual([{ clipId: 'video', reason: 'locked' }]);
    // Its landing spot is checked too: something on a1 at 600 blocks the pair.
    const sfx = clip('sfx', { track: 'a1', start: 650, duration: 10 });
    expect(
      plan([REF, video, audio, sfx], { cam2: tmcd(TEN) }, { selected: ['cam', 'video'] }).unplaced,
    ).toEqual([{ clipId: 'video', reason: 'occupied' }]);
    // Linked clips that would move by different amounts both stay.
    const wav = clip('wav', { linkId: 'L', track: 'a2' });
    expect(
      plan(
        [REF, video, wav],
        { cam2: tmcd(TEN), wav: bext(TEN + 1) },
        { selected: ['cam', 'video', 'wav'] },
      ).unplaced,
    ).toEqual([
      { clipId: 'video', reason: 'link-disagrees' },
      { clipId: 'wav', reason: 'link-disagrees' },
    ]);
  });

  it('keeps a lone clip and a link whose ID looks like its key apart, in either selection order', () => {
    // `#a` is a valid link ID, so it must not share a key with the unlinked clip `a`.
    const a = clip('a', { track: 'v2' });
    const b = clip('b', { track: 'v3', linkId: '#a', assetId: 'b' });
    const timecodes = { a: tmcd(TEN), b: tmcd(TEN + 10) };
    const expected = {
      reference: 'cam',
      moves: [
        { clipId: 'a', start: 600, residual: 0 },
        { clipId: 'b', start: 900, residual: 0 },
      ],
      unplaced: [],
    };
    expect(plan([REF, a, b], timecodes, { selected: ['cam', 'a', 'b'] })).toEqual(expected);
    const reversed = plan([REF, a, b], timecodes, { selected: ['cam', 'b', 'a'] });
    expect(reversed.moves).toEqual([...expected.moves].reverse());
    expect(reversed.unplaced).toEqual([]);
  });

  it('leaves a whole link in place when any member is retimed', () => {
    const lead = clip('lead', { linkId: 'L', assetId: 'cam2' });
    const fast = clip('fast', { linkId: 'L', assetId: 'cam2', track: 'a1', speed: 2 });
    expect(plan([REF, lead, fast], { cam2: tmcd(TEN) })).toEqual({
      reference: 'cam',
      moves: [],
      unplaced: [
        { clipId: 'lead', reason: 'retimed' },
        { clipId: 'fast', reason: 'retimed' },
      ],
    });
  });

  it('wraps round midnight only for times of day, not for times relative to one recording', () => {
    // Thirteen hours on: as a time of day that is the short way back, 11 hours before the start.
    const later = clip('later');
    expect(plan([REF, later], { later: tmcd(TEN + 13 * 3600) }).unplaced).toEqual([
      { clipId: 'later', reason: 'before-start' },
    ]);
    const relative = planTimecodeSync({
      clips: [REF, later],
      selected: ['cam', 'later'],
      reference: 'cam',
      timecodes: { cam: tmcd(0), later: tmcd(13 * 3600) },
      locked: [],
      clock: 'relative',
    });
    expect(relative.moves).toEqual([{ clipId: 'later', start: 1_404_600, residual: 0 }]);
  });
});
