import { describe, expect, it } from 'vitest';
import { planAudioSync, UNCERTAIN_BELOW } from './audio-sync';
import type { Clip } from './timeline-model';

// Peaks as media.ts builds them: one absolute peak per millisecond of source.
let seed = 1;
// A plain `seed * a` loses precision in a double and falls into a short cycle, so `Math.imul`.
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
// Speech-like peaks: syllable bursts of 80 to 330 ms between pauses, over a quiet floor.
function speech(ms: number): Float32Array {
  const peaks = new Float32Array(ms);
  let left = 0;
  for (let i = 0; i < ms; i++) {
    if (rnd() < 0.004) left = rnd() < 0.6 ? 80 + rnd() * 250 : 0;
    peaks[i] =
      left-- > 0 ? (0.2 + 0.8 * rnd()) * Math.sin((Math.PI * (left % 200)) / 200) : 0.01 * rnd();
  }
  return peaks;
}
// What a second recorder hears of `world` from millisecond `from`: `gain`, `noise` and clock drift.
const heard = (world: Float32Array, from: number, ms: number, gain = 1, noise = 0, drift = 0) =>
  Float32Array.from({ length: ms }, (_, i) =>
    Math.abs(gain * (world[Math.floor(from + i * (1 + drift))] ?? 0) + noise * (rnd() * 2 - 1)),
  );
const clip = (id: string, fields: Partial<Clip> = {}): Clip => ({
  id,
  assetId: id,
  track: id,
  start: 0,
  duration: 300,
  offset: 0,
  ...fields,
});
// The reference camera at frame 600 showing 3 minutes of its file.
const REF = clip('cam', { start: 600, duration: 5400 });
const plan = (clips: Clip[], peaks: Record<string, ArrayLike<number>>, selected?: string[]) =>
  planAudioSync({
    clips,
    selected: selected ?? clips.map((c) => c.id),
    reference: 'cam',
    peaks,
    locked: [],
  });

describe('planAudioSync', () => {
  seed = 7;
  const world = speech(400_000);
  const cam = world.slice(20_000, 220_000);

  it('places a quieter, noisy recording that started later to within a millisecond', () => {
    // The recorder started 123.457 s after the camera: 600 + 3703.71 frames.
    const rec = heard(world, 143_457, 200_000, 0.3, 0.15);
    const { moves, unplaced } = plan([REF, clip('rec')], { cam, rec });
    expect(unplaced).toEqual([]);
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ clipId: 'rec', start: 4304 });
    expect(Math.abs(moves[0].residual - (3703.71 - 3704))).toBeLessThan(0.03);
  });

  it('places a recording that started first, and is sure of it', () => {
    const rec = heard(world, 10_000, 200_000, 0.5, 0.1); // 10 s before the camera
    const [move] = plan([REF, clip('rec', { start: 2000 })], { cam, rec }).moves;
    expect(move).toMatchObject({ clipId: 'rec', start: 300, uncertain: false });
    expect(move.confidence).toBeGreaterThanOrEqual(UNCERTAIN_BELOW);
  });

  it('matches against the reference clip as trimmed', () => {
    // The camera clip shows its file from 60 s at frame 600. The recorder started at the camera
    // file's 90 s, so its clip, 30 s in, shows the camera file's 120 s: 60 s later, frame 2400.
    const trimmed = clip('cam', { start: 600, offset: 1800, duration: 2700 });
    const rec = heard(world, 110_000, 120_000, 0.5, 0.1);
    expect(plan([trimmed, clip('rec', { offset: 900 })], { cam, rec }).moves).toMatchObject([
      { clipId: 'rec', start: 2400, residual: expect.closeTo(0, 1) },
    ]);
  });

  it('flags unrelated audio and a steady beat as uncertain, but still offers them', () => {
    seed = 99;
    const other = speech(200_000);
    const [unrelated] = plan([REF, clip('other')], { cam, other }).moves;
    expect(unrelated.uncertain).toBe(true);
    // A click every second in both: every whole-second lag fits equally well.
    const beat = Float32Array.from({ length: 200_000 }, (_, i) => (i % 1000 < 20 ? 1 : 0.01));
    const [steady] = plan([REF, clip('drum')], { cam: beat, drum: beat.slice(3000) }).moves;
    expect(steady.uncertain).toBe(true);
  });

  it('leaves silent and image sources, and recordings too short to match, unplaced', () => {
    const silent = new Float32Array(200_000);
    const short = heard(world, 60_000, 5000);
    expect(
      plan([REF, clip('quiet'), clip('still'), clip('blip')], {
        cam,
        quiet: silent,
        still: new Float32Array(0),
        blip: short,
      }).unplaced,
    ).toEqual([
      { clipId: 'quiet', reason: 'no-audio' },
      { clipId: 'still', reason: 'no-audio' },
      { clipId: 'blip', reason: 'too-short' },
    ]);
  });

  it('stays within a frame over ten minutes of 50 ppm clock drift', () => {
    seed = 11;
    const long = speech(700_000);
    const rec = heard(long, 30_000, 600_000, 0.5, 0.1, 50e-6); // started 30 s after the camera
    const ref = clip('cam', { start: 600, duration: 18_000 });
    const [move] = plan([ref, clip('rec')], { cam: long.slice(0, 600_000), rec }).moves;
    expect(Math.abs(move.start + move.residual - (600 + 900))).toBeLessThan(1);
  });

  it('moves a linked pair together through the timecode plan', () => {
    const rec = heard(world, 143_457, 200_000, 0.5, 0.1);
    const audio = clip('rec', { linkId: 'L', track: 'a1' });
    const video = clip('vid', { linkId: 'L', track: 'v2' }); // its file has no audio of its own
    const { moves, unplaced } = plan([REF, audio, video], { cam, rec, vid: new Float32Array(0) });
    expect(unplaced).toEqual([]);
    expect(moves.map(({ clipId, start }) => [clipId, start])).toEqual([
      ['rec', 4304],
      ['vid', 4304],
    ]);
    expect(moves[1].confidence).toBe(moves[0].confidence);
  });

  it('is sure of a clear match on a smoothed envelope, as a scratch mic gives', () => {
    // A one-pole low-pass of about 100 ms on the recorder's peaks blurs every onset. Loudness
    // alone then lands a frame early, and neighbouring lags, counted as the runner-up, would make
    // this clear match look uncertain.
    let held = 0;
    const rec = heard(world, 30_000, 200_000, 0.5, 0.02).map((v) => (held += (v - held) / 100));
    const [move] = plan([REF, clip('rec')], { cam, rec }).moves;
    expect(move).toMatchObject({ clipId: 'rec', start: 900, uncertain: false });
  });

  it('keeps the fine search to lags sharing the 10 s minimum', () => {
    // Two 10 s recordings: only lag 0 shares all 10 s, so a true 7 ms shift cannot be taken.
    const ref = clip('cam', { start: 600 });
    const [move] = plan([ref, clip('rec')], {
      cam: world.slice(50_000, 60_000),
      rec: world.slice(50_007, 60_007),
    }).moves;
    expect(move).toMatchObject({ clipId: 'rec', start: 600, residual: 0 });
  });

  it('is unsure when no other lag is there to compare, and sure only of the same file', () => {
    // Two 10 s recordings leave one lag to try, so even a good fit there has nothing to beat.
    const ref = clip('cam', { start: 600 });
    const same = world.slice(50_000, 60_000);
    const [move] = plan([ref, clip('rec')], {
      cam: same,
      rec: heard(same, 0, 10_000, 0.5, 0.05),
    }).moves;
    expect(move).toMatchObject({ uncertain: true });
    expect(Number.isFinite(move.confidence)).toBe(true);
  });

  it('places a part of the same file 13 hours on without wrapping round midnight', () => {
    const later = clip('later', { assetId: 'cam', offset: 13 * 3600 * 30 });
    expect(plan([REF, later], { cam }).moves).toEqual([
      { clipId: 'later', start: 1_404_600, residual: 0, confidence: Infinity, uncertain: false },
    ]);
  });
});
