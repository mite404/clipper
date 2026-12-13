// Half-open grapheme offsets. Range zero keeps the original whole-text track's name.
export type TypingRange = { id: number; from: number; to: number };
export type TypingLane = 'type' | `type-${number}`;

/** The permanent key of a range, independent of its character bounds. */
export const typingLane = (id: number): TypingLane => (id === 0 ? 'type' : `type-${id}`);

/** Read disjoint ranges in character order. A shortened layer retains empty ranges and their keys. */
export function typingRanges(wrapper: Element | null, count: number): TypingRange[] {
  const ranges: TypingRange[] = [];
  const rows = wrapper?.getAttribute('data-typing-ranges')?.split(';') ?? [];
  for (const row of rows) {
    const [id, from, to] = row.split(',').map(Number);
    if (
      id === undefined ||
      from === undefined ||
      to === undefined ||
      ![id, from, to].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      continue;
    if (ranges.some((r) => r.id === id) || from < (ranges.at(-1)?.to ?? 0) || to < from) continue;
    ranges.push({ id, from: Math.min(count, from), to: Math.min(count, to) });
  }
  return ranges.length ? ranges : [{ id: 0, from: 0, to: count }];
}

/** Use an uncovered stretch first; otherwise split the longest stretch into two equal-ish halves. */
export function addTypingRange(ranges: TypingRange[], count: number) {
  const id = Math.max(...ranges.map((r) => r.id)) + 1;
  let start = 0;
  for (const [i, r] of ranges.entries()) {
    if (r.from > start)
      return [...ranges.slice(0, i), { id, from: start, to: r.from }, ...ranges.slice(i)];
    start = r.to;
  }
  if (start < count) return [...ranges, { id, from: start, to: count }];
  const widest = ranges.reduce((a, b) => (a.to - a.from >= b.to - b.from ? a : b));
  if (widest.to - widest.from < 2) return ranges;
  const mid = Math.ceil((widest.from + widest.to) / 2);
  return ranges.flatMap((r) =>
    r === widest
      ? [
          { ...widest, to: mid },
          { id, from: mid, to: widest.to },
        ]
      : [r],
  );
}
