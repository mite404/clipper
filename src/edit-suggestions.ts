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
  const { minSilence = 1, padding = 0.1 } = options;
  const sorted = checked(segments, minSilence, padding).sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  const blockers = sorted
    .filter(({ text }) => !isFiller(text))
    .map(({ start, end }) => ({ start: start - padding, end: end + padding }));
  // Each reason is cut down by the speech before merging, so a piece keeps only reasons it overlaps.
  return merge(candidates(sorted, minSilence).flatMap((run) => without(run, blockers))).map(
    ({ start, end, reasons }) => ({
      start,
      end,
      reasons: REASONS.filter((reason) => reasons.has(reason)),
    }),
  );
}
