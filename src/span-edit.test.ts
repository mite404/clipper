import { describe, expect, it } from 'vitest';
import { moveSpan, resizeSpan } from './span-edit';

// Any lane item will do, and a minimum of 10 frames is not the zoom lane's, so the argument counts.
type Item = { id: string; start: number; duration: number; label: string };
const MIN = 10;
const item = (id: string, start: number): Item => ({ id, start, duration: 30, label: id });
const [a, b, c] = [item('a', 0), item('b', 100), item('c', 200)];
const items = [a, b, c];

describe('moveSpan', () => {
  const move = (id: string, start: number) => moveSpan(items, id, start, 300, MIN);

  it('keeps the duration and every other field, and rounds to a frame', () => {
    expect(move('b', 150)).toEqual([a, { ...b, start: 150 }, c]);
    expect(move('b', 150.6)[1].start).toBe(151);
  });

  it('trims a neighbour it lands on, and drops a remnant under the minimum, not at it', () => {
    expect(move('b', 190)).toEqual([a, { ...b, start: 190 }, { ...c, start: 220, duration: 10 }]); // → 10 stays
    expect(move('b', 192)).toEqual([a, { ...b, start: 192 }]); // → a remnant of 8 goes
    expect(move('b', 15)).toEqual([{ ...a, duration: 15 }, { ...b, start: 15 }, c]); // → the tail side
    expect(move('b', 5)).toEqual([{ ...b, start: 5 }, c]); // → a remnant of 5 goes
  });

  it('removes a neighbour it covers, and holds at frame 0 and the sequence end', () => {
    expect(move('b', -50)).toEqual([{ ...b, start: 0 }, c]);
    expect(move('b', 999)).toEqual([a, { ...b, start: 270 }, c]);
  });

  it('is no change, the same list, for an item that is not there', () => {
    expect(move('missing', 10)).toBe(items);
  });

  it('does not pull an item left that the sequence already ends inside', () => {
    const late = [{ ...a, id: 'late', start: 300, duration: 120 }];
    const nudge = (start: number) => moveSpan(late, 'late', start, 360, MIN)[0].start;
    expect(nudge(301)).toBe(300);
    expect(nudge(290)).toBe(290);
  });

  it('does not change its input', () => {
    const snapshot = structuredClone(items);
    move('b', 190);
    expect(items).toEqual(snapshot);
  });
});

describe('resizeSpan', () => {
  const resize = (id: string, edge: 'left' | 'right', frame: number) =>
    resizeSpan(items, id, edge, frame, 300, MIN);

  it('moves the dragged edge, keeps the other and every other field, and rounds to a frame', () => {
    expect(resize('b', 'right', 160)).toEqual([a, { ...b, duration: 60 }, c]);
    expect(resize('b', 'left', 70)).toEqual([a, { ...b, start: 70, duration: 60 }, c]);
    expect(resize('b', 'right', 160.6)[1].duration).toBe(61);
  });

  it('trims a neighbour the span reaches, and drops a remnant under the minimum, not at it', () => {
    expect(resize('b', 'right', 215)).toEqual([
      a,
      { ...b, duration: 115 },
      { ...c, start: 215, duration: 15 },
    ]);
    expect(resize('b', 'right', 220)[2]).toEqual({ ...c, start: 220, duration: 10 }); // → 10 stays
    expect(resize('b', 'right', 222)).toEqual([a, { ...b, duration: 122 }]); // → a remnant of 8 goes
    expect(resize('b', 'left', 20)).toEqual([
      { ...a, duration: 20 },
      { ...b, start: 20, duration: 110 },
      c,
    ]);
    expect(resize('b', 'left', 5)).toEqual([{ ...b, start: 5, duration: 125 }, c]);
  });

  it('removes a neighbour it covers, and holds at frame 0 and the sequence end', () => {
    expect(resize('b', 'right', 999)).toEqual([a, { ...b, duration: 200 }]);
    expect(resize('b', 'left', -50)).toEqual([{ ...b, start: 0, duration: 130 }, c]);
  });

  it('stops at the minimum length when dragged across the other edge, never inverted or empty', () => {
    expect(resize('b', 'right', 0)[1]).toEqual({ ...b, duration: MIN });
    expect(resize('b', 'right', 110)[1]).toEqual({ ...b, duration: MIN });
    expect(resize('b', 'left', 999)[1]).toEqual({ ...b, start: 130 - MIN, duration: MIN });
  });

  it('is no change, the same list, for an item that is not there', () => {
    expect(resize('missing', 'left', 10)).toBe(items);
  });

  it('can shorten but not pull left an item that the sequence already ends inside', () => {
    const late = [{ ...a, id: 'late', start: 300, duration: 120 }];
    const sized = (edge: 'left' | 'right', frame: number) =>
      resizeSpan(late, 'late', edge, frame, 360, MIN)[0];
    expect(sized('right', 999).duration).toBe(120);
    expect(sized('right', 350).duration).toBe(50);
    expect(sized('left', 250)).toMatchObject({ start: 250, duration: 170 });
  });
});
