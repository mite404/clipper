import { FPS, type Clip } from './timeline-model';

/** A transcript segment, in source seconds: the shape of the transcriber's `TranscriptSegment`. */
type Segment = { start: number; end: number; text: string };

/** One subtitle on the timeline, in whole frames `[start, end)`. */
export type Cue = { start: number; end: number; text: string };

/** The part of a clip a cue needs: where it sits on the timeline and where its source starts. */
type Use = Pick<Clip, 'start' | 'duration' | 'offset'>;

// The timeline frame a source time plays at, before any shift, fractional between frames.
// ponytail: speed 1 only. When retime.ts lands, replace this with `timelineAt(use, seconds * FPS)`,
// which is the one place a clip's speed enters, and derive `retainedRange` through `sourceAt`.
const timelineFrame = (use: Use, seconds: number): number => use.start + seconds * FPS - use.offset;

// A cue under half a frame drops; the tolerance keeps a cue of exactly half a frame despite float
// error in `seconds * FPS`.
const HALF_FRAME = 0.5 - 1e-9;

/** A span of source media, in seconds. */
export type SourceRange = { start: number; end: number };

/**
 * The source range a use retains when it is attached, from its offset and duration. This is only
 * the starting value: the use's effective range is `attachment.retained ?? retainedRange(use)`.
 * The attachment persists it, copies it unchanged to both halves on every split, and replaces it
 * only on a deliberate trim. Never derive it again from a split half, which is narrower.
 */
export function retainedRange({
  offset,
  duration,
}: Pick<Clip, 'offset' | 'duration'>): SourceRange {
  return { start: offset / FPS, end: (offset + duration) / FPS };
}

/**
 * The cues one timeline use of a transcribed source shows, in two steps.
 *
 * Eligibility: a segment, in source seconds, is eligible only if it overlaps `retained`, the use's
 * effective retained range, which the caller passes: `attachment.retained ?? retainedRange(use)`.
 * A segment wholly outside it sits in discarded footage and never shows, whatever the shift. The
 * default, the use's own range, is right only for a use that was never split or trimmed. A split
 * half, however many splits deep, passes the range its parent carried, unchanged: its own narrower
 * range would drop a cue that a shift moves across a split.
 *
 * Display: an eligible segment maps through the clip's offset to timeline frames and rounds to the
 * nearest whole frame. `shift` is this use's timing, in whole frames: positive shows every cue
 * earlier, negative later. The shifted cue is cut to the use's own range, so none shows outside
 * it, a cue half out is cut at the edge, and one wholly out is dropped. A segment under half a
 * frame long drops, judged before rounding, and so does one whose rounded ends meet (an exact half
 * frame can), so no cue is empty.
 * @throws {RangeError} When `shift` is not a whole number of frames.
 */
export function cuesForUse(
  use: Use,
  segments: Segment[],
  shift = 0,
  retained: SourceRange = retainedRange(use),
): Cue[] {
  if (!Number.isInteger(shift))
    throw new RangeError(`The subtitle shift must be a whole number of frames, got ${shift}.`);
  const [from, to] = [use.start, use.start + use.duration];
  return segments.flatMap(({ start, end, text }) => {
    const eligible = end > retained.start && start < retained.end;
    if (!eligible || (end - start) * FPS < HALF_FRAME) return [];
    const first = Math.max(from, Math.round(timelineFrame(use, start)) - shift);
    const last = Math.min(to, Math.round(timelineFrame(use, end)) - shift);
    return last > first ? [{ start: first + 0, end: last + 0, text }] : [];
  });
}

/**
 * The shift after a one-frame (`1`) or ten-frame (`10`) nudge. `earlier` raises it, as positive
 * shows cues earlier; `later` lowers it.
 */
export function nudgeShift(shift: number, direction: 'earlier' | 'later', step: 1 | 10): number {
  return (direction === 'earlier' ? shift + step : shift - step) + 0;
}

function clock(frame: number, separator: ',' | '.'): string {
  if (!Number.isInteger(frame) || frame < 0)
    throw new RangeError(`A subtitle frame must be a whole number from 0, got ${frame}.`);
  const ms = Math.round((frame * 1000) / FPS); // → whole milliseconds, frame 1 is 33
  const [h, m, s] = [
    Math.floor(ms / 3_600_000),
    Math.floor(ms / 60_000) % 60,
    Math.floor(ms / 1000) % 60,
  ];
  const pad = (n: number, width: number) => String(n).padStart(width, '0');
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${separator}${pad(ms % 1000, 3)}`;
}

/**
 * A timeline frame as SRT time, `HH:MM:SS,mmm`, to the nearest millisecond. Hours grow past two
 * digits rather than wrap.
 * @throws {RangeError} When the frame is not a whole number from 0.
 */
export const srtTime = (frame: number): string => clock(frame, ',');

/**
 * A timeline frame as WebVTT time, `HH:MM:SS.mmm`.
 * @throws {RangeError} When the frame is not a whole number from 0.
 */
export const vttTime = (frame: number): string => clock(frame, '.');

// Cues in time order, each checked, with the text on one line: a blank line would end a cue.
function ordered(cues: Cue[]): Cue[] {
  for (const cue of cues)
    if (!(cue.end > cue.start))
      throw new RangeError(`A cue must end after it starts, got ${cue.start} to ${cue.end}.`);
  return [...cues]
    .sort((a, b) => a.start - b.start)
    .map((cue) => ({ ...cue, text: cue.text.replace(/\s+/g, ' ').trim() }));
}

/**
 * The cues as SubRip text: a number, `start --> end` and the text, each block ending in a blank
 * line, in time order. No cues is an empty file.
 * @throws {RangeError} When a cue ends at or before its start.
 */
export function toSrt(cues: Cue[]): string {
  return ordered(cues)
    .map((cue, i) => `${i + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text}\n\n`)
    .join('');
}

// WebVTT reads `&` and `<` as markup and `-->` as a timing arrow, so each is escaped in the text.
const vttText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The cues as WebVTT text: a `WEBVTT` header, then `start --> end` and the escaped text for each
 * cue in time order.
 * @throws {RangeError} When a cue ends at or before its start.
 */
export function toVtt(cues: Cue[]): string {
  const blocks = ordered(cues).map(
    (cue) => `${vttTime(cue.start)} --> ${vttTime(cue.end)}\n${vttText(cue.text)}\n\n`,
  );
  return `WEBVTT\n\n${blocks.join('')}`;
}
