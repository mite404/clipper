import { describe, expect, it } from 'vitest';
import {
  CAPTION_DEFAULTS,
  CAPTION_LIMITS,
  buildCaptions,
  cuesForUse,
  srtTime,
  toSrt,
  toVtt,
  voiceUses,
  vttTime,
  type Cue,
} from './subtitles';
import { DEFAULT_TRACKS, MAX_FRAMES, splitClip, type Clip } from './timeline-model';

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

  it('cuts a cue that straddles an edge to the clip, with the words that stay in it', () => {
    const four = (from: number, to: number) => [seg(from, to, 'a b c d')]; // → equal words
    const shown = (cues: Cue[]) => cues.map((cue) => [cue.start, cue.end, cue.text]);
    // Starts before: the first third is cut, so word a (middle at an eighth) goes.
    expect(shown(cuesForUse(clip(), four(0.5, 2)))).toEqual([[100, 130, 'b c d']]);
    expect(shown(cuesForUse(clip(), four(3, 5)))).toEqual([[160, 190, 'a b']]); // → ends after
    expect(shown(cuesForUse(clip(), four(0, 9)))).toEqual([[100, 190, 'a b']]);
  });

  it('drops a straddling cue whose every word has its middle in the discarded part', () => {
    expect(cuesForUse(clip(), [seg(3, 5, 'hi')])).toEqual([]); // → half of it is kept: its middle is not
    expect(frames(cuesForUse(clip(), [seg(0.5, 2, 'hi')]))).toEqual([[100, 130]]);
  });

  it('shows only the words of a segment that stay when the clip keeps its second half', () => {
    const shown = cuesForUse(clip({ start: 0, offset: 60, duration: 60 }), [
      seg(0, 4, 'one two three four'),
    ]);
    expect(shown).toEqual([{ start: 0, end: 60, text: 'three four' }]);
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

  it('gives each half of a split the words whose middle it holds, so none is shown twice', () => {
    const whole = clip({ start: 100, duration: 90, offset: 30 });
    const [left, right] = splitClip([whole], 'c', 148);
    const segments = [seg(2.2, 3, 'a b c d')]; // → frames 136 to 160, cut at 148 halfway
    expect(cuesForUse(whole, segments)).toEqual([{ start: 136, end: 160, text: 'a b c d' }]);
    expect(cuesForUse(left, segments)).toEqual([{ start: 136, end: 148, text: 'a b' }]);
    expect(cuesForUse(right, segments)).toEqual([{ start: 148, end: 160, text: 'c d' }]);
  });

  it('never shows a segment wholly outside the frames the clip keeps', () => {
    const segments = [seg(0, 1), seg(0.2, 0.9), seg(4, 5), seg(4.5, 6)]; // → 1 s to 4 s is kept
    expect(cuesForUse(clip(), segments)).toEqual([]);
  });

  it('keeps the text of a cue the clip does not cut exactly as the transcript has it', () => {
    expect(cuesForUse(clip(), [seg(2, 3, '  hello  ')])).toEqual([
      { start: 130, end: 160, text: '  hello  ' },
    ]);
    // A cut one is rebuilt from its kept words, which have no spacing around them.
    expect(cuesForUse(clip(), [seg(0.5, 2, '  hello   world ')])[0].text).toBe('world');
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
    const odd = [{ start: 0, end: 30, text: 'one\n\n  two   words\r\nthree' }];
    expect(toSrt(odd)).toBe('1\n00:00:00,000 --> 00:00:01,000\none\ntwo words\nthree\n\n');
    expect(toVtt(odd)).toContain('\none\ntwo words\nthree\n');
  });

  it('escapes what VTT reads as markup or a timing arrow, and leaves SRT text as it is', () => {
    const risky = [{ start: 0, end: 30, text: 'a --> b & <i>c</i>' }];
    expect(toVtt(risky)).toContain('a --&gt; b &amp; &lt;i&gt;c&lt;/i&gt;');
    expect(toVtt([{ start: 0, end: 30, text: '<a\n&b' }])).toContain('&lt;a\n&amp;b');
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

  it('refuses a cue with no words, whose blank text would end it', () => {
    for (const text of ['', ' \n  '])
      expect(() => toVtt([{ start: 0, end: 30, text }])).toThrow(/text/);
  });

  it('writes the two lines of an overlap as one cue', () => {
    expect(toSrt([{ start: 0, end: 30, text: 'Ann: hi\nyo' }])).toBe(
      '1\n00:00:00,000 --> 00:00:01,000\nAnn: hi\nyo\n\n',
    );
  });
});

// Voice and other audio tracks, as the registry will hold them: only the flagged ones are voice.
const TRACKS = [
  ...DEFAULT_TRACKS.map((t) => (t.id === 'voice' ? { ...t, voice: true as const } : t)),
  { id: 'voice2', label: 'Voice 2', kind: 'audio' as const, gain: 1, voice: true as const },
];
const words = 'alpha beta gamma delta epsilon zeta eta theta iota kappa'; // → 56 characters
// "a" says one (0 to 30 frames), two (30 to 60) and three (90 to 120); "b" says bee (0 to 60).
const assets = [
  { id: 'a', transcript: { segments: [seg(0, 1, 'one'), seg(1, 2, 'two'), seg(3, 4, 'three')] } },
  { id: 'b', transcript: { segments: [seg(0, 2, 'bee')] } },
  { id: 'long', transcript: { segments: [seg(0, 10, words)] } },
  {
    id: 'wide',
    transcript: { segments: [seg(0, 10, `aa ${'x'.repeat(25)} bb`)] },
  },
  {
    id: 'blip', // → three 19-character rows in two frames
    transcript: {
      segments: [seg(0, 2 / 30, `${'a'.repeat(19)} ${'b'.repeat(19)} ${'c'.repeat(19)}`)],
    },
  },
  {
    id: 'gappy',
    transcript: { segments: [seg(0, 0.5, 'x'), seg(1, 1.5, 'y'), seg(5, 5.5, 'z')] },
  },
  {
    id: 'tiny',
    transcript: { segments: [seg(10 / 30, 11 / 30, 'p'), seg(11 / 30, 40 / 30, 'q')] },
  },
  { id: 'bare' },
  {
    id: 'long2',
    transcript: { segments: [seg(0, 10, 'one two three four five six seven eight nine ten')] },
  },
  {
    id: 'blink',
    transcript: {
      segments: [seg(0, 1 / 30, `${'a'.repeat(19)} ${'b'.repeat(19)} ${'c'.repeat(19)}`)],
    },
  },
  { id: 'half', transcript: { segments: [seg(0, 4, 'one two three four')] } },
  { id: 'multi', transcript: { segments: [seg(0, 2, 'a b c d')] } },
  { id: 'multi2', transcript: { segments: [seg(0, 2, 'e f g h')] } },
  { id: 'abcd', transcript: { segments: [seg(5 / 30, 33.55 / 30, 'A B C D')] } },
  { id: 'mid', transcript: { segments: [seg(1, 50 / 30, 'a b c d')] } },
  { id: 'late', transcript: { segments: [seg(25 / 30, 29 / 30, 'a b')] } },
  {
    id: 'lead',
    transcript: {
      segments: [seg(0, 3 / 30, `aa ${'b'.repeat(19)} ${'c'.repeat(19)} ${'d'.repeat(19)}`)],
    },
  },
  { id: 'big1', transcript: { segments: [seg(0, 2, 'x'.repeat(3000))] } },
  { id: 'big2', transcript: { segments: [seg(0, 2, 'y'.repeat(3000))] } },
];
// A clip showing source frames from `offset` at `start`, on the voice track unless said otherwise.
const spoken = (id: string, start: number, duration: number, over: Partial<Clip> = {}): Clip => ({
  id,
  assetId: 'a',
  track: 'voice',
  start,
  duration,
  offset: 0,
  ...over,
});
const uses = (clips: Clip[], muted: string[] = [], solo: string[] = []) =>
  voiceUses(clips, TRACKS, muted, solo, assets);
const clipIds = (found: { clip: Clip }[]) => found.map(({ clip }) => clip.id);
const OFF = { minDuration: 0, gap: 0 };
const rows = (found: { start: number; duration: number; text: string }[]) =>
  found.map((d) => [d.start, d.start + d.duration, d.text]);
const build = (
  clips: Clip[],
  options?: Parameters<typeof buildCaptions>[1],
  range?: { start: number; end: number },
) => buildCaptions(uses(clips), options, range);

describe('voiceUses', () => {
  it('takes the clips on voice tracks whose source has a transcript, in registry order', () => {
    const found = uses([spoken('w', 0, 90, { track: 'voice2', assetId: 'b' }), spoken('v', 0, 90)]);
    expect(clipIds(found)).toEqual(['v', 'w']); // → voice comes before voice2
    expect(found[0].segments).toEqual(assets[0].transcript!.segments);
  });

  it('leaves out other audio, video tracks, untranscribed sources and tracks the registry lacks', () => {
    const clips = [
      spoken('music', 0, 90, { track: 'music' }),
      spoken('screen', 0, 90, { track: 'screen' }),
      spoken('bare', 0, 90, { assetId: 'bare' }),
      spoken('gone', 0, 90, { assetId: 'missing' }),
      spoken('ghost', 0, 90, { track: 'ghost' }),
      spoken('ok', 100, 90),
    ];
    expect(clipIds(uses(clips))).toEqual(['ok']);
  });

  it('leaves out a video track even when it is marked as voice', () => {
    const marked = [
      {
        id: 'screen',
        label: 'S',
        kind: 'visual' as const,
        role: 'screen' as const,
        voice: true as const,
      },
    ];
    expect(uses([spoken('s', 0, 90, { track: 'screen' })]).length).toBe(0);
    expect(voiceUses([spoken('s', 0, 90, { track: 'screen' })], marked, [], [], assets)).toEqual(
      [],
    );
  });

  it('leaves out a muted track, narrows to the solo tracks, and lets mute win over solo', () => {
    const clips = [spoken('v', 0, 90), spoken('w', 0, 90, { track: 'voice2' })];
    expect(clipIds(uses(clips, ['voice']))).toEqual(['w']);
    expect(clipIds(uses(clips, [], ['voice2']))).toEqual(['w']);
    expect(clipIds(uses(clips, [], ['music']))).toEqual([]); // → solo narrows to a track with no voice
    expect(clipIds(uses(clips, ['voice2'], ['voice2']))).toEqual([]);
  });
});

describe('buildCaptions', () => {
  it('has the defaults of 42 characters, 2 lines, 30 frames and a 2 frame gap', () => {
    expect(CAPTION_DEFAULTS).toEqual({ charsPerLine: 42, lines: 2, minDuration: 30, gap: 2 });
  });

  it('makes one caption per segment, linked to the clip it came from', () => {
    const found = build([spoken('v', 0, 150)], OFF);
    expect(rows(found)).toEqual([
      [0, 30, 'one'],
      [30, 60, 'two'],
      [90, 120, 'three'],
    ]);
    expect(found.map((d) => d.clipId)).toEqual(['v', 'v', 'v']);
  });

  it('never makes a caption from words in trimmed-away footage', () => {
    // Source frames 30 to 90 are kept: "two" only. "one" is before it and "three" is after.
    expect(rows(build([spoken('v', 200, 60, { offset: 30 })], OFF))).toEqual([[200, 230, 'two']]);
    expect(rows(build([spoken('v', 200, 90, { offset: 30 })], OFF))).toEqual([
      [200, 230, 'two'],
      [260, 290, 'three'],
    ]);
  });

  it('is empty with no voice, and leaves its inputs alone', () => {
    expect(buildCaptions([])).toEqual([]);
    const input = uses([spoken('v', 0, 150)]);
    const before = structuredClone(input);
    buildCaptions(input);
    expect(input).toEqual(before);
  });

  describe('with characters per line and lines', () => {
    const long = [spoken('v', 0, 300, { assetId: 'long' })];

    it('wraps a long segment into rows and gives each caption one row at one line', () => {
      expect(rows(build(long, { ...OFF, charsPerLine: 20, lines: 1 }))).toEqual([
        [0, 89, 'alpha beta gamma'],
        [89, 189, 'delta epsilon zeta'],
        [189, 300, 'eta theta iota kappa'],
      ]); // → times follow the characters: 16, 18 and 20 of 54
    });

    it('puts two rows in a caption at two lines', () => {
      expect(rows(build(long, { ...OFF, charsPerLine: 20, lines: 2 }))).toEqual([
        [0, 189, 'alpha beta gamma\ndelta epsilon zeta'],
        [189, 300, 'eta theta iota kappa'],
      ]);
    });

    it('keeps a segment that fits in two lines of the default width as one caption', () => {
      expect(rows(build(long, OFF))).toEqual([
        [0, 300, 'alpha beta gamma delta epsilon zeta eta\ntheta iota kappa'],
      ]);
    });

    it('gives a word longer than the line a row of its own', () => {
      const found = build([spoken('v', 0, 300, { assetId: 'wide' })], {
        ...OFF,
        charsPerLine: 20,
        lines: 1,
      });
      expect(found.map((d) => d.text)).toEqual(['aa', 'x'.repeat(25), 'bb']);
    });

    it('keeps every word when a segment is too short to give each caption a frame', () => {
      const found = build([spoken('v', 0, 2, { assetId: 'blip' })], {
        ...OFF,
        charsPerLine: 20,
        lines: 1,
      });
      expect(rows(found)).toEqual([
        [0, 1, `${'a'.repeat(19)} ${'b'.repeat(19)}`],
        [1, 2, 'c'.repeat(19)],
      ]);
    });
  });

  describe('with a minimum duration and a gap', () => {
    const gappy = [spoken('v', 0, 300, { assetId: 'gappy' })]; // → x 0 to 15, y 30 to 45, z 150 to 165

    it('extends a short caption into free space, to the minimum and no further', () => {
      expect(rows(build(gappy, { minDuration: 30, gap: 0 }))).toEqual([
        [0, 30, 'x'],
        [30, 60, 'y'],
        [150, 180, 'z'],
      ]);
      expect(rows(build(gappy, { minDuration: 20, gap: 0 }))[0]).toEqual([0, 20, 'x']);
    });

    it('keeps the gap before the next caption, taking it from the earlier one', () => {
      expect(rows(build(gappy, { minDuration: 30, gap: 2 }))).toEqual([
        [0, 28, 'x'], // → wants 30 but stops 2 frames before y
        [30, 60, 'y'],
        [150, 180, 'z'],
      ]);
      expect(rows(build([spoken('v', 0, 150)], { minDuration: 0, gap: 2 }))).toEqual([
        [0, 28, 'one'], // → "two" follows at once, so it gives up 2 frames
        [30, 60, 'two'],
        [90, 120, 'three'],
      ]);
    });

    it('never takes a caption below one frame to make the gap', () => {
      const found = build([spoken('v', 0, 150, { assetId: 'tiny' })], { minDuration: 0, gap: 2 });
      expect(rows(found)).toEqual([
        [10, 11, 'p'],
        [11, 40, 'q'],
      ]);
    });
  });

  describe('with a range', () => {
    it('keeps the captions that are mostly inside it, cut to it', () => {
      // "one" and "three" sit mostly outside 40 to 100; "two" (30 to 60) is cut to start at 40.
      expect(rows(build([spoken('v', 0, 150)], OFF, { start: 40, end: 100 }))).toEqual([
        [40, 60, 'two'],
      ]);
    });

    it('leaves out a caption whose middle is at the end of the range, which is exclusive', () => {
      expect(build([spoken('v', 0, 150)], OFF, { start: 0, end: 15 })).toEqual([]); // → 'one' 0 to 30
    });

    it('does not extend a caption past the end of the range', () => {
      const gappy = [spoken('v', 0, 300, { assetId: 'gappy' })];
      expect(rows(build(gappy, { minDuration: 30, gap: 0 }, { start: 20, end: 50 }))).toEqual([
        [30, 50, 'y'],
      ]);
    });
  });

  describe('where speech overlaps', () => {
    it('shows both lines as one caption, in track order', () => {
      const clips = [spoken('w', 0, 90, { track: 'voice2', assetId: 'b' }), spoken('v', 0, 90)];
      expect(rows(build(clips, OFF))).toEqual([
        [0, 30, 'one\nbee'],
        [30, 60, 'two\nbee'],
      ]);
    });

    it('orders the lines by track, not by which starts first, and links to the first line', () => {
      const clips = [spoken('v', 15, 90), spoken('w', 0, 90, { track: 'voice2', assetId: 'b' })];
      const found = build(clips, OFF);
      expect(rows(found)).toEqual([
        [0, 15, 'bee'],
        [15, 45, 'one\nbee'],
        [45, 60, 'two\nbee'],
        [60, 75, 'two'],
      ]);
      expect(found.map((d) => d.clipId)).toEqual(['w', 'v', 'v', 'v']);
      const lead = build(
        [spoken('v', 0, 90, { assetId: 'b' }), spoken('w', 0, 90, { track: 'voice2' })],
        OFF,
      );
      expect(rows(lead)).toEqual([
        [0, 30, 'bee\none'],
        [30, 60, 'bee\ntwo'],
      ]);
    });
  });

  it('joins the halves of a split, so a caption across the cut is one caption', () => {
    const whole = spoken('v', 0, 120, { offset: 15 }); // → one 0 to 15, two 15 to 45, three 75 to 105
    const halves = splitClip([whole], 'v', 20);
    const expected = [
      [0, 15, 'one'],
      [15, 45, 'two'],
      [75, 105, 'three'],
    ];
    expect(rows(build([whole], OFF))).toEqual(expected);
    const found = build(halves, OFF);
    expect(rows(found)).toEqual(expected);
    expect(found.map((d) => d.clipId)).toEqual(['v', 'v', 'v-20']);
  });

  it('keeps a multi-word segment that crosses a split whole, in one caption', () => {
    const whole = spoken('v', 0, 60, { assetId: 'multi' });
    const found = build(splitClip([whole], 'v', 20), OFF);
    expect(rows(found)).toEqual(rows(build([whole], OFF)));
    expect(rows(found)).toEqual([[0, 60, 'a b c d']]);
  });

  describe('a use is one stretch of footage', () => {
    it('does not join clips on different tracks, though they touch and share a source', () => {
      const clips = [
        spoken('v', 0, 30, { assetId: 'multi' }),
        spoken('w', 30, 30, { assetId: 'multi', track: 'voice2', offset: 30 }),
      ];
      const found = build(clips, OFF);
      expect(rows(found)).toEqual([
        [0, 30, 'a b'],
        [30, 60, 'c d'],
      ]);
      expect(found.map((d) => d.clipId)).toEqual(['v', 'w']);
    });

    it('does not join clips of different sources, though they touch and line up', () => {
      const clips = [
        spoken('v', 0, 30, { assetId: 'multi' }),
        spoken('w', 30, 30, { assetId: 'multi2', offset: 30 }),
      ];
      expect(rows(build(clips, OFF))).toEqual([
        [0, 30, 'a b'],
        [30, 60, 'g h'],
      ]);
    });

    it('does not join clips with a gap between them, and drops the words in the gap', () => {
      const clips = [
        spoken('v', 0, 20, { assetId: 'multi' }),
        spoken('w', 40, 20, { assetId: 'multi', offset: 40 }),
      ];
      expect(rows(build(clips, OFF))).toEqual([
        [0, 20, 'a'],
        [40, 60, 'd'],
      ]);
    });
  });

  it('keeps every word of a segment whose first group rounds to no frames, once', () => {
    const found = buildCaptions(
      voiceUses([spoken('v', 0, 30, { assetId: 'lead' })], TRACKS, [], [], assets),
      { ...OFF, charsPerLine: 20, lines: 1 },
    );
    expect(rows(found)).toEqual([
      [0, 1, `aa ${'b'.repeat(19)}`],
      [1, 2, 'c'.repeat(19)],
      [2, 3, 'd'.repeat(19)],
    ]);
  });

  it('cuts the text of a caption to the 4000 characters a file may hold', () => {
    const clips = [
      spoken('v', 0, 60, { assetId: 'big1' }),
      spoken('w', 0, 60, { assetId: 'big2', track: 'voice2' }),
    ];
    const [one, ...rest] = build(clips, OFF);
    expect(rest).toEqual([]);
    expect(one.text).toHaveLength(4000);
    expect(one.text.startsWith('x'.repeat(3000))).toBe(true);
  });

  it('keeps two independent uses of one segment, touching on the timeline, as two captions', () => {
    const clips = [spoken('v1', 0, 30), spoken('v2', 30, 30)]; // → \"one\" twice, each from source 0
    const found = build(clips, OFF);
    expect(rows(found)).toEqual([
      [0, 30, 'one'],
      [30, 60, 'one'],
    ]);
    expect(found.map((d) => d.clipId)).toEqual(['v1', 'v2']);
  });

  it('shows only the words of a segment the retained second half still holds', () => {
    const found = build([spoken('v', 0, 60, { assetId: 'half', offset: 60 })], OFF);
    expect(rows(found)).toEqual([[0, 60, 'three four']]);
  });

  it('keeps every word of a segment that is a single frame long, however many groups it needs', () => {
    const found = buildCaptions(
      voiceUses([spoken('v', 0, 30, { assetId: 'blink' })], TRACKS, [], [], assets),
      { ...OFF, charsPerLine: 20, lines: 1 },
    );
    expect(rows(found)).toEqual([[0, 1, `${'a'.repeat(19)} ${'b'.repeat(19)} ${'c'.repeat(19)}`]]);
  });

  describe('where speech overlaps in more rows than the lines allow', () => {
    const both = [
      spoken('v', 0, 300, { assetId: 'long' }),
      spoken('w', 0, 300, { track: 'voice2', assetId: 'long2' }),
    ];
    const rowsIn = (found: { text: string }[]) => found.map((d) => d.text.split('\n').length);

    it('pages the rows into captions of at most two at the defaults, all words kept', () => {
      const found = build(both, OFF);
      expect(rowsIn(found)).toEqual([2, 2]);
      expect(rows(found)).toEqual([
        [0, 150, 'alpha beta gamma delta epsilon zeta eta\ntheta iota kappa'],
        [150, 300, 'one two three four five six seven eight\nnine ten'],
      ]);
      expect(found.map((d) => d.clipId)).toEqual(['v', 'w']);
    });

    it('pages one row at a time at one line', () => {
      const clips = [spoken('v', 0, 90), spoken('w', 0, 90, { track: 'voice2', assetId: 'b' })];
      expect(rows(build(clips, { ...OFF, lines: 1 }))).toEqual([
        [0, 15, 'one'],
        [15, 30, 'bee'],
        [30, 45, 'two'],
        [45, 60, 'bee'],
      ]);
    });
  });

  it('does not extend a caption past 24 hours, where the project file ends', () => {
    const found = build([spoken('v', MAX_FRAMES - 15, 15, { assetId: 'gappy' })]); // → 15 frame cue
    expect(rows(found)).toEqual([[MAX_FRAMES - 15, MAX_FRAMES, 'x']]); // → not 30 by the default
  });

  it('keeps two touching segments that read the same as two captions', () => {
    const touching = {
      id: 'rep',
      transcript: { segments: [seg(0, 1, 'okay'), seg(1, 2, 'okay')] },
    };
    const found = buildCaptions(
      voiceUses([spoken('v', 0, 90, { assetId: 'rep' })], TRACKS, [], [], [touching]),
      OFF,
    );
    expect(rows(found)).toEqual([
      [0, 30, 'okay'],
      [30, 60, 'okay'],
    ]);
  });

  it('keeps the same words on two voice tracks that touch as two captions', () => {
    const clips = [spoken('v', 0, 30), spoken('w', 30, 30, { track: 'voice2' })];
    expect(rows(build(clips, OFF))).toEqual([
      [0, 30, 'one'],
      [30, 60, 'one'],
    ]);
  });

  it('wraps on any run of spaces, tabs and line breaks', () => {
    const messy = {
      id: 'messy',
      transcript: { segments: [seg(0, 1, 'aaaa  bbbb\tcccc\neeeeeeeeee')] },
    };
    const found = buildCaptions(
      voiceUses([spoken('v', 0, 30, { assetId: 'messy' })], TRACKS, [], [], [messy]),
      { ...OFF, charsPerLine: 20, lines: 1 },
    );
    expect(found.map((d) => d.text)).toEqual(['aaaa bbbb cccc', 'eeeeeeeeee']);
  });

  it('pins the limits of the options', () => {
    expect(CAPTION_LIMITS).toEqual({
      charsPerLine: { min: 20, max: 60 },
      minDuration: { min: 0, max: 150 },
      gap: { min: 0, max: 10 },
    });
  });

  it('refuses options outside the limits, and accepts the limits themselves', () => {
    const { charsPerLine, minDuration, gap } = CAPTION_LIMITS;
    const run = (options: Parameters<typeof buildCaptions>[1]) =>
      build([spoken('v', 0, 150)], options);
    for (const ok of [
      { charsPerLine: charsPerLine.min },
      { charsPerLine: charsPerLine.max },
      { minDuration: minDuration.min },
      { minDuration: minDuration.max },
      { gap: gap.min },
      { gap: gap.max },
      { lines: 1 as const },
    ])
      expect(() => run(ok)).not.toThrow();
    for (const bad of [
      { charsPerLine: charsPerLine.min - 1 },
      { charsPerLine: charsPerLine.max + 1 },
      { charsPerLine: 30.5 },
      { minDuration: -1 },
      { minDuration: minDuration.max + 1 },
      { gap: -1 },
      { gap: gap.max + 1 },
      { gap: Number.NaN },
      { lines: 3 as unknown as 1 },
    ])
      expect(() => run(bad)).toThrow(RangeError);
  });
});

describe('cues on a retimed clip', () => {
  it('maps source seconds through the speed: 2x halves the timeline, 0.5x doubles it', () => {
    // Source frames 30 to 120 kept; 2 s to 3 s is source 60 to 90.
    const at2 = cuesForUse(clip({ duration: 45, speed: 2 }), [seg(2, 3, 'hello')]);
    expect(frames(at2)).toEqual([[115, 130]]);
    const slow = cuesForUse(clip({ duration: 180, speed: 0.5 }), [seg(2, 3, 'hello')]);
    expect(frames(slow)).toEqual([[160, 220]]);
  });

  it('judges the half frame minimum on the timeline: 0.8 source frames last 0.4 at 2x', () => {
    const brief = [seg(2, 2 + 0.8 / 30, 'x')];
    expect(cuesForUse(clip({ duration: 45, speed: 2 }), brief)).toEqual([]);
    expect(cuesForUse(clip(), brief)).toHaveLength(1);
    // Straddling a frame edge (115.3 to 115.7) it would round to a whole frame, so only the
    // half frame minimum, judged on the timeline, drops it.
    const straddle = [seg(60.6 / 30, 60.6 / 30 + 0.8 / 30, 'x')];
    expect(cuesForUse(clip({ duration: 45, speed: 2 }), straddle)).toEqual([]);
    expect(cuesForUse(clip({ duration: 180, speed: 0.5 }), brief)).toHaveLength(1);
  });

  it('cuts a segment past the out point at the clip end, keeping the words before it', () => {
    // 3.5 s to 5 s is source 105 to 150: timeline 138 to 160, cut at the clip end, 145.
    const cut = cuesForUse(clip({ duration: 45, speed: 2 }), [seg(3.5, 5, 'a b c d')]);
    expect(cut).toEqual([{ start: 138, end: 145, text: 'a' }]);
  });

  it('shows each word once across a split whose halves differ in speed', () => {
    const left = spoken('v', 0, 30, { assetId: 'multi' }); // → source 0 to 30 at 1x
    const right = spoken('w', 30, 15, { assetId: 'multi', offset: 30, speed: 2 }); // → 30 to 60
    expect(rows(build([left, right], OFF))).toEqual([
      [0, 30, 'a b'],
      [30, 45, 'c d'],
    ]);
  });

  it('joins the halves of a split at one speed into one caption, as at 1x', () => {
    const whole = spoken('v', 0, 30, { assetId: 'multi', speed: 2 }); // → source 0 to 60
    const halves = splitClip([whole], 'v', 12);
    expect(rows(build(halves, OFF))).toEqual(rows(build([whole], OFF)));
    expect(rows(build([whole], OFF))).toEqual([[0, 30, 'a b c d']]);
  });

  it('gives each word to exactly one side of a speed join, cut on the unrounded source line', () => {
    // Source [5,33.55) "A B C D" cut at 30 between a 1x and a 2x clip. The cut falls at 25/28.55 =
    // 0.8757 of the segment; rounding the left half alone would put it at 25/29 = 0.862, past D at
    // 0.875, and D would show on neither side.
    const left = spoken('l', 5, 25, { assetId: 'abcd', offset: 5 });
    const right = spoken('r', 30, 2, { assetId: 'abcd', offset: 30, speed: 2 });
    expect(rows(build([left, right], OFF))).toEqual([[5, 30, 'A B C D']]);
  });

  it('drops a word wholly outside the exact out point, though rounding keeps its frame', () => {
    // One source frame kept of a 4x clip: the word at source frames 1 to 3 is excluded.
    const kept = clip({ start: 0, offset: 0, duration: 1, speed: 4, sourceEnd: 1 });
    expect(cuesForUse(kept, [seg(1 / 30, 3 / 30, 'gone')])).toEqual([]);
    // A segment the out point cuts keeps the words on the shown side: source 8 to 14 cut at 10.
    const cutBack = clip({ start: 0, offset: 0, duration: 3, speed: 4, sourceEnd: 10 });
    expect(cuesForUse(cutBack, [seg(8 / 30, 14 / 30, 'w x')])).toEqual([
      { start: 2, end: 3, text: 'w' },
    ]);
  });

  it('maps pieces whose timeline to source line differs one by one, not as one merged run', () => {
    // Six 5-source-frame pieces at 2x last 3 frames each, so piece 6 starts at 15, not at 12.5.
    const pieces = Array.from({ length: 6 }, (_, i) =>
      spoken(`p${i}`, 3 * i, 3, {
        assetId: 'late',
        offset: 5 * i,
        speed: 2,
        sourceEnd: 5 * (i + 1),
      }),
    );
    const found = build(pieces, OFF);
    expect(rows(found)).toEqual([[15, 17, 'a b']]); // source 25 to 29 at 2x from frame 15
    expect(found.map((d) => d.clipId)).toEqual(['p5']);
  });

  it('cuts a merged run at the last piece cut-back out point', () => {
    // Two 2x halves of source 0 to 20 and 20 to 36 (the second cut back from 40), one segment 30 to 50.
    const left = spoken('l', 0, 10, { assetId: 'mid', speed: 2 });
    const right = spoken('r', 10, 10, { assetId: 'mid', offset: 20, speed: 2, sourceEnd: 36 });
    expect(rows(build([left, right], OFF))).toEqual([[15, 18, 'a']]);
  });

  it('cuts a use on the exact line only beside a retimed one it touches on the timeline', () => {
    const left = spoken('l', 5, 25, { assetId: 'abcd', offset: 5 });
    const alone = rows(build([left], OFF));
    expect(alone).toEqual([[5, 30, 'A B C']]);
    // Far away on the timeline, though the source continues at 30: the left use is unchanged.
    const far = spoken('r', 3000, 2, { assetId: 'abcd', offset: 30, speed: 2 });
    expect(rows(build([left, far], OFF)).slice(0, 1)).toEqual(alone);
  });
});
