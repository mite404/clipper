import { outPoint, timelineAt } from './retime';
import { voiceUses } from './subtitles';
import { audible, FPS, isVoice, type Clip, type Track, type TrackDef } from './timeline-model';

/** A transcript segment, in source seconds: the shape of the transcriber's `TranscriptSegment`. */
type Segment = { start: number; end: number; text: string };
const REASONS = ['filler', 'silence'] as const;
/** Why a range is suggested. A merged range carries every reason, in REASONS order. */
type Reason = (typeof REASONS)[number];

/** A range of source media to consider cutting, in source seconds, with why. */
export type Suggestion = { start: number; end: number; reasons: Reason[] };

type Options = {
  /** A gap between segments is a silence only when longer than this, in seconds. Default 1. */
  minSilence?: number;
  /** The distance a suggestion keeps from real speech, in seconds. Default 0.1. */
  padding?: number;
};

// A segment made only of these words is a filler. Whole words, lower case, no punctuation.
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'erm']);
// The distance a suggestion keeps from real speech, in seconds, unless an option says otherwise.
const PADDING = 0.1;
// Float slack for `seconds` subtractions such as 3.2 - 2.2, which is 1.0000000000000004.
const EPS = 1e-9;

type Span = { start: number; end: number };
type Run = Span & { reasons: Set<Reason> };

function checked(segments: Segment[], minSilence: number, padding: number): Segment[] {
  for (const [name, value] of [
    ['minSilence', minSilence],
    ['padding', padding],
  ] as const)
    if (!Number.isFinite(value) || value < 0)
      throw new RangeError(`${name} must be a finite number from 0, got ${value}.`);
  return segments.map((segment) => {
    const { start, end, text } = (segment ?? {}) as Partial<Segment>;
    if (typeof start !== 'number' || typeof end !== 'number' || typeof text !== 'string')
      throw new TypeError('A segment needs a numeric start and end, and text.');
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start)
      throw new RangeError(
        `A segment must be finite, start at 0 or later and end after it starts, got ${start} to ${end}.`,
      );
    return { start, end, text };
  });
}

// True for a segment with words, all of them fillers: "Um...", "uh, erm". Not "um okay" or "".
// Combining marks stay with their word, so "er" plus an accent is a different word, never the
// filler "er" with punctuation stripped off it. That holds composed or not, so no normalising.
function isFiller(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean);
  return words.length > 0 && words.every((word) => FILLERS.has(word));
}

// Every filler segment, and every gap longer than `minSilence`. A gap runs from the furthest end
// seen so far to the next start, so a segment nested in a longer one opens none.
function candidates(sorted: Segment[], minSilence: number): Run[] {
  const runs: Run[] = [];
  let reach = Number.NEGATIVE_INFINITY;
  for (const { start, end, text } of sorted) {
    if (reach !== Number.NEGATIVE_INFINITY && start - reach > minSilence + EPS)
      runs.push({ start: reach, end: start, reasons: new Set(['silence']) });
    if (isFiller(text)) runs.push({ start, end, reasons: new Set(['filler']) });
    reach = Math.max(reach, end);
  }
  return runs;
}

// Ranges that touch or overlap become one, with the reasons of each.
function merge(runs: Run[]): Run[] {
  const merged: Run[] = [];
  for (const run of [...runs].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = merged.at(-1);
    if (last && run.start <= last.end) {
      last.end = Math.max(last.end, run.end);
      run.reasons.forEach((reason) => last.reasons.add(reason));
    } else merged.push({ ...run, reasons: new Set(run.reasons) });
  }
  return merged;
}

// The run with each blocker taken out, as the pieces left.
// ponytail: runs x blockers, which a transcript of thousands of segments handles; sweep if not.
function without(run: Run, blockers: Span[]): Run[] {
  const left = blockers.reduce<Span[]>(
    (pieces, blocker) =>
      pieces.flatMap(({ start, end }) =>
        blocker.end <= start || blocker.start >= end
          ? [{ start, end }]
          : [
              { start, end: Math.min(end, blocker.start) },
              { start: Math.max(start, blocker.end), end },
            ],
      ),
    [{ start: run.start, end: run.end }],
  );
  return left
    .filter((piece) => piece.end - piece.start > EPS)
    .map((piece) => ({ ...piece, reasons: run.reasons }));
}

// The runs as suggestions, each with its reasons in REASONS order.
const listed = (runs: Run[]): Suggestion[] =>
  runs.map(({ start, end, reasons }) => ({
    start,
    end,
    reasons: REASONS.filter((reason) => reasons.has(reason)),
  }));

/**
 * The cuts a transcript objectively suggests, in source seconds and time order: a silence is a gap
 * between segments longer than `minSilence`, and a filler is a segment of only "um", "uh", "erm"
 * and the like, matched by whole word, ignoring case and punctuation. A filler beside a silence
 * becomes one suggestion with both reasons. Every suggestion stays `padding` away from real
 * (non-filler) speech, so a cut never clips a word whose timestamp is a little off, and one the
 * padding eats completely is dropped. The recording's start and end are not suggested, since no
 * segment bounds them. The input order and the input itself do not matter or change. Each reason
 * is cut down by the speech before touching pieces merge, so a suggestion lists only the reasons
 * it still overlaps. A positive sliver of a millisecond or so can remain.
 *
 * Everything is in source seconds. To wire it in, intersect the cuts with the footage actually
 * retained, round inward to whole frames and drop any cut that comes out empty. Do not reuse the
 * subtitle display shift or its nearest-frame rounding, which would cut speech the padding kept.
 * @throws {TypeError} When a segment lacks a numeric start and end, or text.
 * @throws {RangeError} When a segment is not finite, starts before 0 or ends before it starts, or
 * an option is negative or not finite.
 */
export function suggestCuts(segments: Segment[], options: Options = {}): Suggestion[] {
  const { minSilence = 1, padding = PADDING } = options;
  const sorted = checked(segments, minSilence, padding).sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  const blockers = sorted
    .filter(({ text }) => !isFiller(text))
    .map(({ start, end }) => ({ start: start - padding, end: end + padding }));
  // Each reason is cut down by the speech before merging, so a piece keeps only reasons it overlaps.
  return listed(merge(candidates(sorted, minSilence).flatMap((run) => without(run, blockers))));
}

/** A suggested cut on the timeline: whole frames `[start, end)` of one clip, with why. */
export type TimelineCut = { clipId: string; start: number; end: number; reasons: Reason[] };

/**
 * The cuts `suggestCuts` finds in each clip's source transcript, on the timeline: each kept to the
 * source the clip retains, mapped through its offset and speed, and rounded inward to whole frames,
 * so a cut never takes a frame of speech at either edge. A cut that comes out empty is dropped, as
 * is every cut of a clip whose source has no transcript. Clips sharing a source each get their own.
 * In clip order, then time.
 * @throws {TypeError | RangeError} As `suggestCuts` does, for a bad option, or a bad transcript on a
 * source one of the clips plays.
 */
export function timelineCuts(
  clips: Clip[],
  sources: { id: string; transcript?: { segments: Segment[] } }[],
  options: Options = {},
): TimelineCut[] {
  const found = new Map<string, Suggestion[]>(); // source id → its cuts in source seconds
  const used = new Set(clips.map((clip) => clip.assetId));
  // A source no clip plays is not read, so its transcript cannot fail the clips that are.
  for (const { id, transcript } of sources)
    if (transcript && used.has(id)) found.set(id, suggestCuts(transcript.segments, options));
  return clips.flatMap((clip) =>
    (found.get(clip.assetId) ?? []).flatMap(({ start, end, reasons }) => {
      const [from, to] = [Math.max(start * FPS, clip.offset), Math.min(end * FPS, outPoint(clip))];
      // EPS absorbs float error such as 1.1 * 30 = 33.000000000000004, which would lose a frame.
      const first = Math.max(clip.start, Math.ceil(timelineAt(clip, from) - EPS));
      const last = Math.min(clip.start + clip.duration, Math.floor(timelineAt(clip, to) + EPS));
      return last > first
        ? [{ clipId: clip.id, start: first, end: last, reasons: [...reasons] }]
        : [];
    }),
  );
}

/** A cut on the timeline, in whole frames `[start, end)`, with every reason that found it. */
export type VoiceCut = { start: number; end: number; reasons: Reason[] };

// What a voice clip cannot give up: all of it while its source has no transcript, since any of it
// may be speech, otherwise each non-filler segment with the suggestions' padding, kept to the
// source the clip retains and rounded outward to whole frames. A filler is a cut, so it does not
// block. The segments are valid: `timelineCuts` read them.
function speech(clip: Clip, segments: Segment[] | undefined): Span[] {
  const to = clip.start + clip.duration;
  if (!segments) return [{ start: clip.start, end: to }];
  return segments
    .filter(({ text }) => !isFiller(text))
    .flatMap((segment) => {
      // Only the padded speech the clip retains can be heard: cut to its source range first.
      const from = Math.max((segment.start - PADDING) * FPS, clip.offset);
      const until = Math.min((segment.end + PADDING) * FPS, outPoint(clip));
      if (until <= from) return [];
      const first = Math.floor(timelineAt(clip, from) + EPS);
      // Rounding outward must not carry the blocker past the clip's last frame.
      const last = Math.min(to, Math.ceil(timelineAt(clip, until) - EPS));
      return last > first ? [{ start: first, end: last }] : [];
    });
}

/**
 * The cuts to offer for the dialogue on the audible voice tracks: each transcribed voice clip's
 * `timelineCuts`, merged where they overlap or touch. A cut never covers speech of another voice
 * clip: its non-filler segments block, and a clip with no transcript blocks its whole span, as any
 * of it may be speech. Clips on other tracks and muted tracks contribute nothing.
 * @throws {TypeError | RangeError} As `suggestCuts` does, for a bad transcript of a source an
 * audible voice clip plays.
 */
export function voiceCuts(
  clips: Clip[],
  tracks: TrackDef[],
  muted: Track[],
  solo: Track[],
  sources: { id: string; transcript?: { segments: Segment[] } }[],
): VoiceCut[] {
  const lanes = new Set(
    tracks.filter((t) => isVoice(t) && audible(t.id, muted, solo)).map((t) => t.id),
  );
  const voice = clips.filter((clip) => lanes.has(clip.track));
  const found = timelineCuts(voice, sources);
  const blocking = voice.flatMap((clip) =>
    speech(clip, sources.find((source) => source.id === clip.assetId)?.transcript?.segments),
  );
  const offered = merge(found.map((cut) => ({ ...cut, reasons: new Set(cut.reasons) })));
  return listed(offered.flatMap((run) => without(run, blocking)));
}

/** What the dialogue offers: cuts, nothing yet (no audible transcribed voice), or a bad transcript. */
export type CutsState = 'ready' | 'untranscribed' | 'unreadable';

/**
 * `voiceCuts` for the Inspector: the cuts with the state that explains an empty list. A transcript
 * `suggestCuts` refuses is `unreadable` and offers nothing, so the render that calls this never throws.
 */
export function suggestedCuts(...args: Parameters<typeof voiceCuts>): {
  cuts: VoiceCut[];
  state: CutsState;
} {
  try {
    const [clips, tracks, muted, solo, sources] = args;
    if (!voiceUses(clips, tracks, muted, solo, sources).length)
      return { cuts: [], state: 'untranscribed' };
    return { cuts: voiceCuts(...args), state: 'ready' };
  } catch {
    return { cuts: [], state: 'unreadable' };
  }
}
