import { describe, expect, it } from 'vitest';
import { sourceAt, sourceSpan, validateSpeed } from './retime';
import {
  DEFAULT_TRACKS,
  MAX_FRAMES,
  clipPiece,
  linkDrifts,
  linkRateMismatches,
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

describe('review fixes', () => {
  const at = (clips: Clip[], id: string) => clips.find((c) => c.id === id)!;
  const integral = (c: Clip) => Number.isInteger(c.start) && Number.isInteger(c.duration);

  it('counts a following sibling of the same link on the same track as a blocker', () => {
    const video = clip({ id: 'v', linkId: 'L', start: 10, duration: 14, offset: 0 });
    const voice = clip({
      id: 'a',
      track: 'voice',
      linkId: 'L',
      start: 10,
      duration: 14,
      offset: 0,
    });
    // Only the video is split, so the link holds two video clips side by side.
    const split = [...splitClip([video], 'v', 14), voice];
    const slow = retimeClips(split, 'v', 0.5);
    const [first, second] = [at(slow, 'v'), at(slow, 'v-14')];
    expect(first.start + first.duration).toBeLessThanOrEqual(second.start);
    // Members that ended together still do: the voice ends where the second video piece does.
    expect([first.duration, second.duration, at(slow, 'a').duration]).toEqual([4, 20, 24]);
    expect(at(slow, 'a').start + at(slow, 'a').duration).toBe(second.start + second.duration);
  });

  it('keeps timeline edges whole when the source head or tail sits between frames', () => {
    // Source frame 0 would play at 9.5 and the 10 source frames end at 14.5.
    const fast = clip({ start: 10, offset: 1, duration: 5, speed: 2 });
    const bounds = trimBounds(fast, 10);
    expect(bounds).toEqual({ start: 10, end: 14 });
    const left = trimClip(fast, 'left', -5, bounds);
    expect([left.start, left.duration, left.offset]).toEqual([10, 5, 1]);
    // Its length rounded up past the bound, and an outward trim never pulls it back.
    const right = trimClip(fast, 'right', 50, bounds);
    expect([right.start, right.duration]).toEqual([10, 5]);
    const inward = trimClip(fast, 'right', -3, bounds);
    expect([inward.start, inward.duration]).toEqual([10, 2]);
    expect(integral(left) && integral(right) && integral(inward)).toBe(true);
  });

  it('splits one frame at a time to the same piece as one direct split', () => {
    const whole = retimeClips([clip({ id: 'w', start: 0, duration: 90, offset: 0 })], 'w', 0.7);
    expect(whole[0].duration).toBe(129);
    const direct = at(splitClip(whole, 'w', 55), 'w-55');
    let chain = whole;
    let id = 'w';
    for (let frame = 1; frame <= 55; frame++) {
      chain = splitClip(chain, id, frame);
      id = `${id}-${frame}`;
    }
    const last = at(chain, id);
    expect([last.offset, last.start, last.duration]).toEqual([direct.offset, 55, 74]);
    expect(direct.offset).toBe(38.5);
    // 51.5 source frames left: back at 1x the tie rounds up, 52, for both routes.
    expect(at(retimeClips(chain, id, 1), id).duration).toBe(52);
    expect(at(retimeClips(splitClip(whole, 'w', 55), 'w-55', 1), 'w-55').duration).toBe(52);
  });

  it('keeps the out point through a right trim that changes nothing', () => {
    const cut = clip({ start: 0, duration: 5, offset: 0, speed: 2, sourceEnd: 9 });
    expect(trimClip(cut, 'right', 0, open)).toEqual(cut);
    expect(trimClip(cut, 'right', 3, { start: 0, end: 5 })).toEqual(cut); // → held at its bound
    expect(sourceSpan(trimClip(cut, 'right', 0, open))).toBe(9);
  });

  it('retimes the members still at another speed when the target is already at the speed', () => {
    const video = clip({ id: 'v', linkId: 'L', start: 0, duration: 50, offset: 0, speed: 2 });
    const voice = clip({
      id: 'a',
      track: 'voice',
      linkId: 'L',
      start: 0,
      duration: 100,
      offset: 0,
    });
    const timeline = [video, voice];
    const next = retimeClips(timeline, 'v', 2);
    expect(at(next, 'v')).toBe(video);
    expect([at(next, 'a').speed, at(next, 'a').duration]).toEqual([2, 50]);
    expect(retimeClips(next, 'v', 2)).toBe(next); // → now every member is there
  });

  it('reports a rate mismatch apart from a constant displacement', () => {
    // Same source origin, 2x against 1x: source frames 10 and 5 at timeline frame 5.
    const video = clip({ id: 'v', linkId: 'L', start: 0, offset: 0, speed: 2 });
    const voice = clip({ id: 'a', track: 'voice', linkId: 'L', start: 0, offset: 0 });
    expect(sourceAt(video, 5)).toBe(10);
    expect(sourceAt(voice, 5)).toBe(5);
    expect(linkDrifts([video, voice], DEFAULT_TRACKS).size).toBe(0);
    expect(
      [...linkRateMismatches([video, voice], DEFAULT_TRACKS)].sort((x, y) => x.localeCompare(y)),
    ).toEqual(['a', 'v']);
    // Different origins as well: the gap grows every frame, so no constant drift is reported.
    const shifted = { ...voice, offset: 4 };
    expect(linkDrifts([video, shifted], DEFAULT_TRACKS).size).toBe(0);
    expect(linkRateMismatches([video, shifted], DEFAULT_TRACKS).size).toBe(2);
    // Equal speeds are a displacement, never a mismatch.
    const same = { ...voice, speed: 2, offset: 2 };
    expect(linkRateMismatches([video, same], DEFAULT_TRACKS).size).toBe(0);
    expect(linkDrifts([video, same], DEFAULT_TRACKS).get('a')).toEqual([-1]);
  });

  it('is numerically identical to the legacy map at 1x, for whole and fractional frames', () => {
    // A fractional offset is what a split at a speed leaves: 0.1 + 1.1 - 1 differs by an ulp from
    // 0.1 + (1.1 - 1), so only the legacy evaluation order is the same number.
    const odd = clip({ start: 1, offset: 0.1 });
    expect(sourceFrame(odd, 1.1)).toBe(0.1 + 1.1 - 1);
    expect(sourceFrame({ ...odd, speed: 1 }, 1.1)).toBe(0.1 + 1.1 - 1);
    const legacy = clip({ start: 3, offset: 1_000_000 });
    for (let k = 0; k < 200; k++) {
      const frame = 1_000_000 + k / 10;
      const expected = legacy.offset + frame - legacy.start;
      expect(sourceFrame(legacy, frame)).toBe(expected);
      expect(sourceFrame({ ...legacy, speed: 1 }, frame)).toBe(expected);
    }
  });

  it('still clamps at an out point a 1x piece needs', () => {
    const piece = clip({ start: 0, offset: 0, duration: 10, sourceEnd: 9.5 });
    expect(sourceFrame(piece, 9.9)).toBe(9.5);
    expect(sourceFrame(piece, 4)).toBe(4);
  });
});

describe('exact arithmetic', () => {
  const at = (clips: Clip[], id: string) => clips.find((c) => c.id === id)!;
  const strip = ({ id: _id, ...rest }: Clip) => rest;
  // A small deterministic generator, so a failing sequence can be replayed.
  const random = (seed: number) => () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const between = (next: () => number, low: number, high: number) =>
    low + Math.floor(next() * (high - low + 1));
  const speedOf = (next: () => number) => {
    const speed = between(next, 150, 2400) / 600; // → a multiple of 1/600 from 0.25 to 4
    return speed === 1 ? 1.5 : speed;
  };

  it('splits at 7/6 one frame at a time to the same offset as one direct split', () => {
    const whole = retimeClips([clip({ id: 'w', start: 0, duration: 90, offset: 0 })], 'w', 7 / 6);
    let chain = whole;
    let id = 'w';
    for (let frame = 1; frame <= 3; frame++) {
      chain = splitClip(chain, id, frame);
      id = `${id}-${frame}`;
    }
    const direct = at(splitClip(whole, 'w', 3), 'w-3');
    expect(at(chain, id).offset).toBe(direct.offset);
    expect(direct.offset).toBe(3.5);
    // 86.5 source frames left: the tie rounds up to 87 for both routes.
    expect(at(retimeClips(chain, id, 1), id).duration).toBe(87);
  });

  it('gives every member of a link the same end after a retime, split pieces included', () => {
    const video = clip({ id: 'v', linkId: 'L', start: 0, duration: 8, offset: 0 });
    const voice = clip({ id: 'a', track: 'voice', linkId: 'L', start: 0, duration: 8, offset: 0 });
    const split = [...splitClip([video], 'v', 2), voice];
    const slow = retimeClips(split, 'v', 0.7);
    const [one, two, sound] = [at(slow, 'v'), at(slow, 'v-2'), at(slow, 'a')];
    // The first piece cannot grow into the second, and the second and the voice end together.
    expect([one.start + one.duration, two.start + two.duration]).toEqual([2, 11]);
    expect(sound.start + sound.duration).toBe(two.start + two.duration);
    expect([one, two, sound].every((c) => Number.isInteger(c.duration))).toBe(true);
  });

  it('keeps a piece its own end when the shared end falls before the piece even starts', () => {
    const video = clip({ id: 'v', linkId: 'L', start: 0, duration: 40, offset: 0 });
    const voice = clip({ id: 'a', track: 'voice', linkId: 'L', start: 0, duration: 40, offset: 0 });
    const fast = retimeClips([...splitClip([video], 'v', 30), voice], 'v', 4);
    // The voice ends at 10, before the second piece starts at 30: the piece plays its 10 source
    // frames in 3 (2.5 rounded up) rather than collapsing to one.
    expect([at(fast, 'a').duration, at(fast, 'v-30').duration]).toEqual([10, 3]);
  });

  it('keeps a member already at the speed as a constraint on the shared end, without rewriting it', () => {
    const video = clip({ id: 'v', linkId: 'L', start: 0, duration: 10, offset: 0 });
    const voice = clip({ id: 'a', track: 'voice', linkId: 'L', start: 0, duration: 10, offset: 0 });
    const next = clip({ id: 'n', track: 'voice', start: 10, duration: 5, offset: 0 });
    const timeline = [video, voice, next];
    // Step one: the voice alone is held to 10 frames by the clip after it.
    const half = retimeClips(timeline, 'a', 0.5, false);
    expect([at(half, 'a').duration, at(half, 'a').speed]).toEqual([10, 0.5]);
    // Step two: the pair at 0.5x. The voice is already there, so it stays, and the video ends with it.
    const both = retimeClips(half, 'v', 0.5);
    expect(at(both, 'a')).toBe(at(half, 'a'));
    expect([at(both, 'v').duration, at(both, 'v').speed]).toEqual([10, 0.5]);
    // The same as slowing the linked pair in one step.
    const direct = retimeClips(timeline, 'v', 0.5);
    expect([at(direct, 'v').duration, at(direct, 'a').duration]).toEqual([10, 10]);
  });

  it('keeps a trim that moves nothing as it is, at the edge of a source that ends between frames', () => {
    // Source frames 1 to 10 at 2x: 5 frames, the out point cut back to 10, the source 10 long.
    const cut = clip({ start: 10, offset: 1, duration: 9 });
    const right = retimeClips([cut], 'c', 2)[0];
    expect([right.duration, right.sourceEnd]).toEqual([5, 10]);
    const bounds = trimBounds(right, 10);
    expect(trimClip(right, 'right', 0, bounds)).toBe(right);
    expect(trimClip(right, 'left', 0, bounds)).toBe(right);
    // An outward trim past a bound it is already beyond does not shrink it either.
    expect(trimClip(right, 'right', 3, bounds)).toBe(right);
  });

  it('ends a tail at the real source boundary, not near it', () => {
    // 10 source frames at 2x from offset 0 fill exactly 5 timeline frames.
    expect(trimBounds(clip({ start: 0, offset: 0, speed: 2 }), 10).end).toBe(5);
    // A speed that is not a multiple of 1/600 cannot be played, so no tolerance hides the miss.
    expect(() => validateSpeed(1.00000000005)).toThrow(RangeError);
    expect(() => validateSpeed(2 / 7)).toThrow(RangeError);
    expect(validateSpeed(7 / 6)).toBe(7 / 6);
    expect(validateSpeed(0.29)).toBe(0.29);
  });

  it('makes any chain of splits equal the direct split of the whole, for any speed', () => {
    const next = random(7);
    for (let run = 0; run < 150; run++) {
      const plain = clip({
        id: 'w',
        start: between(next, 0, 40),
        offset: between(next, 0, 500),
        duration: between(next, 30, 300),
      });
      const whole = retimeClips([plain], 'w', speedOf(next))[0];
      const end = whole.start + whole.duration;
      const cuts = [
        ...new Set(Array.from({ length: 5 }, () => between(next, whole.start + 1, end - 1))),
      ].sort((x, y) => x - y);
      let chain: Clip[] = [whole];
      let id = 'w';
      cuts.forEach((frame) => {
        chain = splitClip(chain, id, frame);
        id = `${id}-${frame}`;
      });
      cuts.forEach((frame, i) => {
        const direct = at(splitClip([whole], 'w', frame), `w-${frame}`);
        const piece = chain[i + 1];
        expect([piece.offset, piece.start]).toEqual([direct.offset, direct.start]);
      });
      const last = chain.at(-1)!;
      expect(last.sourceEnd).toBe(whole.sourceEnd);
      expect(chain.slice(0, -1).some((c) => c.sourceEnd !== undefined)).toBe(false);
      // The last piece's way back to 1x is the same however it was reached.
      const direct = at(splitClip([whole], 'w', cuts.at(-1)!), `w-${cuts.at(-1)}`);
      expect(strip(retimeClips([last], last.id, 1)[0])).toEqual(
        strip(retimeClips([direct], direct.id, 1)[0]),
      );
    }
  });

  it('makes any chain of trims equal the one trim, for any speed', () => {
    const next = random(11);
    for (let run = 0; run < 150; run++) {
      const plain = clip({
        start: between(next, 0, 40),
        offset: between(next, 100, 500),
        duration: 200,
      });
      const whole = retimeClips([plain], 'c', speedOf(next))[0];
      const steps = Array.from({ length: 4 }, () => between(next, 1, 20));
      const total = steps.reduce((a, b) => a + b, 0);
      const left = steps.reduce((c, delta) => trimClip(c, 'left', delta, open), whole);
      expect(left).toEqual(trimClip(whole, 'left', total, open));
      const right = steps.reduce((c, delta) => trimClip(c, 'right', -delta, open), whole);
      expect(right).toEqual(trimClip(whole, 'right', -total, open));
    }
  });

  it('keeps linked members on the same ends, and whole frames, through any retime', () => {
    const next = random(3);
    for (let run = 0; run < 150; run++) {
      const length = between(next, 8, 60);
      const video = clip({ id: 'v', linkId: 'L', start: 0, duration: length, offset: 0 });
      const voice = clip({
        id: 'a',
        track: 'voice',
        linkId: 'L',
        start: 0,
        duration: length,
        offset: 0,
      });
      const cut = between(next, 1, length - 1);
      const timeline = [...splitClip([video], 'v', cut), voice];
      const speed = speedOf(next);
      const retimed = retimeClips(timeline, 'a', speed);
      const endOf = (c: Clip) => c.start + c.duration;
      const clash = retimed.some((a, i) =>
        retimed.some(
          (b, j) => i < j && a.track === b.track && a.start < endOf(b) && b.start < endOf(a),
        ),
      );
      expect(clash).toBe(false);
      expect(retimed.every((c) => Number.isInteger(c.start) && Number.isInteger(c.duration))).toBe(
        true,
      );
      // The second video piece and the voice ended together before, so they end together after.
      // Slowing down, that is. A speed-up can end the voice before the second piece even starts.
      const together = endOf(at(retimed, 'a')) === endOf(at(retimed, `v-${cut}`));
      expect(speed < 1 ? together : true).toBe(true);
    }
  });

  it('keeps linked members on shared ends when they start at different speeds', () => {
    const next = random(5);
    for (let run = 0; run < 150; run++) {
      const length = between(next, 8, 60);
      const cut = between(next, 1, length - 1);
      const video = clip({ id: 'v', linkId: 'L', start: 0, duration: length, offset: 0 });
      const voice = clip({
        id: 'a',
        track: 'voice',
        linkId: 'L',
        start: 0,
        duration: length,
        offset: 0,
      });
      const after = clip({ id: 'n', track: 'voice', start: length, duration: 5, offset: 0 });
      const timeline = [...splitClip([video], 'v', cut), voice, after];
      // The voice alone slows first, held to its length by the clip after it; then the whole link.
      const slow = between(next, 150, 590) / 600;
      const first = retimeClips(timeline, 'a', slow, false);
      // Half the runs ask the link for the speed the voice already has.
      const last = retimeClips(first, 'v', next() < 0.5 ? slow : between(next, 150, 590) / 600);
      const endOf = (c: Clip) => c.start + c.duration;
      const voiceEnd = endOf(at(last, 'a'));
      const together = voiceEnd === endOf(at(last, `v-${cut}`));
      // They ended together, so they still do, unless the voice now ends before the piece starts.
      expect(voiceEnd > cut ? together : true).toBe(true);
      expect(endOf(at(last, 'v'))).toBeLessThanOrEqual(at(last, `v-${cut}`).start);
    }
  });
});
