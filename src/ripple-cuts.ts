import { followCaptions } from './caption-edit';
import type { FrameRange } from './derive';
import type { Edit } from './project';
import { splitLinked, ZOOM_LIMITS } from './timeline-model';

// Sorted, with empty and reversed ranges dropped and those that overlap or touch merged.
function normalized(ranges: FrameRange[]): FrameRange[] {
  for (const { start, end } of ranges)
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0)
      throw new RangeError(`A range must be whole frames from 0, got ${start} to ${end}.`);
  const merged: FrameRange[] = [];
  for (const range of ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

// One range out of the clips, zooms and chapters, everything after it moved up by its length.
function removeOne(edit: Edit, { start, end }: FrameRange): Edit {
  const gap = end - start;
  const all = () => true;
  const cut = splitLinked(splitLinked(edit.clips, start, all, true), end, all, true);
  const clips = cut
    .filter((c) => c.start < start || c.start >= end)
    .map((c) => (c.start >= end ? { ...c, start: c.start - gap } : c));
  const zooms = edit.zooms.flatMap((zoom) => {
    const zoomEnd = zoom.start + zoom.duration;
    if (zoomEnd <= start) return [zoom];
    if (zoom.start >= end) return [{ ...zoom, start: zoom.start - gap }];
    // What stays is the part before the range plus the part after it.
    const kept = Math.max(0, start - zoom.start) + Math.max(0, zoomEnd - end);
    return kept < ZOOM_LIMITS.minFrames
      ? []
      : [{ ...zoom, start: Math.min(zoom.start, start), duration: kept }];
  });
  const chapters = edit.chapters
    ?.map((c) =>
      c.frame >= end
        ? { ...c, frame: c.frame - gap }
        : c.frame > start
          ? { ...c, frame: start }
          : c,
    )
    .filter((c, i, list) => i === 0 || c.frame !== list[i - 1].frame);
  return { ...edit, clips, zooms, ...(chapters && { chapters }) };
}

/**
 * The edit with `ranges` of the timeline taken out of every track, the rest moving up to close
 * each gap. Clips are cut at the range edges, linked pieces together; a zoom that spans or
 * overlaps a range shrinks to what lies outside it, and is dropped when under the minimum length;
 * a chapter inside a range moves to its start, and where two land on one frame the earlier stays.
 * Captions follow their clips. The ranges may come in any order and overlap or touch; empty and
 * reversed ones do nothing. Locks are not checked: that is the caller's.
 * @throws {RangeError} When a range is not whole frames from 0 and finite.
 */
export function rippleRemove(edit: Edit, ranges: FrameRange[]): Edit {
  const merged = normalized(ranges);
  if (!merged.length) return edit;
  // Last first, so a range's frames are untouched by the removals before it.
  return followCaptions(edit, merged.reduceRight(removeOne, edit));
}
