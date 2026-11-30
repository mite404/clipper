import { expect, it } from 'vitest';
import { checkCursorLength, CURSOR_LENGTH_TOLERANCE_PERCENT, showingClip } from './CursorControls';
import type { Clip } from './timeline-model';

// A recording 600 s long (10:00 at 30 fps), and cursor data ending at `ms`.
const TEN_MINUTES = 600 * 30;
const ending = (ms: number) => [{ timeMs: 0 }, { timeMs: ms }];

it('accepts cursor data up to exactly 10% off the recording length, either way', () => {
  expect(CURSOR_LENGTH_TOLERANCE_PERCENT).toBe(10);
  for (const ms of [600_000, 540_000, 660_000])
    expect(() => checkCursorLength(ending(ms), TEN_MINUTES)).not.toThrow();
  // The 14 s demo: 12.6 s and 15.4 s are exactly 10% off, which float seconds used to refuse.
  for (const ms of [12_600, 15_400]) expect(() => checkCursorLength(ending(ms), 420)).not.toThrow();
});

it('refuses cursor data past 10% off, either way, naming both lengths', () => {
  expect(() => checkCursorLength(ending(192_000), TEN_MINUTES)).toThrow(
    "This cursor file is 3:12 long but the recording is 10:00. It's probably from a different recording.",
  );
  expect(() => checkCursorLength(ending(539_999), TEN_MINUTES)).toThrow('8:59 long');
  expect(() => checkCursorLength(ending(660_001), TEN_MINUTES)).toThrow('11:00 long');
  for (const ms of [12_599, 15_401])
    expect(() => checkCursorLength(ending(ms), 420)).toThrow('different recording');
  // No samples is no length at all.
  expect(() => checkCursorLength([], TEN_MINUTES)).toThrow('0:00 long');
});

it('resolves a composition drop to the one screen clip showing at the drop frame', () => {
  const clip = (id: string, track: string, start: number): Clip => ({
    id,
    assetId: id,
    track,
    start,
    duration: 180,
    offset: 0,
  });
  const clips = [clip('s1', 'screen', 0), clip('s2', 'screen', 180), clip('o1', 'screen-2', 0)];
  // At a cut the frame picks the side; clips on tracks not under the pointer never count.
  expect(showingClip(clips, ['screen'], 179)?.id).toBe('s1');
  expect(showingClip(clips, ['screen'], 180)?.id).toBe('s2');
  // Two screen recordings under the pointer at once are ambiguous; nothing showing is refused too.
  expect(showingClip(clips, ['screen-2', 'screen'], 60)).toBeUndefined();
  expect(showingClip(clips, ['screen-2', 'screen'], 200)?.id).toBe('s2');
  expect(showingClip(clips, [undefined, 'camera'], 60)).toBeUndefined();
});
