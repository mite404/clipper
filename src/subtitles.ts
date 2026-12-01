import { MAX_TEXT, cleanLines } from './subtitle-style';
import { outPoint, splitOffset, timelineAt } from './retime';
import {
  FPS,
  MAX_FRAMES,
  audible,
  covers,
  isVoice,
  type Clip,
  type Track,
  type TrackDef,
} from './timeline-model';

/** A transcript segment, in source seconds: the shape of the transcriber's `TranscriptSegment`. */
type Segment = { start: number; end: number; text: string };

/** One subtitle on the timeline, in whole frames `[start, end)`. Text may be several lines. */
export type Cue = { start: number; end: number; text: string };

/** The part of a clip a cue needs: where it sits on the timeline and where its source starts. */
// `exact` cuts words on the unrounded source line even for an unretimed clip, which a use next to a
// retimed one needs so each word lands on exactly one side of their join.
type Use = Pick<Clip, 'start' | 'duration' | 'offset' | 'speed' | 'sourceEnd'> & { exact?: true };

// The timeline frame a source time plays at, fractional between frames. At 1x it is the legacy
// expression in its legacy order; otherwise `timelineAt`, the one place a clip's speed enters.
const timelineFrame = (use: Use, seconds: number): number =>
  use.speed === undefined ? use.start + seconds * FPS - use.offset : timelineAt(use, seconds * FPS);

// A cue under half a frame drops; the tolerance keeps a cue of exactly half a frame despite float
// error in `seconds * FPS`.
const HALF_FRAME = 0.5 - 1e-9;

/** The words of a text with where each starts and ends in it. Rows and spacing stay in the text. */
export const wordsOf = (text: string) =>
  [...text.matchAll(/\S+/g)].map((word) => ({ at: word.index, to: word.index + word[0].length }));

/**
 * The part of a text from `from` to `to`, fractions of its characters: the words whose middle
 * falls in [from, to), as they sit in the text. Empty when none does.
 */
export function sliceText(text: string, from: number, to: number): string {
  const words = wordsOf(text);
  const total = words.reduce((sum, word) => sum + word.to - word.at, 0);
  let seen = 0;
  const kept = words.filter((word) => {
    const length = word.to - word.at;
    const middle = (seen + length / 2) / total;
    seen += length;
    return middle >= from && middle < to;
  });
  return kept.length ? text.slice(kept[0].at, kept[kept.length - 1].to) : '';
}

/**
 * The cues one timeline use of a transcribed source shows: each segment, in source seconds, maps
 * through the clip's offset to timeline frames, rounds to the nearest whole frame and is cut to
 * the clip. A segment wholly in footage the clip does not keep is dropped, so trimmed-away words
 * never show, and so is one under half a frame long (judged before rounding) or whose rounded ends
 * meet. A segment the clip's edge cuts keeps only the words whose middle is in the part kept, so
 * the words of the discarded part never show; `sliceText` decides which. Contiguous clips, such as
 * the halves of a split, are cut at their outer ends only: pass them as one use, as
 * `buildCaptions` does.
 */
export function cuesForUse(use: Use, segments: Segment[]): Cue[] {
  // A retimed use, or one beside it, cuts a segment to the footage the clip really shows, exactly
  // at its out point, and splits the words by the unrounded source fraction of that part.
  const exact = use.exact || use.speed !== undefined || use.sourceEnd !== undefined;
  const cue = exact ? exactCue : roundedCue;
  return segments.flatMap((segment) => {
    if (((segment.end - segment.start) * FPS) / (use.speed ?? 1) < HALF_FRAME) return [];
    return cue(use, segment);
  });
}

// Whether text shows, and the cue for it between two whole frames.
const shownCue = (first: number, last: number, text: string): Cue[] =>
  text ? [{ start: first + 0, end: last + 0, text }] : [];

// The cue of one segment cut where its words are on the footage the use shows, in unrounded source.
function exactCue(use: Use, { start, end, text }: Segment): Cue[] {
  const [a, b] = [Math.max(start, use.offset / FPS), Math.min(end, outPoint(use) / FPS)];
  const first = Math.max(use.start, Math.round(timelineFrame(use, a)));
  const last = Math.min(use.start + use.duration, Math.round(timelineFrame(use, b)));
  if (last <= first) return [];
  const whole = a === start && b === end;
  return shownCue(
    first,
    last,
    whole ? text : sliceText(text, (a - start) / (end - start), (b - start) / (end - start)),
  );
}

// The cue of one segment of an unretimed use: rounded to whole frames, then cut to the use.
function roundedCue(use: Use, { start, end, text }: Segment): Cue[] {
  const [whole, wholeEnd] = [
    Math.round(timelineFrame(use, start)),
    Math.round(timelineFrame(use, end)),
  ];
  const first = Math.max(use.start, whole);
  const last = Math.min(use.start + use.duration, wholeEnd);
  if (last <= first) return [];
  const cut = first > whole || last < wholeEnd;
  const kept = cut
    ? sliceText(text, (first - whole) / (wholeEnd - whole), (last - whole) / (wholeEnd - whole))
    : text;
  return shownCue(first, last, kept);
}

/** A clip that carries dialogue, with the segments of its source. */
export type VoiceUse = { clip: Clip; segments: Segment[]; rank: number };

/**
 * The clips whose words become captions: those on an audible voice track whose source has a
 * transcript, in track registry order and then list order, each with its track's `rank` among them.
 * Mute and solo decide audibility as they do in the mix, so a muted voice track has no captions.
 */
export function voiceUses(
  clips: Clip[],
  tracks: TrackDef[],
  muted: Track[],
  solo: Track[],
  sources: { id: string; transcript?: { segments: Segment[] } }[],
): VoiceUse[] {
  return tracks
    .filter((track) => isVoice(track) && audible(track.id, muted, solo))
    .flatMap((track, rank) =>
      clips
        .filter((clip) => clip.track === track.id)
        .flatMap((clip) => {
          const segments = sources.find(({ id }) => id === clip.assetId)?.transcript?.segments;
          return segments ? [{ clip, segments, rank }] : [];
        }),
    );
}

/** How `buildCaptions` lays text out. Times are in frames. */
export type CaptionOptions = {
  charsPerLine: number;
  lines: 1 | 2;
  /** A caption shorter than this is extended into free space. */
  minDuration: number;
  /** The frames kept clear before the next caption. */
  gap: number;
};
export const CAPTION_DEFAULTS: CaptionOptions = {
  charsPerLine: 42,
  lines: 2,
  minDuration: 30,
  gap: 2,
};
export const CAPTION_LIMITS = {
  charsPerLine: { min: 20, max: 60 },
  minDuration: { min: 0, max: 150 },
  gap: { min: 0, max: 10 },
};

/** A caption before it has an ID, linked to the voice clip its words came from. */
export type Draft = { start: number; duration: number; text: string; clipId: string };

// A line of speech on the timeline. `clips` are the clips it plays through, to name the one a
// caption belongs to.
type Chunk = { start: number; end: number; text: string; rank: number; clips: Clip[] };
// What the lines become once overlapping speech is stacked and paged.
type Stretch = { start: number; end: number; text: string; clipId: string };

// Greedy word wrap; a word longer than the width takes a row to itself.
function wrap(text: string, width: number): string[] {
  const rows: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = rows.at(-1);
    if (last !== undefined && last.length + 1 + word.length <= width)
      rows[rows.length - 1] += ` ${word}`;
    else rows.push(word);
  }
  return rows;
}

// A line cut into caption-sized chunks of `lines` rows, the time divided by characters. A chunk
// that rounds to no frames joins the one before it, so no word is lost.
function chunksOf(line: Chunk, { charsPerLine, lines }: CaptionOptions): Chunk[] {
  const rows = wrap(line.text, charsPerLine);
  const groups = Array.from({ length: Math.ceil(rows.length / lines) }, (_, i) =>
    rows.slice(i * lines, (i + 1) * lines),
  );
  const weight = (rowsOf: string[]) => rowsOf.reduce((sum, row) => sum + row.length, 0);
  const total = weight(rows);
  const length = line.end - line.start;
  let used = 0;
  const made: Chunk[] = [];
  let pending = ''; // → leading groups that round to no frames, for the first group that has one
  for (const group of groups) {
    const from = line.start + Math.round((length * used) / total);
    used += weight(group);
    const to = line.start + Math.round((length * used) / total);
    const text = group.join('\n');
    const last = made.at(-1);
    if (to > from) {
      made.push({ ...line, start: from, end: to, text: pending ? `${pending} ${text}` : text });
      pending = '';
    } else if (last) last.text += ` ${text}`;
    else pending = pending ? `${pending} ${text}` : text;
  }
  return made;
}

// The rows of overlapping speech in groups of at most `lines`, a group to a page of the stretch
// they share. A stretch with fewer frames than pages holds more rows a page: no word is lost to
// the limit.
function pages(
  start: number,
  end: number,
  rows: { text: string; clips: Clip[] }[],
  lines: number,
): Stretch[] {
  const length = end - start;
  const per = Math.max(lines, Math.ceil(rows.length / length));
  const count = Math.ceil(rows.length / per);
  return Array.from({ length: count }, (_, k) => {
    const group = rows.slice(k * per, (k + 1) * per);
    const at = start + Math.round((length * k) / count);
    const link = group[0].clips.find((clip) => covers(clip, at)) ?? group[0].clips[0];
    return {
      start: at,
      end: start + Math.round((length * (k + 1)) / count),
      text: group.map((row) => row.text).join('\n'),
      clipId: link.id,
    };
  });
}

// Where chunks overlap in time, one stretch per overlap with the lines stacked in rank order and
// paged to `lines` rows.
// ponytail: every boundary against every chunk; sweep if a transcript of tens of thousands of
// segments makes that slow.
function stack(chunks: Chunk[], lines: number): Stretch[] {
  const bounds = [...new Set(chunks.flatMap(({ start, end }) => [start, end]))].sort(
    (a, b) => a - b,
  );
  return bounds.slice(1).flatMap((end, i) => {
    const start = bounds[i];
    const active = chunks
      .filter((c) => c.start <= start && c.end >= end)
      .sort((a, b) => a.rank - b.rank || a.start - b.start);
    const rows = active.flatMap(({ text, clips }) =>
      text.split('\n').map((row) => ({ text: row, clips })),
    );
    return rows.length ? pages(start, end, rows, lines) : [];
  });
}

// One stretch of footage in a use: clips that touch on the timeline, share a track and a source
// and have one timeline to source line, as the halves of a split do. Their words are cut at the
// stretch's ends only, so a segment across a cut stays whole. Pieces with another line, such as
// rounded retimed ones, are separate stretches.
type Run = Use & { rank: number; assetId: string; clips: Clip[]; segments: Segment[] };
// Whether `clip` plays on from the run's last clip: the same source on one rank, touching on the
// timeline, at one speed, with one timeline to source line and no jump in the footage.
const continuesRun = (run: Run, clip: Clip, rank: number): boolean =>
  run.rank === rank &&
  run.assetId === clip.assetId &&
  run.start + run.duration === clip.start &&
  (run.speed ?? 1) === (clip.speed ?? 1) &&
  splitOffset(run, clip.start - run.start) === clip.offset &&
  outPoint(run.clips[run.clips.length - 1]) === clip.offset;

const retimed = (run: Run): boolean => run.speed !== undefined || run.sourceEnd !== undefined;

// The run ends where its last clip's footage does, which a cut-back out point can move. A run that
// plays on from a retimed one in the source is cut on the same unrounded line.
function settle(runs: Run[]): void {
  for (const run of runs) {
    const end = outPoint(run.clips[run.clips.length - 1]);
    if (end !== outPoint(run)) run.sourceEnd = end;
  }
  const joins = (a: Run, b: Run) =>
    a !== b &&
    a.rank === b.rank &&
    a.assetId === b.assetId &&
    outPoint(a) === b.offset &&
    a.start + a.duration === b.start; // touching on the timeline, not just in the source
  for (const a of runs)
    for (const b of runs) if (joins(a, b) && (retimed(a) || retimed(b))) a.exact = b.exact = true;
}

function runsOf(uses: VoiceUse[]): Run[] {
  const runs: Run[] = [];
  for (const { clip, segments, rank } of [...uses].sort((a, b) => a.clip.start - b.clip.start)) {
    const run = runs.find((r) => continuesRun(r, clip, rank));
    if (run) {
      run.duration += clip.duration;
      run.clips.push(clip);
    } else
      runs.push({
        start: clip.start,
        duration: clip.duration,
        offset: clip.offset,
        ...(clip.speed !== undefined && { speed: clip.speed }),
        rank,
        assetId: clip.assetId,
        clips: [clip],
        segments,
      });
  }
  settle(runs);
  return runs;
}

function checked(options: Partial<CaptionOptions>): CaptionOptions {
  const all = { ...CAPTION_DEFAULTS, ...options };
  const { charsPerLine, minDuration, gap } = CAPTION_LIMITS;
  const whole = (value: number, { min, max }: { min: number; max: number }, name: string) => {
    if (!Number.isInteger(value) || value < min || value > max)
      throw new RangeError(`${name} must be a whole number from ${min} to ${max}, got ${value}.`);
  };
  whole(all.charsPerLine, charsPerLine, 'charsPerLine');
  whole(all.minDuration, minDuration, 'minDuration');
  whole(all.gap, gap, 'gap');
  if (all.lines !== 1 && all.lines !== 2)
    throw new RangeError(`lines must be 1 or 2, got ${String(all.lines)}.`);
  return all;
}

/**
 * Captions for the dialogue of `uses`, from the transcript as it is now. Each segment maps through
 * its clip with `cuesForUse`, so trimmed-away words never appear, and is cut into captions of
 * `lines` rows of up to `charsPerLine` characters, the segment's time shared out by characters
 * (the transcript gives times for whole segments, so timing inside a long one is approximate).
 * Speech that overlaps in time shows both lines, one caption with the lines in track order
 * (by `rank`), linked to the first line's clip. A caption shorter than `minDuration` is
 * extended into free space and each keeps `gap` frames before the next, never below one frame.
 * With a `range`, only captions mostly inside it are made, cut to it and never extended past it.
 * @throws {RangeError} When an option is not a whole number within CAPTION_LIMITS, or lines is not 1 or 2.
 */
export function buildCaptions(
  uses: VoiceUse[],
  options: Partial<CaptionOptions> = {},
  range?: { start: number; end: number },
): Draft[] {
  const all = checked(options);
  const chunks = runsOf(uses)
    .flatMap((run) =>
      cuesForUse(run, run.segments).map((cue) => ({ ...cue, rank: run.rank, clips: run.clips })),
    )
    .flatMap((line) => chunksOf(line, all));
  const inside = range
    ? chunks.flatMap((chunk) => {
        const middle = (chunk.start + chunk.end) / 2;
        const start = Math.max(chunk.start, range.start);
        const end = Math.min(chunk.end, range.end);
        return middle >= range.start && middle < range.end && end > start
          ? [{ ...chunk, start, end }]
          : [];
      })
    : chunks;
  const captions = stack(inside, all.lines);
  return captions.map((caption, i) => {
    const next = captions[i + 1];
    const limit = Math.min(
      next ? next.start - all.gap : Infinity,
      range?.end ?? Infinity,
      MAX_FRAMES,
    );
    let end = caption.end;
    if (end - caption.start < all.minDuration)
      end = Math.max(end, Math.min(caption.start + all.minDuration, limit));
    if (next && end > limit) end = Math.max(caption.start + 1, limit);
    // ponytail: two overlapping rows of words over 2000 characters each would pass 4000, which
    // parseCaptions refuses, so the text is cut; speech has no such words.
    const text =
      caption.text.length > MAX_TEXT ? caption.text.slice(0, MAX_TEXT).trimEnd() : caption.text;
    return { start: caption.start, duration: end - caption.start, text, clipId: caption.clipId };
  });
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

// Cues in time order, each checked, with every line cleaned: a blank line would end a cue.
function ordered(cues: Cue[]): Cue[] {
  for (const cue of cues)
    if (!(cue.end > cue.start))
      throw new RangeError(`A cue must end after it starts, got ${cue.start} to ${cue.end}.`);
  return [...cues]
    .sort((a, b) => a.start - b.start)
    .map((cue) => {
      const text = cleanLines(cue.text);
      if (!text) throw new RangeError('A cue needs text, got none.');
      return { ...cue, text };
    });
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
