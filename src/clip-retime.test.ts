import { describe, expect, it } from 'vitest';
import { sourceSpan } from './retime';
import {
  DEFAULT_TRACKS,
  MAX_FRAMES,
  clipPiece,
  linkDrifts,
  overwrite,
  retimeClips,
  sourceFrame,
  splitClip,
  trimBounds,
  trimClip,
  type Clip,
} from './timeline-model';

const clip = (over: Partial<Clip> = {}): Clip => ({
  id: 'c',
  assetId: 'a',
  track: 'screen',
  start: 30,
  duration: 90,
  offset: 60,
  ...over,
});
const open = { start: 0, end: MAX_FRAMES };

describe('sourceFrame at a speed', () => {
  it("is today's map without a speed, and runs the source at twice the rate at 2x", () => {
    expect(sourceFrame(clip(), 40)).toBe(70);
    expect(sourceFrame(clip({ speed: 2 }), 30)).toBe(60);
    expect(sourceFrame(clip({ speed: 2 }), 40)).toBe(80);
    expect(sourceFrame(clip({ speed: 0.5 }), 40)).toBe(65);
  });

  it('never passes the out point of a clip that was cut back', () => {
    const cut = clip({ duration: 4, offset: 0, start: 0, speed: 1.5, sourceEnd: 5.25 });
    expect(sourceFrame(cut, 3)).toBe(4.5);
    expect(sourceFrame(cut, 4)).toBe(5.25); // → 6 would be past the cut
  });
});

describe('splitClip at a speed', () => {
  it('starts the right half where the left stops: 2x, 40 frames in, 80 source frames on', () => {
    const [left, right] = splitClip([clip({ speed: 2 })], 'c', 70);
    expect([left.duration, left.offset, left.speed]).toEqual([40, 60, 2]);
    expect([right.start, right.duration, right.offset, right.speed]).toEqual([70, 50, 140, 2]);
    expect(sourceSpan(left)).toBe(80);
    expect(sourceSpan(right)).toBe(100);
    expect(sourceFrame(right, 70)).toBe(sourceFrame(left, 69) + 2);
    expect(left).not.toHaveProperty('sourceEnd');
    expect(right).not.toHaveProperty('sourceEnd');
  });

  it('keeps the whole clip out point on the right half only, fractional offsets included', () => {
    const cut = clip({ start: 0, duration: 4, offset: 0, speed: 1.5, sourceEnd: 5.25 });
    const [left, right] = splitClip([cut], 'c', 2);
    expect(left).not.toHaveProperty('sourceEnd');
    expect(sourceSpan(left)).toBe(3);
    expect([right.offset, right.duration, right.sourceEnd]).toEqual([3, 2, 5.25]);
    expect(sourceSpan(right)).toBe(2.25);
  });

  it('is the old split at speed 1', () => {
    const [left, right] = splitClip([clip()], 'c', 90);
    expect([left.offset, right.offset]).toEqual([60, 120]);
    expect(left).not.toHaveProperty('speed');
    expect(right).not.toHaveProperty('sourceEnd');
  });
});

describe('trimClip and trimBounds at a speed', () => {
  it('moves the in point by speed times the trim and leaves the out point alone', () => {
    const fast = clip({ speed: 2 });
    const trimmed = trimClip(fast, 'left', 10, open);
    expect([trimmed.start, trimmed.offset, trimmed.duration]).toEqual([40, 80, 80]);
    expect(sourceFrame(trimmed, 50)).toBe(sourceFrame(fast, 50));
    expect(sourceSpan(trimmed)).toBe(sourceSpan(fast) - 20);
  });

  it('keeps an explicit out point through a left trim', () => {
    const cut = clip({ start: 0, duration: 4, offset: 0, speed: 1.5, sourceEnd: 5.25 });
    expect(trimClip(cut, 'left', 1, open).sourceEnd).toBe(5.25);
  });

  it('makes a right trim the new out point, dropping a cut-back one', () => {
    const cut = clip({ start: 0, duration: 4, offset: 0, speed: 1.5, sourceEnd: 5.25 });
    const trimmed = trimClip(cut, 'right', -1, open);
    expect(trimmed.duration).toBe(3);
    expect(trimmed).not.toHaveProperty('sourceEnd');
    expect(sourceSpan(trimmed)).toBe(4.5);
  });

  it('puts the source head and tail where the speed puts them on the timeline', () => {
    // 600 source frames from frame 20, shown from frame 50 at 2x: the source begins at 50 - 10.
    expect(trimBounds(clip({ start: 50, offset: 20, speed: 2 }), 600)).toEqual({
      start: 40,
      end: 340,
    });
    expect(trimBounds(clip({ start: 50, offset: 20 }), 600)).toEqual({ start: 30, end: 630 });
  });
});

describe('overwrite pieces at a speed', () => {
  const whole = clip({ id: 'a', start: 0, duration: 100, offset: 0, speed: 2 });
  const placed = clip({ id: 'p', track: 'screen', start: 40, duration: 20, offset: 0 });
  const cut = (from: Clip) =>
    overwrite([from], placed, (o) => o.track === 'screen', 1, clipPiece).filter(
      (c) => c.id !== 'p',
    );

  it('keeps the frames each remnant showed: the right piece starts 120 source frames in', () => {
    const [left, right] = cut(whole);
    expect([left.start, left.duration, left.offset, left.speed]).toEqual([0, 40, 0, 2]);
    expect([right.start, right.duration, right.offset, right.speed]).toEqual([60, 40, 120, 2]);
    expect(right.originId).toBe('a');
  });

  it('gives the left remnant its own end and the right one the whole clip out point', () => {
    const [left, right] = cut({ ...whole, sourceEnd: 199.5 });
    expect(left).not.toHaveProperty('sourceEnd');
    expect(right.sourceEnd).toBe(199.5);
  });
});

describe('linkDrifts at a speed', () => {
  it('reads drift in timeline frames against the video, so equal source offsets are none', () => {
    const video = clip({ id: 'v', linkId: 'L', speed: 2 });
    const same = clip({ id: 'a', track: 'voice', linkId: 'L', speed: 2 });
    expect(linkDrifts([video, same], DEFAULT_TRACKS).size).toBe(0);
    // Two source frames later at 2x is one timeline frame behind.
    const late = { ...same, offset: same.offset + 2 };
    expect(linkDrifts([video, late], DEFAULT_TRACKS).get('a')).toEqual([-1]);
  });
});

describe('retimeClips', () => {
  const screen = clip({ id: 'v', linkId: 'L', start: 0, duration: 100, offset: 0 });
  const voice = clip({ id: 'a', track: 'voice', linkId: 'L', start: 0, duration: 100, offset: 0 });
  const next = clip({ id: 'n1', start: 120, duration: 30, offset: 0 });
  const later = clip({ id: 'n2', track: 'voice', start: 150, duration: 30, offset: 0 });
  const timeline = [screen, voice, next, later];
  const at = (clips: Clip[], id: string) => clips.find((c) => c.id === id)!;

  it('halves both members of a link at 2x and moves nothing else', () => {
    const fast = retimeClips(timeline, 'v', 2);
    expect([at(fast, 'v').duration, at(fast, 'a').duration]).toEqual([50, 50]);
    expect([at(fast, 'v').speed, at(fast, 'a').speed]).toEqual([2, 2]);
    expect(at(fast, 'n1')).toBe(next);
    expect(at(fast, 'n2')).toBe(later);
  });

  it('grows a slowdown only up to the nearest next clip across the pair, keeping the speed', () => {
    const slow = retimeClips(timeline, 'a', 0.5);
    // Wanted 200 frames; the screen lane has room for 120, the voice lane for 150: both take 120.
    expect([at(slow, 'v').duration, at(slow, 'a').duration]).toEqual([120, 120]);
    expect(at(slow, 'v').speed).toBe(0.5);
    expect(sourceSpan(at(slow, 'v'))).toBe(60); // → the out point was cut back, not stretched
  });

  it('lets a lone clip, or a link with linking off, change alone', () => {
    expect(at(retimeClips(timeline, 'n1', 2), 'n1').duration).toBe(15);
    const alone = retimeClips(timeline, 'v', 2, false);
    expect([at(alone, 'v').duration, at(alone, 'a').duration]).toEqual([50, 100]);
    expect(at(alone, 'a')).toBe(voice);
  });

  it('is no edit, the same list, at the speed the clip has or for no such clip', () => {
    expect(retimeClips(timeline, 'v', 1)).toBe(timeline);
    expect(retimeClips(timeline, 'nobody', 2)).toBe(timeline);
    const fast = retimeClips(timeline, 'v', 2);
    expect(retimeClips(fast, 'v', 2)).toBe(fast);
  });

  it('returns to the original clips through 1x when no slowdown was cut back by a neighbour', () => {
    const there = retimeClips(retimeClips(timeline, 'v', 0.9), 'v', 2); // → 111 frames, room 120
    expect(retimeClips(there, 'v', 1)).toEqual(timeline);
  });

  it('stops a slowdown at the 24 hour cap', () => {
    const edge = clip({ start: MAX_FRAMES - 50, duration: 40, offset: 0 });
    expect(retimeClips([edge], 'c', 0.5)[0].duration).toBe(50);
  });

  it('refuses a speed it cannot play, and changes nothing', () => {
    expect(() => retimeClips(timeline, 'v', 5)).toThrow(RangeError);
    expect(timeline[0]).toBe(screen);
  });
});
