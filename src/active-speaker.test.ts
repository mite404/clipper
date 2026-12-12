import { describe, expect, it } from 'vitest';
import { planActiveSpeaker } from './active-speaker';
import type { Clip, TrackDef } from './timeline-model';

// Two angles over two lavs, set up unevenly so a swapped pairing or a mapping that ignores offset
// or clip gain lands its cuts elsewhere. Angle B's track comes first in the registry, so pairing by
// order alone would pair it with A's lav; only the links pair them right.
const tracks: TrackDef[] = [
  { id: 'camB', label: 'B', kind: 'visual', role: 'camera' },
  { id: 'camA', label: 'A', kind: 'visual', role: 'camera' },
  { id: 'lavA', label: 'A lav', kind: 'audio', gain: 1 },
  { id: 'lavB', label: 'B lav', kind: 'audio', gain: 0.1 }, // faders never decide who talks
];
const clip = (id: string, track: string, fields: Partial<Clip> = {}): Clip => ({
  id,
  assetId: id,
  track,
  start: 0,
  duration: 360,
  offset: 0,
  ...fields,
});
const stringout = (): Clip[] => [
  clip('vA', 'camA', { linkId: 'LA' }),
  clip('vB', 'camB', { offset: 90, linkId: 'LB' }),
  clip('aA', 'lavA', { linkId: 'LA' }),
  clip('aB', 'lavB', { offset: 60, gain: -6, linkId: 'LB' }), // its source starts 2 s early
];

// 1 ms peaks for `ms` of source, level `talk(t)` at source millisecond t: steady, no randomness,
// so every expected frame is derived by hand.
const peaks = (ms: number, talk: (t: number) => number) =>
  Float32Array.from({ length: ms }, (_, t) => talk(t));
// Who talks when, in timeline seconds, and each lav's pickup: own voice 0.5, the other's bleed.
function lavs(script: [from: number, to: number, who: 'A' | 'B'][], loud = { A: 0.5, B: 0.5 }) {
  const at = (s: number) => script.filter(([from, to]) => s >= from && s < to).map(([, , w]) => w);
  const level = (lav: 'A' | 'B', s: number) =>
    Math.max(0, ...at(s).map((w) => (w === lav ? loud[w] : lav === 'B' ? 0.1 : 0.02)));
  return {
    aA: peaks(12_000, (t) => level('A', t / 1000)),
    // B's clip shows its source from frame 60, 2 s in: source ms t is timeline second t/1000 - 2.
    aB: peaks(14_000, (t) => level('B', t / 1000 - 2)),
  };
}

describe('planActiveSpeaker', () => {
  it('cuts once to B after an interjection too short to hold, at the source frame B shows', () => {
    const plan = planActiveSpeaker({
      tracks,
      clips: stringout(),
      peaks: lavs([
        [0, 5, 'A'],
        [5, 5.3, 'B'], // 9 frames, under the 15-frame hold
        [5.3, 7, 'A'],
        [7, 12, 'B'],
      ]),
    });
    expect(plan.pairs).toEqual({ camA: 'lavA', camB: 'lavB' });
    expect(plan.track).toMatchObject({ kind: 'visual', role: 'camera', label: 'Active speaker' });
    expect(
      plan.clips.map(({ assetId, start, duration, offset }) => ({
        assetId,
        start,
        duration,
        offset,
      })),
    ).toEqual([
      { assetId: 'vA', start: 0, duration: 210, offset: 0 },
      { assetId: 'vB', start: 210, duration: 150, offset: 300 },
    ]);
    for (const c of plan.clips) {
      expect(c.track).toBe(plan.track.id);
      expect(c.linkId).toBeUndefined();
      expect(c.originId).toBeUndefined();
    }
    expect(plan.hide.sort()).toEqual(['camA', 'camB']);
  });

  it('holds the first shot for the minimum length before cutting', () => {
    const plan = planActiveSpeaker({
      tracks,
      clips: stringout(),
      peaks: lavs([
        [0, 1, 'A'],
        [1, 12, 'B'],
      ]),
    });
    expect(plan.clips.map((c) => [c.assetId, c.start])).toEqual([
      ['vA', 0],
      ['vB', 60],
    ]);
  });

  it('gives crosstalk to the louder speaker, or to the wide shot when there is one', () => {
    const script: [number, number, 'A' | 'B'][] = [
      [0, 3, 'A'],
      [3, 12, 'A'],
      [3, 12, 'B'],
    ];
    const both = lavs(script, { A: 0.3, B: 0.9 }); // B's lav: 0.9 × -6 dB beats A's 0.3
    const plan = planActiveSpeaker({ tracks, clips: stringout(), peaks: both });
    expect(plan.clips.map((c) => [c.assetId, c.start])).toEqual([
      ['vA', 0],
      ['vB', 90],
    ]);

    const wide: TrackDef = { id: 'wide', label: 'Wide', kind: 'visual', role: 'camera' };
    const withWide = planActiveSpeaker({
      tracks: [...tracks, wide],
      clips: [...stringout(), clip('vW', 'wide')],
      peaks: lavs(
        [
          [0, 3, 'A'],
          [3, 12, 'A'],
          [3, 12, 'B'],
        ],
        { A: 0.4, B: 0.9 },
      ), // 0.4 against B's 0.45 after its -6 dB: too close to call
      options: { angles: ['camA', 'camB'], wide: 'wide' },
    });
    expect(withWide.clips.map((c) => [c.assetId, c.start])).toEqual([
      ['vA', 0],
      ['vW', 90],
    ]);
    // A wider margin no longer calls 1 dB apart crosstalk, so the louder B takes it.
    const narrow = planActiveSpeaker({
      tracks: [...tracks, wide],
      clips: [...stringout(), clip('vW', 'wide')],
      peaks: lavs(script, { A: 0.4, B: 0.9 }),
      options: { angles: ['camA', 'camB'], wide: 'wide', crosstalkDb: 0.5 },
    });
    expect(narrow.clips.map((c) => [c.assetId, c.start])).toEqual([
      ['vA', 0],
      ['vB', 90],
    ]);
  });

  it('counts only frames a challenger wins toward the hold, never the silence between', () => {
    // A talks the first second; then B wins only frames 75 and 150, with silence around them.
    const plan = planActiveSpeaker({
      tracks,
      clips: stringout(),
      peaks: lavs([
        [0, 1, 'A'],
        [2.5, 2.533, 'B'], // ms 2500 to 2532: frame 75 alone
        [5, 5.033, 'B'], // frame 150 alone
      ]),
    });
    expect(plan.clips.map((c) => [c.assetId, c.start, c.duration])).toEqual([['vA', 0, 360]]);
  });

  it('only cuts to an angle with picture, falling back to one that has it', () => {
    // A has picture over [0, 180), B only over [30, 130), and B is loudest throughout.
    const clips = [
      clip('vA', 'camA', { duration: 180, linkId: 'LA' }),
      clip('vB', 'camB', { start: 30, duration: 100, linkId: 'LB' }),
      clip('aA', 'lavA', { linkId: 'LA' }),
      clip('aB', 'lavB', { offset: 60, gain: -6, linkId: 'LB' }),
    ];
    const plan = planActiveSpeaker({ tracks, clips, peaks: lavs([[0, 12, 'B']]) });
    expect(
      plan.clips.map(({ assetId, start, duration, offset }) => [assetId, start, duration, offset]),
    ).toEqual([
      ['vA', 0, 60, 0],
      ['vB', 60, 70, 30],
      ['vA', 130, 50, 130],
    ]);
    expect(plan.hide.sort()).toEqual(['camA', 'camB']);

    // B's picture ends at 90, before the minimum shot would allow a cut: A takes over at once, and
    // B's voice past its picture never pulls the cut back to it.
    const short = [
      clip('vA', 'camA', { duration: 300, linkId: 'LA' }),
      clip('vB', 'camB', { start: 30, duration: 60, linkId: 'LB' }),
      ...clips.slice(2),
    ];
    const ended = planActiveSpeaker({ tracks, clips: short, peaks: lavs([[0, 12, 'B']]) });
    expect(
      ended.clips.map(({ assetId, start, duration, offset }) => [assetId, start, duration, offset]),
    ).toEqual([
      ['vA', 0, 60, 0],
      ['vB', 60, 30, 30],
      ['vA', 90, 210, 90],
    ]);
  });

  it('restarts a challenger whose picture drops out, so the cut never lands in its gap', () => {
    // A covers [0, 180); B shows [70, 75), then [100, 180). Only B talks; A's lav is silent.
    const clips = [
      clip('vA', 'camA', { duration: 180, linkId: 'LA' }),
      clip('vB1', 'camB', { start: 70, duration: 5, linkId: 'LB' }),
      clip('vB2', 'camB', { start: 100, duration: 80, offset: 30, linkId: 'LB' }),
      clip('aA', 'lavA', { linkId: 'LA' }),
      clip('aB', 'lavB', { offset: 60, gain: -6, linkId: 'LB' }),
    ];
    const peaks = { aA: new Float32Array(12_000), aB: lavs([[0, 12, 'B']]).aB };
    const plan = planActiveSpeaker({ tracks, clips, peaks });
    expect(
      plan.clips.map(({ assetId, start, duration, offset }) => [assetId, start, duration, offset]),
    ).toEqual([
      ['vA', 0, 100, 0],
      ['vB2', 100, 80, 30],
    ]);
  });

  it('never votes for or copies a hidden clip', () => {
    // B talks throughout, but its only clip is hidden: A is the only picture there is.
    const clips = stringout().map((c) => (c.id === 'vB' ? { ...c, hidden: true as const } : c));
    const plan = planActiveSpeaker({ tracks, clips, peaks: lavs([[0, 12, 'B']]) });
    expect(
      plan.clips.map(({ assetId, start, duration, offset }) => [assetId, start, duration, offset]),
    ).toEqual([['vA', 0, 360, 0]]);
    expect(plan.hide).toEqual(['camA']);
    expect(() =>
      planActiveSpeaker({
        tracks,
        clips,
        peaks: lavs([[0, 12, 'B']]),
        options: { angles: ['camB'] },
      }),
    ).toThrow(RangeError);
  });

  it('never hears a hidden audio clip', () => {
    // Both cameras show; A's lav is audible at 0.2, B's louder lav (1.0) is hidden.
    const clips = stringout().map((c) => (c.id === 'aB' ? { ...c, hidden: true as const } : c));
    const both: [number, number, 'A' | 'B'][] = [
      [0, 12, 'A'],
      [0, 12, 'B'],
    ];
    const plan = planActiveSpeaker({ tracks, clips, peaks: lavs(both, { A: 0.2, B: 1 }) });
    expect(
      plan.clips.map(({ assetId, start, duration, offset }) => [assetId, start, duration, offset]),
    ).toEqual([['vA', 0, 360, 0]]);
  });

  it('refuses an audio track as the wide angle', () => {
    expect(() =>
      planActiveSpeaker({
        tracks,
        clips: stringout(),
        peaks: lavs([[0, 12, 'A']]),
        options: { angles: ['camA', 'camB'], wide: 'lavA' },
      }),
    ).toThrow(RangeError);
  });

  it('hides nothing when it cuts only part of the timeline', () => {
    const plan = planActiveSpeaker({
      tracks,
      clips: stringout(),
      peaks: lavs([
        [0, 7, 'A'],
        [7, 12, 'B'],
      ]),
      options: { range: { from: 60, to: 300 } },
    });
    expect(
      plan.clips.map(({ assetId, start, duration, offset }) => [assetId, start, duration, offset]),
    ).toEqual([
      ['vA', 60, 150, 60],
      ['vB', 210, 90, 300],
    ]);
    expect(plan.hide).toEqual([]);
  });

  it('refuses an explicit angle without clips', () => {
    const empty: TrackDef = { id: 'camE', label: 'E', kind: 'visual', role: 'camera' };
    expect(() =>
      planActiveSpeaker({
        tracks: [...tracks, empty],
        clips: stringout(),
        peaks: lavs([[0, 12, 'A']]),
        options: { angles: ['camE'] },
      }),
    ).toThrow(RangeError);
  });
});
