// CLIP-26: Sync with audio waveforms, as a plan the editor shows before it moves anything. Pure:
// it matches the 1 ms peaks every source already keeps (media.ts), so nothing is decoded again and
// nothing leaves the browser. Each match becomes a stand-in start time for its source, and
// `planTimecodeSync` does the placing, so trims, links and refusals behave as timecode sync does.
import { WAVE_RATE } from './media';
import type { TimecodeResult } from './timecode';
import { planTimecodeSync, type SyncPlan } from './timecode-sync';
import { FPS, type Clip, type Track } from './timeline-model';

/**
 * A match is uncertain when its best fit is less than this many times stronger than the next-best
 * fit at least half a second away. Unrelated audio scores about 1, real matches 12 and more.
 * Uncertain moves are still offered; the confirm dialog says so.
 */
export const UNCERTAIN_BELOW = 4;

type Reason = SyncPlan['unplaced'][number]['reason'] | 'no-audio' | 'too-short';

/** `SyncPlan`, each move with how sure its audio match is. */
export type AudioSyncPlan = {
  reference: string;
  moves: (SyncPlan['moves'][number] & { confidence: number; uncertain: boolean })[];
  unplaced: { clipId: string; reason: Reason }[];
};

// A source's start against the reference file's, in seconds, and how sure that is; or why not.
type Match = { seconds: number; confidence: number } | 'no-audio' | 'too-short';

const COARSE = 100; // Hz: the whole-overlap search
const MIN_OVERLAP = 10; // seconds of audio two sources must share
const APART = 0.5; // seconds between the best fit and the next-best one counted against it
const REFINE = 20; // ms either side of the coarse fit searched at full rate

// Onsets of `peaks[from, to)` at `rate` Hz: max-pooled, log-compressed, rises only, mean removed.
// Onsets ignore gain and which microphone heard the room; the mean keeps long overlaps from winning.
function onsets(peaks: ArrayLike<number>, from: number, to: number, rate: number): Float64Array {
  const step = WAVE_RATE / rate;
  const out = new Float64Array(Math.max(0, Math.floor((to - from) / step)));
  let previous = 0;
  for (let i = 0; i < out.length; i++) {
    let loudest = 0;
    for (let k = 0; k < step; k++) loudest = Math.max(loudest, peaks[from + i * step + k]);
    const level = Math.log1p(100 * loudest);
    out[i] = Math.max(0, level - previous);
    previous = level;
  }
  const mean = out.reduce((sum, v) => sum + v, 0) / (out.length || 1);
  return out.map((v) => v - mean);
}

// In-place radix-2 FFT; `inverse` leaves the result scaled by the length.
function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / size;
    const [wr, wi] = [Math.cos(angle), Math.sin(angle)];
    for (let start = 0; start < n; start += size)
      for (let k = 0, cr = 1, ci = 0; k < size / 2; k++) {
        const p = start + k;
        const q = p + size / 2;
        const tr = re[q] * cr - im[q] * ci;
        const ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
        const turn = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = turn;
      }
  }
}

// Σ a[i + lag]·b[i] for every lag sharing at least `overlap` samples, by FFT. → the scores from
// the lowest such lag up, and that lag
// ponytail: scratch memory for a pair of 3 h sources: these four FFT arrays, 128 MiB at 100 Hz,
// then the two full-rate onset arrays `refine` reads, 165 MiB; the inputs, `Asset.peaks` at about
// 41 MiB per 3 h source, are resident already. Refine over a window, or split long takes, if
// multi-hour sources become common.
function correlate(a: Float64Array, b: Float64Array, overlap: number) {
  let n = 1;
  while (n < a.length + b.length) n <<= 1;
  const [ar, ai, br, bi] = [0, 0, 0, 0].map(() => new Float64Array(n));
  ar.set(a);
  br.set(b);
  fft(ar, ai);
  fft(br, bi);
  for (let i = 0; i < n; i++) {
    const re = ar[i] * br[i] + ai[i] * bi[i];
    ai[i] = ai[i] * br[i] - ar[i] * bi[i];
    ar[i] = re;
  }
  fft(ar, ai, true);
  const first = overlap - b.length;
  const scores = new Float64Array(Math.max(0, a.length - overlap - first + 1));
  for (let i = 0; i < scores.length; i++) scores[i] = ar[(first + i + n) % n] / n;
  return { scores, first };
}

// The lag of the best score, and how many times it beats the best one at least `apart` away.
function best({ scores, first }: ReturnType<typeof correlate>, apart: number) {
  let at = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[at]) at = i;
  let next = -Infinity;
  for (let i = 0; i < scores.length; i++)
    if (Math.abs(i - at) >= apart) next = Math.max(next, scores[i]);
  const top = scores[at] ?? 0;
  // No lag to compare against is thin evidence, so 0; a runner-up at or below zero caps the ratio
  // at 1000, keeping Infinity for clips of the same file.
  const confidence = top <= 0 || next === -Infinity ? 0 : top / Math.max(next, top / 1000);
  return { lag: first + at, confidence };
}

// The full-rate lag within REFINE ms of `around` that still shares `overlap` samples, by direct
// products.
function refine(a: Float64Array, b: Float64Array, around: number, overlap: number): number {
  let [lag, top] = [around, -Infinity];
  const last = Math.min(around + REFINE, a.length - overlap);
  for (let at = Math.max(around - REFINE, overlap - b.length); at <= last; at++) {
    let sum = 0;
    for (let i = Math.max(0, at); i < Math.min(a.length, b.length + at); i++)
      sum += a[i] * b[i - at];
    if (sum > top) [lag, top] = [at, sum];
  }
  return lag;
}

// Where `other` starts against the reference file, matched on the reference's retained `[from, to)`.
// ponytail: one offset per pair, so clocks that drift apart (about a frame per 10 min at 50 ppm)
// are matched at the overlap's middle; compare first-third and last-third lags to report drift.
// ponytail: tested on synthetic peaks only; a real camera scratch mic against a lav is the fixture.
function match(
  reference: ArrayLike<number>,
  from: number,
  to: number,
  other: ArrayLike<number>,
): Match {
  const [a, b] = [onsets(reference, from, to, COARSE), onsets(other, 0, other.length, COARSE)];
  if (!a.some(Boolean) || !b.some(Boolean)) return 'no-audio';
  const overlap = MIN_OVERLAP * COARSE;
  if (a.length < overlap || b.length < overlap) return 'too-short';
  const coarse = best(correlate(a, b, overlap), APART * COARSE);
  const scale = WAVE_RATE / COARSE;
  const lag = refine(
    onsets(reference, from, to, WAVE_RATE),
    onsets(other, 0, other.length, WAVE_RATE),
    coarse.lag * scale,
    MIN_OVERLAP * WAVE_RATE,
  );
  return { seconds: (from + lag) / WAVE_RATE, confidence: coarse.confidence };
}

// A source start time as `planTimecodeSync` takes it.
const startsAt = (seconds: number): TimecodeResult => ({
  found: true,
  seconds,
  rate: null,
  dropFrame: false,
  source: 'bext',
});

/**
 * Where each selected clip goes so its audio lines up with `reference`'s, which stays put: each
 * selected source's peaks are matched against the part of the reference's source the reference
 * clip shows, then placed exactly as `planTimecodeSync` places clips. Every match is offered, with
 * its confidence; one under UNCERTAIN_BELOW is marked uncertain. A source that is silent, has no
 * audio or holds under 10 s of it stays unplaced; a clip without audio linked to one that matched
 * moves with it and takes that match's confidence.
 * @param peaks each source's 1 ms peaks, by asset ID, as `Asset.peaks`
 * @throws {RangeError} When `reference` is not one of `clips`.
 */
export function planAudioSync(input: {
  clips: Clip[];
  selected: string[];
  reference: string;
  peaks: Record<string, ArrayLike<number>>;
  locked: Track[];
}): AudioSyncPlan {
  const { clips, reference, peaks } = input;
  const ref = clips.find((c) => c.id === reference);
  if (!ref) throw new RangeError(`The reference clip ${reference} is not on the timeline.`);
  const own = peaks[ref.assetId] ?? [];
  const end = ref.sourceEnd ?? ref.offset + ref.duration * (ref.speed ?? 1); // source frames
  const [from, to] = [ref.offset, end].map((f) =>
    Math.min(own.length, Math.round((f / FPS) * WAVE_RATE)),
  );

  const matches = new Map<string, Match>(); // asset ID → its match
  for (const clip of clips.filter((c) => input.selected.includes(c.id)))
    if (clip.assetId !== ref.assetId && !matches.has(clip.assetId))
      matches.set(clip.assetId, match(own, from, to, peaks[clip.assetId] ?? []));
  const timecodes: Record<string, TimecodeResult> = { [ref.assetId]: startsAt(0) };
  for (const [asset, found] of matches)
    if (typeof found !== 'string') timecodes[asset] = startsAt(found.seconds);

  const plan = planTimecodeSync({ ...input, timecodes, clock: 'relative' });
  const sureness = (c: Clip) => {
    const found = matches.get(c.assetId);
    return c.assetId === ref.assetId
      ? Infinity
      : typeof found === 'object'
        ? found.confidence
        : undefined;
  };
  // A clip placed by its link takes the least sure match among its link's members.
  const confidence = (c: Clip) =>
    sureness(c) ??
    Math.min(
      ...clips.filter((o) => c.linkId && o.linkId === c.linkId).flatMap((o) => sureness(o) ?? []),
    );
  return {
    reference,
    moves: plan.moves.map((move) => {
      const sure = confidence(clips.find((c) => c.id === move.clipId)!);
      return { ...move, confidence: sure, uncertain: sure < UNCERTAIN_BELOW };
    }),
    unplaced: plan.unplaced.map(({ clipId, reason }) => {
      const found = matches.get(clips.find((c) => c.id === clipId)!.assetId);
      return {
        clipId,
        reason: reason === 'no-timecode' && typeof found === 'string' ? found : reason,
      };
    }),
  };
}

/** What sync.worker.ts posts back: the plan, or why it could not be made. */
export type SyncWorkerMessage =
  | { type: 'done'; plan: AudioSyncPlan }
  | { type: 'error'; message: string };
