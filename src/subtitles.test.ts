import { describe, expect, it } from 'vitest';
import {
  cuesForUse,
  nudgeShift,
  retainedRange,
  srtTime,
  toSrt,
  toVtt,
  vttTime,
  type Cue,
} from './subtitles';
import { splitClip, type Clip } from './timeline-model';

// A clip at timeline frame 100 showing source frames 30 to 120 (1 s to 4 s at 30 fps).
const clip = (over: Partial<Clip> = {}): Clip => ({
  id: 'c',
  assetId: 'a',
  track: 'screen',
  start: 100,
  duration: 90,
  offset: 30,
  ...over,
});
const seg = (start: number, end: number, text = 'hi') => ({ start, end, text });
const frames = (cues: Cue[]) => cues.map((cue) => [cue.start, cue.end]);
// Every timeline frame some cue is on, as a sorted list.
const covered = (cues: Cue[]) =>
  [
    ...new Set(
      cues.flatMap((cue) => Array.from({ length: cue.end - cue.start }, (_, i) => cue.start + i)),
    ),
  ].sort((a, b) => a - b);

describe('cuesForUse', () => {
  it('puts a cue at the clip start plus its distance from the clip in point', () => {
    // 1.5 s to 2.5 s is source frames 45 to 75, 15 frames after the in point at 30.
    expect(cuesForUse(clip(), [seg(1.5, 2.5, 'hello')])).toEqual([
      { start: 115, end: 145, text: 'hello' },
    ]);
  });

  it('drops a cue wholly before the in point or at and after the out point', () => {
    const cues = cuesForUse(clip(), [seg(0, 1), seg(0.2, 0.9), seg(4, 5), seg(4.5, 6)]);
    expect(cues).toEqual([]); // → 1 s is the in point, 4 s the exclusive out point
  });

  it('cuts a cue that straddles an edge to the clip, so it starts or ends at the edge', () => {
    expect(frames(cuesForUse(clip(), [seg(0.5, 2)]))).toEqual([[100, 130]]); // → starts before
    expect(frames(cuesForUse(clip(), [seg(3, 5)]))).toEqual([[160, 190]]); // → ends after
    expect(frames(cuesForUse(clip(), [seg(0, 9)]))).toEqual([[100, 190]]);
  });

  it('keeps a cue that exactly fills the clip, and one a frame inside each edge', () => {
    expect(frames(cuesForUse(clip(), [seg(1, 4)]))).toEqual([[100, 190]]);
    expect(frames(cuesForUse(clip(), [seg(31 / 30, 119 / 30)]))).toEqual([[101, 189]]);
  });

  it('rounds to the nearest frame and drops a cue shorter than half a frame', () => {
    // 12.3 frames rounds to 12, 12.6 to 13; both are inside the clip at +100 - 30.
    expect(frames(cuesForUse(clip({ offset: 0 }), [seg(0.41, 0.8)]))).toEqual([[112, 124]]);
    expect(frames(cuesForUse(clip({ offset: 0 }), [seg(0.42, 0.8)]))).toEqual([[113, 124]]);
    expect(cuesForUse(clip({ offset: 0 }), [seg(1, 1 + 0.4 / 30)])).toEqual([]);
  });

  it('drops a cue under half a frame even when its ends round to different frames', () => {
    const at = (from: number, to: number) => [seg(from / 30, to / 30)];
    // 0.2 frames across the 10.5 midpoint would round to [10, 11), one whole frame.
    expect(cuesForUse(clip({ offset: 0 }), at(10.4, 10.6))).toEqual([]);
    expect(cuesForUse(clip({ offset: 0 }), at(10.3, 10.79))).toEqual([]); // → 0.49 frames
    // Exactly half a frame stays, and takes one whole frame.
    expect(frames(cuesForUse(clip({ offset: 0 }), at(10.25, 10.75)))).toEqual([[110, 111]]);
    // Half a frame whose ends round to one frame is empty on display, so it drops, not a 0-length cue.
    expect(cuesForUse(clip({ offset: 0 }), at(0.75, 1.25))).toEqual([]);
  });

  it('gives each half of a split the same timing as the whole, a straddling cue in both', () => {
    const whole = clip({ start: 100, duration: 90, offset: 30 });
    const [left, right] = splitClip([whole], 'c', 140);
    const segments = [seg(1.2, 1.8, 'a'), seg(2.2, 3.4, 'b'), seg(3.5, 3.9, 'c')]; // b crosses 140
    const kept = retainedRange(whole);
    const all = cuesForUse(whole, segments);
    const halves = [
      ...cuesForUse(left, segments, 0, kept),
      ...cuesForUse(right, segments, 0, kept),
    ];
    expect(covered(halves)).toEqual(covered(all));
    expect(cuesForUse(left, segments, 0, kept).map((cue) => cue.text)).toEqual(['a', 'b']);
    expect(cuesForUse(right, segments, 0, kept).map((cue) => cue.text)).toEqual(['b', 'c']);
    expect(frames(cuesForUse(left, segments, 0, kept))[1]).toEqual([136, 140]); // → cut at split
    expect(frames(cuesForUse(right, segments, 0, kept))[0]).toEqual([140, 172]);
  });

  describe('with a shift', () => {
    const base = [seg(2, 3, 'mid')]; // → frames 130 to 160 unshifted

    it('moves every cue earlier for a positive shift and later for a negative one', () => {
      expect(frames(cuesForUse(clip(), base, 10))).toEqual([[120, 150]]);
      expect(frames(cuesForUse(clip(), base, -10))).toEqual([[140, 170]]);
      expect(frames(cuesForUse(clip(), base, 0))).toEqual([[130, 160]]);
    });

    it('clamps to the clip: a cue pushed past an edge is cut, one pushed out is dropped', () => {
      expect(frames(cuesForUse(clip(), base, 40))).toEqual([[100, 120]]); // → 90 to 120
      expect(frames(cuesForUse(clip(), base, -40))).toEqual([[170, 190]]); // → 170 to 200
      expect(cuesForUse(clip(), base, 60)).toEqual([]); // → 70 to 100
      expect(cuesForUse(clip(), base, -60)).toEqual([]); // → 190 to 220
    });

    it('never reveals a cue that sits wholly in discarded footage, shifted or not', () => {
      const inPoint = clip({ start: 0, offset: 0 }); // → source frames 0 to 90
      const frames90 = (from: number, to: number) => [seg(from / 30, to / 30)];
      // Frames 90 to 100 are past the out point; +10 would show them at [80, 90).
      expect(cuesForUse(inPoint, frames90(90, 100), 10)).toEqual([]);
      expect(cuesForUse(clip(), [seg(4, 4.5)], 20)).toEqual([]); // → past the out point 4 s
      // And before the in point: -10 would push [15, 30) to [25, 40), over the clip start.
      expect(cuesForUse(clip(), [seg(0.5, 1)], -10)).toEqual([]);
    });

    it('still shows a cue that overlaps the retained range, shifted and cut to the clip', () => {
      const inPoint = clip({ start: 0, offset: 0 });
      expect(frames(cuesForUse(inPoint, [seg(2.5, 3.5)], 10))).toEqual([[65, 90]]); // → 65 to 95
      expect(frames(cuesForUse(clip(), [seg(0.5, 1.5)], -10))).toEqual([[100, 125]]);
    });

    it('takes eligibility from the retained range and the display from each split half', () => {
      // A 90-frame use at 0 with source frames 0 to 90; the cue is frames 60 to 90, shifted 15.
      const whole = clip({ start: 0, offset: 0 });
      const [left, right] = splitClip([whole], 'c', 60);
      const cue = [seg(2, 3, 'x')];
      const kept = retainedRange(whole);
      expect(frames(cuesForUse(whole, cue, 15))).toEqual([[45, 75]]);
      expect(frames(cuesForUse(left, cue, 15, kept))).toEqual([[45, 60]]);
      expect(frames(cuesForUse(right, cue, 15, kept))).toEqual([[60, 75]]);
      // A half's own range would prefilter the cue away: the parent's range is the contract.
      expect(cuesForUse(left, cue, 15)).toEqual([]);
    });

    it('keeps every cue through repeated splits when each half carries the original range', () => {
      // The same cue, frames 60 to 90 shifted 15, split at 60 and then the left half at 50.
      const whole = clip({ start: 0, offset: 0 });
      const [left, right] = splitClip([whole], 'c', 60);
      const [near, mid] = splitClip([left], 'c', 50);
      const cue = [seg(2, 3, 'x')];
      const kept = retainedRange(whole); // → copied to every half on every split
      const shown = [near, mid, right].map((half) => frames(cuesForUse(half, cue, 15, kept)));
      expect(shown).toEqual([[[45, 50]], [[50, 60]], [[60, 75]]]);
      // Recomputing from a half loses its cue: the range is kept, not derived again.
      expect(cuesForUse(mid, cue, 15, retainedRange(mid))).toEqual([]);
    });

    it('shifts by whole frames only', () => {
      for (const bad of [0.5, Number.NaN, Infinity])
        expect(() => cuesForUse(clip(), base, bad)).toThrow(/shift/);
    });
  });

  it('reads the retained source range of a use, in seconds, from its offset and duration', () => {
    expect(retainedRange(clip())).toEqual({ start: 1, end: 4 }); // → source frames 30 to 120
    expect(retainedRange(clip({ offset: 0, duration: 15 }))).toEqual({ start: 0, end: 0.5 });
  });

  it('keeps cue order and text, and leaves its inputs alone', () => {
    const segments = [seg(1.2, 1.9, 'one'), seg(2, 2.5, 'two')];
    const snapshot = structuredClone(segments);
    expect(cuesForUse(clip(), segments).map((cue) => cue.text)).toEqual(['one', 'two']);
    expect(segments).toEqual(snapshot);
  });

  it('never returns a negative zero start', () => {
    const [cue] = cuesForUse(clip({ start: 0, offset: 0 }), [seg(0, 1)]);
    expect(Object.is(cue.start, 0)).toBe(true);
  });
});

describe('nudgeShift', () => {
  it('moves the shift one frame, or ten, earlier (positive) or later (negative)', () => {
    expect(nudgeShift(0, 'earlier', 1)).toBe(1);
    expect(nudgeShift(0, 'later', 1)).toBe(-1);
    expect(nudgeShift(5, 'earlier', 10)).toBe(15);
    expect(nudgeShift(5, 'later', 10)).toBe(-5);
    expect(Object.is(nudgeShift(1, 'later', 1), 0)).toBe(true);
  });
});

describe('time formats', () => {
  it('writes SRT with a comma and VTT with a dot, to the nearest millisecond of the frame', () => {
    // 30 fps frames are 33.33 ms apart: 1 is 33 ms, 2 is 67 ms, 29 is 967 ms, 30 is a second.
    const expected = [
      [0, '00:00:00', '000'],
      [1, '00:00:00', '033'],
      [2, '00:00:00', '067'],
      [29, '00:00:00', '967'],
      [30, '00:00:01', '000'],
      [1800 + 15, '00:01:00', '500'],
    ] as const;
    for (const [frame, clock, ms] of expected) {
      expect(srtTime(frame)).toBe(`${clock},${ms}`);
      expect(vttTime(frame)).toBe(`${clock}.${ms}`);
    }
  });

  it('carries into minutes and hours, and passes 99 hours without cutting digits', () => {
    expect(srtTime(30 * 3600)).toBe('01:00:00,000');
    expect(srtTime(30 * 3600 + 1)).toBe('01:00:00,033');
    expect(srtTime(30 * 60 * 59 + 30 * 59)).toBe('00:59:59,000');
    expect(srtTime(30 * 3600 * 100)).toBe('100:00:00,000');
  });

  it('refuses a frame that is not a whole number from 0', () => {
    for (const bad of [-1, 1.5, Number.NaN]) expect(() => srtTime(bad)).toThrow(/frame/);
  });
});

describe('toSrt and toVtt', () => {
  const cues: Cue[] = [
    { start: 30, end: 60, text: 'second' },
    { start: 0, end: 29, text: 'first' },
  ];

  it('numbers cues in time order and ends each block with a blank line', () => {
    expect(toSrt(cues)).toBe(
      '1\n00:00:00,000 --> 00:00:00,967\nfirst\n\n2\n00:00:01,000 --> 00:00:02,000\nsecond\n\n',
    );
  });

  it('starts VTT with its header and omits the numbers', () => {
    expect(toVtt(cues)).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:00.967\nfirst\n\n00:00:01.000 --> 00:00:02.000\nsecond\n\n',
    );
  });

  it('is just the header, or nothing, for no cues', () => {
    expect(toVtt([])).toBe('WEBVTT\n\n');
    expect(toSrt([])).toBe('');
  });

  it('keeps a blank line out of a cue, which would end it early', () => {
    const odd = [{ start: 0, end: 30, text: 'one\n\n  two\r\nthree' }];
    expect(toSrt(odd)).toBe('1\n00:00:00,000 --> 00:00:01,000\none two three\n\n');
    expect(toVtt(odd)).toContain('\none two three\n');
  });

  it('escapes what VTT reads as markup or a timing arrow, and leaves SRT text as it is', () => {
    const risky = [{ start: 0, end: 30, text: 'a --> b & <i>c</i>' }];
    expect(toVtt(risky)).toContain('a --&gt; b &amp; &lt;i&gt;c&lt;/i&gt;');
    expect(toSrt(risky)).toContain('a --> b & <i>c</i>');
  });

  it('does not reorder or change the cues it is given', () => {
    const snapshot = structuredClone(cues);
    toSrt(cues);
    toVtt(cues);
    expect(cues).toEqual(snapshot);
  });

  it('refuses a cue that ends at or before its start', () => {
    for (const bad of [
      { start: 5, end: 5, text: 'x' },
      { start: 6, end: 5, text: 'x' },
    ])
      expect(() => toSrt([bad])).toThrow(/cue/);
  });
});
