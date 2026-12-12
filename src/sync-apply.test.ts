import { describe, expect, it } from 'vitest';
import type { TimecodeResult } from './timecode';
import { planTimecodeSync, type SyncPlan } from './timecode-sync';
import { applyIfCurrent, applySync, isCurrent } from './sync-apply';
import type { Clip } from './timeline-model';

const clip = (id: string, fields: Partial<Clip> = {}): Clip => ({
  id,
  assetId: id,
  track: 'screen',
  start: 0,
  duration: 100,
  offset: 0,
  ...fields,
});
const plan = (...moves: [string, number][]): SyncPlan => ({
  reference: 'ref',
  moves: moves.map(([clipId, start]) => ({ clipId, start, residual: 0 })),
  unplaced: [],
});
const starts = (clips: Clip[]) => Object.fromEntries(clips.map((c) => [c.id, c.start]));

describe('applySync', () => {
  it('lifts every mover before placing any: one moving onto the spot another leaves is not cut', () => {
    // A lands on B's old spot while B moves on; folding moveLinked in this order would cut B.
    const clips = [clip('a', { start: 0 }), clip('b', { start: 100 }), clip('c', { start: 200 })];
    const out = applySync(clips, plan(['a', 100], ['b', 200], ['c', 300]));
    expect(starts(out)).toEqual({ a: 100, b: 200, c: 300 });
    expect(out.map((c) => c.duration)).toEqual([100, 100, 100]);
    // The same moves listed the other way round give the same result.
    const reversed = applySync(clips, plan(['c', 300], ['b', 200], ['a', 100]));
    expect(starts(reversed)).toEqual(starts(out));
  });

  it('keeps everything else of a clip and the identity of the clips that stay', () => {
    const clips = [
      clip('a', { start: 10, offset: 7, gain: -3, track: 'voice', linkId: 'x' }),
      clip('stay', { start: 500 }),
    ];
    const out = applySync(clips, plan(['a', 60]));
    expect(out[0]).toEqual({ ...clips[0], start: 60 });
    expect(out[1]).toBe(clips[1]);
  });

  it('moves the unselected members of a moved clip’s link by the same amount, and no other link', () => {
    const clips = [
      clip('v', { start: 100, linkId: 'L', track: 'screen' }),
      clip('au', { start: 100, linkId: 'L', track: 'voice' }),
      clip('other', { start: 100, linkId: 'M', track: 'camera' }),
      clip('alone', { start: 100, track: 'music' }),
    ];
    const out = applySync(clips, plan(['v', 70]));
    expect(starts(out)).toEqual({ v: 70, au: 70, other: 100, alone: 100 });
    expect(out[2]).toBe(clips[2]);
  });

  it('is the same list when nothing moves, and refuses a clip that is not on the timeline', () => {
    const clips = [clip('a', { start: 5 })];
    expect(applySync(clips, plan())).toBe(clips);
    expect(applySync(clips, plan(['a', 5]))).toBe(clips);
    expect(() => applySync(clips, plan(['gone', 9]))).toThrow(RangeError);
  });
});

describe('applyIfCurrent', () => {
  const urls = { a: 'blob:a', b: 'blob:b' };
  const assets = [
    { id: 'a', url: 'blob:a' },
    { id: 'b', url: 'blob:b' },
  ];
  const planned = [clip('a', { start: 0 }), clip('b', { start: 300, track: 'voice' })];

  it('refuses a plan once a clip was added where a move lands, and changes nothing', () => {
    const moves = plan(['a', 100]);
    // A blocker on a's lane at frame 100, added after the plan was made: applying anyway overlaps.
    const now = [...planned, clip('x', { start: 100 })];
    const overlapped = applySync(now, moves);
    expect(overlapped.filter((c) => c.track === 'screen').map((c) => c.start)).toEqual([100, 100]);
    expect(applyIfCurrent(planned, moves, now, urls, assets)).toBeUndefined();
    expect(now).toHaveLength(3);
    expect(now[0].start).toBe(0);
  });

  it('refuses a plan whose source was relinked or removed since its timecode was read', () => {
    const moves = plan(['a', 100]);
    const relinked = [{ id: 'a', url: 'blob:a2' }, assets[1]];
    expect(applyIfCurrent(planned, moves, planned, urls, relinked)).toBeUndefined();
    expect(isCurrent(planned, urls, planned, relinked)).toBe(false);
    expect(isCurrent(planned, urls, planned, [assets[1]])).toBe(false);
  });

  it('is judged against the clips seen when the sync began, not those after a slow read', () => {
    // The read returns after a split: the plan must be tied to `planned`, the earlier list.
    const afterSplit = [...planned, clip('b-1', { start: 450, track: 'voice' })];
    expect(isCurrent(planned, urls, afterSplit, assets)).toBe(false);
    expect(isCurrent(afterSplit, urls, afterSplit, assets)).toBe(true);
  });

  it('applies while the clips and the sources are the ones it was planned against', () => {
    expect(applyIfCurrent(planned, plan(['a', 100]), planned, urls, assets)?.[0].start).toBe(100);
    // A source nobody read is no concern: an unrelated asset may change freely.
    const more = [...assets, { id: 'z', url: 'blob:z2' }];
    expect(isCurrent(planned, urls, planned, more)).toBe(true);
  });
});

// A small seeded generator, so a failure names its seed and reruns the same.
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

const TRACKS = ['screen', 'camera', 'voice', 'music'];
const LINKS = [undefined, undefined, 'L1', 'L2'];

// A random timeline of clips on four lanes, some linked, most with timecode, and a plan for it.
function scenario(seed: number) {
  const next = random(seed);
  const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)];
  const clips: Clip[] = [];
  const timecodes: Record<string, TimecodeResult> = {};
  for (const track of TRACKS) {
    let at = Math.floor(next() * 90);
    for (let n = Math.floor(next() * 3) + 1; n > 0; n--) {
      const id = `${track}${clips.length}`;
      const duration = 30 + Math.floor(next() * 120);
      const offset = Math.floor(next() * 60);
      clips.push({ id, assetId: id, track, start: at, duration, offset, linkId: pick(LINKS) });
      if (next() < 0.85) {
        const seconds = 36_000 + Math.floor(next() * 14);
        timecodes[id] = { found: true, seconds, rate: 30, dropFrame: false, source: 'tmcd' };
      }
      at += duration + Math.floor(next() * 60);
    }
  }
  const plan = planTimecodeSync({
    clips,
    selected: clips.map((c) => c.id),
    reference: pick(clips).id,
    timecodes,
    locked: next() < 0.2 ? [pick(TRACKS)] : [],
  });
  return { clips, plan };
}

const overlap = (a: Clip, b: Clip) =>
  a.track === b.track && a.start < b.start + b.duration && b.start < a.start + a.duration;

// What the plan says each clip's start moves by: its own move, else its link's.
function expectedStarts(clips: Clip[], plan: SyncPlan) {
  const moves = new Map(plan.moves.map((m) => [m.clipId, m.start]));
  const links = new Map(
    clips.flatMap((c) =>
      moves.has(c.id) && c.linkId ? [[c.linkId, moves.get(c.id)! - c.start] as const] : [],
    ),
  );
  return clips.map((c) => moves.get(c.id) ?? c.start + (links.get(c.linkId ?? '') ?? 0));
}

describe('applySync after planTimecodeSync', () => {
  it('never overlaps a lane, drops or changes a clip, or moves one the plan does not', () => {
    let moved = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const { clips, plan } = scenario(seed);
      const out = applySync(clips, plan);
      const starts = expectedStarts(clips, plan);
      // One verdict per seed, so a failure names the case and reruns the same.
      const wrong = clips.filter(
        (c, i) => JSON.stringify(out[i]) !== JSON.stringify({ ...c, start: starts[i] }),
      );
      const clashes = out.flatMap((a) => out.filter((b) => a.id < b.id && overlap(a, b)));
      expect({ seed, wrong: wrong.map((c) => c.id), clashes: clashes.length }).toEqual({
        seed,
        wrong: [],
        clashes: 0,
      });
      moved += plan.moves.length;
    }
    // The generator must reach the interesting cases, not just empty plans.
    expect(moved).toBeGreaterThan(200);
  });
});
