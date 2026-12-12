import { CAPTION_MIN_FRAMES } from './captions';
import { MASK_LIMITS, validateMask, type Mask } from './masks';
import type { Edit } from './project';
import type { Caption, Captions } from './subtitle-style';
import { sliceText } from './subtitles';
import { splitClip, ZOOM_LIMITS, type Clip } from './timeline-model';

/** A run of timeline frames: `start` is included, `end` excluded. */
export type FrameRange = { start: number; end: number };

/**
 * The spans clipped to `range` and moved so the range starts at frame 0. A span that crosses an
 * edge is cut there; one that only touches an edge, lies outside, is empty, or is left under
 * `minFrames` by the cut is dropped, whatever `minFrames` is. Every other field of a span is kept.
 */
export function rebaseSpans<T extends { start: number; duration: number }>(
  spans: readonly T[],
  range: FrameRange,
  minFrames = 1,
): T[] {
  return spans.flatMap((span) => {
    const start = Math.max(span.start, range.start);
    const end = Math.min(span.start + span.duration, range.end);
    return end > start && end - start >= minFrames
      ? [{ ...span, start: start - range.start, duration: end - start }]
      : [];
  });
}

/**
 * The masks clipped to `range` and moved so it starts at frame 0, like {@link rebaseSpans}. A piece
 * cut under `MASK_LIMITS.minFrames` grows to the minimum inside the range rather than being
 * dropped, so every frame a mask hid stays hidden; a range shorter than the minimum leaves the
 * mask running past its end.
 * @throws {RangeError} When a moved mask fails `validateMask`.
 */
export function rebaseMasks(masks: readonly Mask[] = [], range: FrameRange): Mask[] {
  const length = range.end - range.start;
  return rebaseSpans(masks, range).map((mask) => {
    const duration = Math.max(mask.duration, MASK_LIMITS.minFrames);
    const start = Math.max(0, Math.min(mask.start, length - duration));
    return validateMask({ ...mask, start, duration });
  });
}

const fail = (message: string): never => {
  throw new RangeError(message);
};

// splitClip names a right half `<id>-<frame>`, which a zoom may already own, and selection is one
// namespace: a clip that came from a cut takes a `.n` suffix until no kept zoom has its ID.
function clearZoomIds(clips: Clip[], original: Clip[], zooms: { id: string }[]): Clip[] {
  const old = new Set(original.map((clip) => clip.id));
  const taken = new Set([...clips, ...zooms].map((item) => item.id));
  const zoomIds = new Set(zooms.map((zoom) => zoom.id));
  return clips.map((clip) => {
    if (old.has(clip.id) || !zoomIds.has(clip.id)) return clip;
    let n = 2;
    while (taken.has(`${clip.id}.${n}`)) n++;
    taken.add(`${clip.id}.${n}`);
    return { ...clip, id: `${clip.id}.${n}` };
  });
}

// Cut every clip that crosses each frame, as `splitWhere` does, and say which input clip each piece
// came from: piece ID to input clip ID. A right half takes the
// owner of the clip it was cut from, so a piece cut twice still belongs to one input clip.
function cutClips(clips: Clip[], frames: number[]): { cut: Clip[]; owner: Map<string, string> } {
  const owner = new Map(clips.map((clip) => [clip.id, clip.id]));
  const cut = frames.reduce(
    (list, frame) =>
      list
        .filter((c) => c.start < frame && frame < c.start + c.duration)
        .reduce((next, c) => {
          const had = new Set(next.map((clip) => clip.id));
          const split = splitClip(next, c.id, frame);
          const right = split.find((clip) => !had.has(clip.id));
          if (right) owner.set(right.id, owner.get(c.id)!);
          return split;
        }, list),
    clips,
  );
  return { cut, owner };
}

// The clip a caption stays linked to inside a range: of the retained pieces of its own input clip,
// as `cutClips` recorded them, the one that overlaps `span` most. None when the caption has no
// clip, or no piece of it is retained. Nothing is inferred from track or time, so another clip
// over the same footage is never taken for it.
function linkAfter(
  caption: Caption,
  span: { start: number; end: number },
  pieces: Clip[],
): string | undefined {
  const reach = (piece: Clip) =>
    Math.min(piece.start + piece.duration, span.end) - Math.max(piece.start, span.start);
  return [...pieces].sort((p, q) => reach(q) - reach(p))[0]?.id;
}

// The captions inside a range: each is cut once, from the caption as it stands on the original
// timeline, to the part inside the range, its text keeping the whole words whose middle is in that
// part. The rest move so the range starts at frame 0. A caption keeps its ID, and its link goes to
// the retained piece of its clip that overlaps it most.
function sliceCaptions(
  captions: Captions,
  pieces: Map<string, Clip[]>,
  range: FrameRange,
): Captions {
  const items = captions.items.flatMap(({ clipId: owner, ...item }) => {
    const span = {
      start: Math.max(item.start, range.start),
      end: Math.min(item.start + item.duration, range.end),
    };
    // ponytail: a remnant under the editor's 6-frame minimum is dropped with its words, not kept
    // as a flash; a caption that short before the cut goes too. Keep it if that ever matters.
    if (span.end - span.start < CAPTION_MIN_FRAMES) return [];
    const whole = span.start === item.start && span.end === item.start + item.duration;
    const text = whole
      ? item.text
      : sliceText(
          item.text,
          (span.start - item.start) / item.duration,
          (span.end - item.start) / item.duration,
        );
    if (!text) return [];
    const clipId = linkAfter(item, span, (owner !== undefined && pieces.get(owner)) || []);
    return [
      {
        ...item,
        ...(clipId !== undefined && { clipId }),
        start: span.start - range.start,
        duration: span.end - span.start,
        text,
      },
    ];
  });
  return { ...captions, items };
}

function validateRange({ start, end }: FrameRange, sequenceEnd: number): void {
  if (![start, end].every(Number.isInteger) || start < 0)
    fail('A range must be whole frames from 0.');
  if (end <= start) fail('A range cannot be empty or reversed.');
  if (end > sequenceEnd)
    fail(`The range ends at ${end}, past the end of the sequence at ${sequenceEnd}.`);
}

/**
 * The part of an edit inside a timeline range, as an edit of its own that starts at frame 0.
 *
 * Clips are cut at both edges and moved; a cut clip's source offset advances by the frames cut off
 * its front, so every clip still shows the same source frame at the same moment. Zooms are clipped
 * and moved, and one left under `ZOOM_LIMITS.minFrames` is dropped. A zoom that crosses an edge
 * keeps its authored ramps, so its cut edge starts a fresh ramp. Chapters inside the range are
 * moved, and masks are cut and moved by `rebaseMasks`. A caption crossing an edge is cut once, with its text in proportion, and stays linked to
 * the retained piece of its own clip that it overlaps most. The layout and track registry are
 * copied; ids are kept, except that a clip piece made by a cut takes a `.n` suffix when a kept zoom
 * already owns its `<id>-<frame>`. Nothing is shared with `edit`.
 *
 * @returns The sliced edit and its length in frames.
 * @throws {RangeError} When the range is not whole frames from 0, is empty or reversed, ends past
 * the sequence, or covers no clip.
 */
export function sliceEdit(edit: Edit, range: FrameRange): { edit: Edit; frames: number } {
  const copy = structuredClone(edit);
  validateRange(
    range,
    copy.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0),
  );
  const zooms = rebaseSpans(copy.zooms, range, ZOOM_LIMITS.minFrames);
  const { cut: raw, owner } = cutClips(copy.clips, [range.start, range.end]);
  const cut = clearZoomIds(raw, copy.clips, zooms);
  const inside = (clip: Clip) =>
    clip.start >= range.start && clip.start + clip.duration <= range.end;
  // Input clip ID to its retained pieces under their final IDs (a rename keeps its place in `cut`).
  const pieces = new Map<string, Clip[]>();
  cut.forEach((clip, i) => {
    if (inside(clip))
      pieces.set(owner.get(raw[i].id)!, [...(pieces.get(owner.get(raw[i].id)!) ?? []), clip]);
  });
  const clips = cut.filter(inside).map((clip) => ({ ...clip, start: clip.start - range.start }));
  if (!clips.length) fail('The range covers no clip.');
  const chapters = (copy.chapters ?? [])
    .filter((chapter) => chapter.frame >= range.start && chapter.frame < range.end)
    .map((chapter) => ({ ...chapter, frame: chapter.frame - range.start }));
  const masks = rebaseMasks(copy.masks, range);
  const { chapters: _before, masks: _masks, ...rest } = copy;
  return {
    edit: {
      ...rest,
      clips,
      zooms,
      ...(copy.captions && {
        captions: sliceCaptions(copy.captions, pieces, range),
      }),
      ...(chapters.length && { chapters }),
      ...(masks.length && { masks }),
    },
    frames: range.end - range.start,
  };
}
