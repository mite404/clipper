import { overwrite } from './timeline-model';

/** Anything on a single lane that has a place and a length in timeline frames. */
type Span = { id: string; start: number; duration: number };

/**
 * Move one item to a timeline frame, keeping its duration and overwriting the items it lands on;
 * a remnant shorter than `minFrames` goes. It stops at frame 0 and the sequence end.
 * @param total the sequence length in frames
 */
export function moveSpan<T extends Span>(
  items: T[],
  id: string,
  start: number,
  total: number,
  minFrames: number,
): T[] {
  const item = items.find((i) => i.id === id);
  if (!item) return items;
  // An item the sequence already ends inside keeps its end as the bound, so no move pulls it left.
  const high = Math.max(total, item.start + item.duration) - item.duration; // → latest start
  const next = Math.max(0, Math.min(high, Math.round(start))); // → frame
  return overwrite(items, { ...item, start: next }, () => true, minFrames);
}

/**
 * Move one edge of an item to a timeline frame, the other edge staying put, overwriting the items
 * the span then covers. The edge stops at frame 0, the sequence end and `minFrames` from the other
 * edge, so an item never inverts or vanishes. Every other field is kept.
 * @param frame where the dragged edge should sit
 * @param total the sequence length in frames
 */
export function resizeSpan<T extends Span>(
  items: T[],
  id: string,
  edge: 'left' | 'right',
  frame: number,
  total: number,
  minFrames: number,
): T[] {
  const item = items.find((i) => i.id === id);
  if (!item) return items;
  const end = item.start + item.duration;
  const at = Math.round(frame);
  // An item the sequence already ends inside keeps its end as the bound, so no edit pulls it left.
  const stop =
    edge === 'right' ? Math.max(item.start + minFrames, Math.min(Math.max(total, end), at)) : end;
  const start = edge === 'left' ? Math.max(0, Math.min(end - minFrames, at)) : item.start; // → frame
  return overwrite(items, { ...item, start, duration: stop - start }, () => true, minFrames);
}
