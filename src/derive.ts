import type { Edit } from './project';
import { splitWhere, ZOOM_LIMITS, type Clip } from './timeline-model';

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
 * moved. The layout and track registry are copied; ids are kept, except that a clip piece made by
 * a cut takes a `.n` suffix when a kept zoom already owns its `<id>-<frame>`. Nothing is shared
 * with `edit`.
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
  const cut = [range.start, range.end].reduce(
    (clips, frame) => splitWhere(clips, frame, () => true),
    copy.clips,
  );
  const zooms = rebaseSpans(copy.zooms, range, ZOOM_LIMITS.minFrames);
  const clips = clearZoomIds(
    cut
      .filter((clip) => clip.start >= range.start && clip.start + clip.duration <= range.end)
      .map((clip) => ({ ...clip, start: clip.start - range.start })),
    copy.clips,
    zooms,
  );
  if (!clips.length) fail('The range covers no clip.');
  const chapters = (copy.chapters ?? [])
    .filter((chapter) => chapter.frame >= range.start && chapter.frame < range.end)
    .map((chapter) => ({ ...chapter, frame: chapter.frame - range.start }));
  const { chapters: _before, ...rest } = copy;
  return {
    edit: {
      ...rest,
      clips,
      zooms,
      ...(chapters.length && { chapters }),
    },
    frames: range.end - range.start,
  };
}
