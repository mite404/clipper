import { sliceEdit, type FrameRange } from './derive';
import { assembleProgram } from './program';
import type { Edit } from './project';

/** The timeline's In and Out points: a frame each, or null when not set. */
export type Points = { in: number | null; out: number | null };

/**
 * The range the In and Out points mark. The Out point includes the frame it is set on, as in the
 * source pane, so the range ends one frame after it. With one point set the other is the start or
 * end of the sequence; the Out point past the end is the end.
 *
 * @returns null when neither point is set, when a point is negative or not a whole frame, when In
 * is after Out, or when In is not in the sequence.
 */
export function rangeOfPoints(points: Points, sequenceEnd: number): FrameRange | null {
  if (points.in === null && points.out === null) return null;
  const whole = (frame: number | null) => frame === null || (Number.isInteger(frame) && frame >= 0);
  if (!whole(points.in) || !whole(points.out)) return null;
  const start = points.in ?? 0;
  const end = Math.min(points.out === null ? sequenceEnd : points.out + 1, sequenceEnd);
  return start < end ? { start, end } : null;
}

/** The assets an edit's clips use, in library order: what a derived project has to embed. */
export function usedAssets<T extends { id: string }>(edit: Edit, assets: T[]): T[] {
  const used = new Set(edit.clips.map((clip) => clip.assetId));
  return assets.filter((asset) => used.has(asset.id));
}

/**
 * A teaser: each range of `edit` cut out and joined end to end, in the order given. A range may
 * repeat or overlap another.
 *
 * Playback ends at the last clip, so the last range must end on or before the end of its last
 * clip: a trailing gap would be cut off after Open and strand what lies in it (a chapter). Gaps
 * between ranges, and inside any range, are kept.
 *
 * @throws {RangeError} When there are no ranges, or a range is refused by `sliceEdit` or the last
 * one ends in a gap, in which case the message names it ("Range 2: ..."), or the parts cannot be
 * assembled.
 */
export function teaserOf(edit: Edit, ranges: FrameRange[]): Edit {
  const parts = ranges.map((range, i) => {
    try {
      return sliceEdit(edit, range);
    } catch (error) {
      if (error instanceof RangeError) throw new RangeError(`Range ${i + 1}: ${error.message}`);
      throw error;
    }
  });
  const last = parts[parts.length - 1];
  const reach = last?.edit.clips.reduce((end, c) => Math.max(end, c.start + c.duration), 0) ?? 0;
  if (last && reach < last.frames)
    throw new RangeError(
      `Range ${parts.length}: ends ${last.frames - reach} frames after its last clip, in a gap ` +
        'that playback would cut off. End it on a clip.',
    );
  return assembleProgram(parts).edit;
}
