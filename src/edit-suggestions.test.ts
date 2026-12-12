import { describe, expect, it } from 'vitest';
import {
  suggestCuts,
  timelineCuts,
  suggestedCuts,
  voiceCuts,
  type Suggestion,
} from './edit-suggestions';
import { DEFAULT_TRACKS, type Clip, type TrackDef } from './timeline-model';

const seg = (start: number, end: number, text = 'word') => ({ start, end, text });
// Rounded to the millisecond so padding arithmetic reads cleanly: [start, end, ...reasons].
const spans = (found: Suggestion[]) =>
  found.map((s) => [
    Math.round(s.start * 1000) / 1000,
    Math.round(s.end * 1000) / 1000,
    ...s.reasons,
  ]);
const NO_PAD = { padding: 0 };

describe('silences', () => {
  it('suggests a gap longer than the threshold, and not one at or under it', () => {
    const at = (gap: number) => suggestCuts([seg(0, 2), seg(2 + gap, 4 + gap)], NO_PAD);
    expect(spans(at(1.01))).toEqual([[2, 3.01, 'silence']]);
    expect(at(1)).toEqual([]); // → exactly the default 1 s is not longer than it
    expect(at(0.99)).toEqual([]);
    expect(at(0)).toEqual([]);
  });

  it('is not fooled by float error at the threshold', () => {
    expect(suggestCuts([seg(0, 2.2), seg(3.2, 5)], NO_PAD)).toEqual([]); // → 3.2 - 2.2 is 1.0000000000000004
    expect(
      suggestCuts([seg(0, 0.1), seg(0.8, 1), seg(1.1, 2)], { padding: 0, minSilence: 0.7 }),
    ).toEqual([]); // → 0.8 - 0.1 is 0.7000000000000001
  });

  it('pins the slack: a gap of exactly the threshold plus 1e-9 is not longer, 2e-9 is', () => {
    // In JS, 2.000000001 - 1 is exactly 1 + 1e-9, the slack boundary, so a `>=` would flag it.
    expect(suggestCuts([seg(0, 1), seg(2.000000001, 3)], NO_PAD)).toEqual([]);
    expect(spans(suggestCuts([seg(0, 1), seg(2.000000002, 3)], NO_PAD))).toHaveLength(1);
  });

  it('takes the threshold from the options', () => {
    const segments = [seg(0, 1), seg(1.5, 2)];
    expect(spans(suggestCuts(segments, { padding: 0, minSilence: 0.4 }))).toEqual([
      [1, 1.5, 'silence'],
    ]);
    expect(suggestCuts(segments, { padding: 0, minSilence: 0.5 })).toEqual([]);
  });

  it('measures a gap from the furthest end seen, so a nested segment does not open one', () => {
    // [1, 2] sits inside [0, 5]; the real gap is 5 to 7.
    expect(spans(suggestCuts([seg(0, 5), seg(1, 2), seg(7, 8)], NO_PAD))).toEqual([
      [5, 7, 'silence'],
    ]);
  });

  it('does not suggest the start or end of the recording, which have no segment to bound them', () => {
    expect(suggestCuts([seg(10, 11), seg(11.2, 12)], NO_PAD)).toEqual([]);
  });
});

describe('padding', () => {
  it('keeps the padding clear of the speech on both sides of a silence', () => {
    expect(spans(suggestCuts([seg(0, 2), seg(5, 6)]))).toEqual([[2.1, 4.9, 'silence']]);
    expect(spans(suggestCuts([seg(0, 2), seg(5, 6)], { padding: 0.5 }))).toEqual([
      [2.5, 4.5, 'silence'],
    ]);
  });

  it('drops a suggestion the padding eats completely', () => {
    const segments = [seg(0, 2), seg(3.2, 4)]; // → 1.2 s gap
    expect(spans(suggestCuts(segments, { padding: 0.5 }))).toEqual([[2.5, 2.7, 'silence']]);
    expect(suggestCuts(segments, { padding: 0.6 })).toEqual([]); // → the gap is exactly 2 x 0.6
    expect(suggestCuts(segments, { padding: 0.7 })).toEqual([]);
  });

  it('clamps a filler cut to the real speech beside it, but not to a neighbouring filler', () => {
    // The filler touches the speech before it and has 0.05 s before the speech after.
    const touching = suggestCuts([seg(0, 2), seg(2, 3, 'um'), seg(3.05, 4)]);
    expect(spans(touching)).toEqual([[2.1, 2.95, 'filler']]); // → 0.1 clear before, 0.1 after 2.95
    const roomy = suggestCuts([seg(0, 2), seg(2.4, 3.4, 'um'), seg(4, 5)]);
    expect(spans(roomy)).toEqual([[2.4, 3.4, 'filler']]); // → 0.4 and 0.6 s apart: no clamp
    const wide = suggestCuts([seg(0, 2), seg(2.05, 3, 'uh'), seg(3.5, 4)]);
    expect(spans(wide)).toEqual([[2.1, 3, 'filler']]); // → starts 0.05 late, pushed to 2.1
  });

  it('never cuts into real speech that overlaps a filler in time', () => {
    const found = suggestCuts([seg(0, 1), seg(1, 5, 'um'), seg(2, 3, 'okay'), seg(5, 6)], NO_PAD);
    expect(spans(found)).toEqual([
      [1, 2, 'filler'],
      [3, 5, 'filler'],
    ]);
  });
});

describe('reasons', () => {
  it('drops a reason whose whole span the padding removed', () => {
    // The filler [1, 1.05) is inside the padding of the speech before it; only silence remains.
    const found = suggestCuts([seg(0, 1), seg(1, 1.05, 'um'), seg(3, 4)]);
    expect(spans(found)).toEqual([[1.1, 2.9, 'silence']]);
  });

  it('drops the silence reason when the padding removes the gap but not the filler', () => {
    // The 0.3 s gap [3, 3.3) is inside the padding of the speech after it; the filler survives.
    const found = suggestCuts([seg(0, 1), seg(1.1, 3, 'um'), seg(3.3, 4)], {
      minSilence: 0.2,
      padding: 0.5,
    });
    expect(spans(found)).toEqual([[1.5, 2.8, 'filler']]);
  });

  it('keeps each piece to the reasons it still overlaps when real speech splits a run', () => {
    // A filler [1, 6) holds real speech [3, 4); the silence [6, 8) after it touches the second piece.
    const found = suggestCuts([seg(0, 1), seg(1, 6, 'um'), seg(3, 4), seg(8, 9)], NO_PAD);
    expect(spans(found)).toEqual([
      [1, 3, 'filler'],
      [4, 8, 'filler', 'silence'],
    ]);
  });
});

describe('fillers', () => {
  it.each(['um', 'Um', 'UH', 'erm', 'Erm...', 'um,', '  uh.  ', 'um uh', 'Um... uh! ERM?', 'er'])(
    'treats %j as a filler-only segment',
    (text) => {
      expect(spans(suggestCuts([seg(0, 1), seg(1.5, 2, text), seg(2.5, 3)], NO_PAD))).toEqual([
        [1.5, 2, 'filler'],
      ]);
    },
  );

  it.each([
    'umbrella',
    'um okay',
    'I um',
    'hum',
    'uh-huh yes',
    '',
    '...',
    'errand',
    'er\u0301', // → er + combining acute, the same text as the composed "eŕ"
    'e\u0155',
    'um\u0323',
    'um\u0310', // → a mark with no composed letter still stays with its word
  ])('keeps %j as speech', (text) => {
    expect(suggestCuts([seg(0, 1), seg(1.5, 2, text), seg(2.5, 3)], NO_PAD)).toEqual([]);
  });
});

describe('merging', () => {
  it('merges a filler with the silence after it into one suggestion with both reasons', () => {
    const found = suggestCuts([seg(0, 2), seg(2, 2.4, 'um'), seg(4, 5)], NO_PAD);
    expect(spans(found)).toEqual([[2, 4, 'filler', 'silence']]);
  });

  it('merges silence then filler, and filler, silence, filler, in time order', () => {
    expect(spans(suggestCuts([seg(0, 2), seg(4, 4.4, 'uh'), seg(4.4, 5)], NO_PAD))).toEqual([
      [2, 4.4, 'filler', 'silence'],
    ]);
    const run = [seg(0, 2), seg(2, 2.3, 'um'), seg(4, 4.3, 'er'), seg(4.3, 5)];
    expect(spans(suggestCuts(run, NO_PAD))).toEqual([[2, 4.3, 'filler', 'silence']]);
  });

  it('pads only the outer edges of a merged run', () => {
    const found = suggestCuts([seg(0, 2), seg(2, 2.4, 'um'), seg(4, 5)]);
    expect(spans(found)).toEqual([[2.1, 3.9, 'filler', 'silence']]);
  });

  it('keeps two runs separate when real speech sits between them', () => {
    const found = suggestCuts(
      [seg(0, 1), seg(1, 1.4, 'um'), seg(1.4, 1.9), seg(1.9, 2.3, 'uh')],
      NO_PAD,
    );
    expect(spans(found)).toEqual([
      [1, 1.4, 'filler'],
      [1.9, 2.3, 'filler'],
    ]);
  });

  it('keeps the far end of a filler that contains another', () => {
    const found = suggestCuts([seg(0, 1), seg(2, 6, 'um'), seg(3, 4, 'uh'), seg(7, 8)], NO_PAD);
    expect(spans(found)).toEqual([[2, 6, 'filler']]);
  });

  it('does not merge a suggestion with one it only nearly touches', () => {
    const found = suggestCuts([seg(0, 1), seg(1.2, 1.5, 'um'), seg(1.6, 2)], NO_PAD);
    expect(spans(found)).toEqual([[1.2, 1.5, 'filler']]); // → both gaps are under the threshold
  });
});

describe('inputs', () => {
  it('has nothing to suggest for no transcript, one segment, or no silence', () => {
    expect(suggestCuts([])).toEqual([]);
    expect(suggestCuts([seg(0, 5)])).toEqual([]);
    expect(suggestCuts([seg(0, 1), seg(1, 2), seg(2, 3)])).toEqual([]);
  });

  it('gives the same answer for any input order and leaves the input alone', () => {
    const segments = [seg(5, 6), seg(2, 2.4, 'um'), seg(0, 2), seg(2.4, 3), seg(9, 10)];
    const before = structuredClone(segments);
    const sorted = [...segments].sort((a, b) => a.start - b.start);
    expect(suggestCuts(segments)).toEqual(suggestCuts(sorted));
    expect(suggestCuts(segments)).toEqual(suggestCuts(segments));
    expect(segments).toEqual(before);
    expect(spans(suggestCuts(segments))).toEqual([
      [2.1, 2.3, 'filler'],
      [3.1, 4.9, 'silence'],
      [6.1, 8.9, 'silence'],
    ]);
  });

  it.each([
    [[seg(Number.NaN, 1)]],
    [[seg(0, Infinity)]],
    [[seg(2, 1)]],
    [[seg(-2, -1, 'um')]],
    [[seg(-0.5, 1)]],
  ])('refuses the out-of-range segment %j', (segments) => {
    expect(() => suggestCuts(segments)).toThrow(RangeError);
  });

  it.each([[{ start: '0', end: 1, text: 'a' }], [{ start: 0, end: 1, text: 7 }], [null]])(
    'refuses the mistyped segment %j',
    (segment) => {
      expect(() => suggestCuts([segment as never])).toThrow(TypeError);
    },
  );

  it.each([
    { minSilence: -1 },
    { minSilence: Number.NaN },
    { padding: -0.1 },
    { padding: Infinity },
  ])('refuses the option %j', (options) => {
    expect(() => suggestCuts([seg(0, 1)], options)).toThrow(RangeError);
  });
});

describe('timelineCuts', () => {
  // Speech ends at 1 s and resumes at 3 s; with 0.08 s padding the silence is source frames 32.4
  // to 87.6 at 30 fps, so whole frames inward are 33 to 87 and nearest frames would be 32 to 88.
  const talk = { segments: [seg(0, 1, 'hello'), seg(3, 4, 'world')] };
  const PAD = { padding: 0.08 };
  const clip = (id: string, fields: Partial<Clip> = {}): Clip => ({
    id,
    assetId: 'talk',
    track: 'voice',
    start: 10,
    duration: 150,
    offset: 0,
    ...fields,
  });
  const cuts = (
    clips: Clip[],
    sources: Parameters<typeof timelineCuts>[1] = [{ id: 'talk', transcript: talk }],
  ) => timelineCuts(clips, sources, PAD);

  it('ignores a malformed transcript on a source no clip uses', () => {
    const unused = { id: 'unused', transcript: { segments: [seg(3, 1)] } };
    expect(cuts([clip('a')], [{ id: 'talk', transcript: talk }, unused])).toEqual(
      cuts([clip('a')]),
    );
    expect(() => cuts([clip('a', { assetId: 'unused' })], [unused])).toThrow(RangeError);
  });

  it('rounds a cut inward to whole frames and keeps its reasons', () => {
    expect(cuts([clip('a')])).toEqual([{ clipId: 'a', start: 43, end: 97, reasons: ['silence'] }]);
    const filler = { segments: [seg(0, 1, 'hi'), seg(1, 1.5, 'um'), seg(1.5, 2.5, 'ok')] };
    expect(cuts([clip('a', { start: 0 })], [{ id: 'talk', transcript: filler }])).toEqual([
      { clipId: 'a', start: 33, end: 42, reasons: ['filler'] },
    ]);
  });

  it('keeps only the part of a cut inside the source the clip retains', () => {
    // Source frames 45 to 105: the cut starts before the clip does and ends inside it.
    expect(cuts([clip('a', { start: 200, offset: 45, duration: 60 })])).toEqual([
      { clipId: 'a', start: 200, end: 242, reasons: ['silence'] },
    ]);
    // The out point comes from `sourceEnd`: source 0 to 60 keeps the cut's first 27.6 frames.
    expect(cuts([clip('a', { start: 0, duration: 90, sourceEnd: 60 })])).toEqual([
      { clipId: 'a', start: 33, end: 60, reasons: ['silence'] },
    ]);
  });

  it('maps through the clip speed', () => {
    // At 2x, source 32.4 to 87.6 plays at timeline 16.2 to 43.8.
    expect(cuts([clip('a', { start: 0, duration: 75, speed: 2 })])).toEqual([
      { clipId: 'a', start: 17, end: 43, reasons: ['silence'] },
    ]);
  });

  it('drops a cut narrower than one whole frame', () => {
    // Source 87 to 117 keeps 0.6 frames of the cut: rounding to nearest would keep frame 0.
    expect(cuts([clip('a', { start: 0, offset: 87, duration: 30 })])).toEqual([]);
  });

  it('gives each clip of a shared source its own cuts, and none to an untranscribed one', () => {
    const clips = [
      clip('a', { start: 0 }),
      clip('b', { start: 500, offset: 30, duration: 30 }),
      clip('c', { assetId: 'music' }),
      clip('d', { assetId: 'gone' }),
    ];
    expect(cuts(clips, [{ id: 'talk', transcript: talk }, { id: 'music' }])).toEqual([
      { clipId: 'a', start: 33, end: 87, reasons: ['silence'] },
      { clipId: 'b', start: 503, end: 530, reasons: ['silence'] },
    ]);
  });
});

describe('voiceCuts', () => {
  const talk = { segments: [seg(0, 1, 'hello'), seg(3, 4, 'world')] }; // silence: frames 33 to 87
  const other = { segments: [seg(0, 2, 'one'), seg(3.5, 4, 'two')] }; // silence: frames 63 to 102
  const sources = [
    { id: 'talk', transcript: talk },
    { id: 'other', transcript: other },
  ];
  const voice2: TrackDef = { id: 'voice2', label: 'Voice 2', kind: 'audio', gain: 1, voice: true };
  const tracks = [...DEFAULT_TRACKS, voice2];
  const clip = (id: string, track: string, assetId: string): Clip => ({
    id,
    assetId,
    track,
    start: 0,
    duration: 150,
    offset: 0,
  });
  const found = (clips: Clip[], muted: string[] = []) =>
    voiceCuts(clips, tracks, muted, [], sources).map((c) => [c.start, c.end, ...c.reasons]);

  it('suggests a voice clip its own cuts, and nothing from a muted or non-voice track', () => {
    expect(found([clip('a', 'voice', 'talk')])).toEqual([[33, 87, 'silence']]);
    expect(found([clip('a', 'voice', 'talk')], ['voice'])).toEqual([]);
    expect(found([clip('a', 'audio', 'talk')])).toEqual([]);
  });

  it('merges the same cut from two voice tracks into one', () => {
    expect(found([clip('a', 'voice', 'talk'), clip('b', 'voice2', 'talk')])).toEqual([
      [33, 87, 'silence'],
    ]);
  });

  it('suggests only where every voice clip over a frame is quiet, never over speech', () => {
    // Frames 33 to 63 are quiet in the first clip but the second is speaking; 87 on is the reverse.
    expect(found([clip('a', 'voice', 'talk'), clip('b', 'voice2', 'other')])).toEqual([
      [63, 87, 'silence'],
    ]);
  });

  it('blocks the whole span of an audible voice clip with no transcript, as possible speech', () => {
    const clips = [clip('a', 'voice', 'talk'), clip('c', 'voice2', 'untranscribed')];
    expect(found(clips)).toEqual([]);
    // A shorter one blocks only what it covers, and a muted one nothing.
    const part = { ...clips[1], start: 60, duration: 30 };
    expect(found([clips[0], part])).toEqual([[33, 60, 'silence']]);
    expect(found(clips, ['voice2'])).toEqual([[33, 87, 'silence']]);
  });

  it('blocks a transcribed clip only where it speaks, not past where its speech ends', () => {
    const short = { id: 'short', transcript: { segments: [seg(0, 0.5, 'hi')] } };
    const clips = [clip('a', 'voice', 'talk'), clip('b', 'voice2', 'short')];
    const cuts = voiceCuts(clips, tracks, [], [], [...sources, short]);
    expect(cuts.map((c) => [c.start, c.end, ...c.reasons])).toEqual([[33, 87, 'silence']]);
    // Its own speech still blocks, padding included: 0 to 0.5 s and 0.1 s of margin is frame 18.
    const late = { id: 'late', transcript: { segments: [seg(1.5, 2, 'hi')] } };
    const over = voiceCuts(
      [clips[0], clip('b', 'voice2', 'late')],
      tracks,
      [],
      [],
      [...sources, late],
    );
    expect(over.map((c) => [c.start, c.end])).toEqual([
      [33, 42],
      [63, 87],
    ]);
  });

  it('does not block on another clip filler, which is a cut itself', () => {
    const filler = { id: 'f', transcript: { segments: [seg(0, 1, 'hi'), seg(1.5, 2, 'um')] } };
    const clips = [clip('a', 'voice', 'talk'), clip('b', 'voice2', 'f')];
    const cuts = voiceCuts(clips, tracks, [], [], [...sources, filler]);
    expect(cuts.map((c) => [c.start, c.end, ...c.reasons])).toEqual([
      [33, 87, 'filler', 'silence'],
    ]);
  });

  it('blocks only inside the span of the clip that speaks, not where its source maps outside', () => {
    const where = (f: Partial<Clip>, from: number, to: number) => {
      const source = { id: 'x', transcript: { segments: [seg(from, to, 'hi')] } };
      const clips = [clip('a', 'voice', 'talk'), { ...clip('b', 'voice2', 'x'), ...f }];
      return voiceCuts(clips, tracks, [], [], [...sources, source]).map((c) => [c.start, c.end]);
    };
    // Speech after the clip's retained source maps past its end, over the cut: not blocked.
    expect(where({ start: 0, duration: 30, offset: 60 }, 3.5, 4)).toEqual([[33, 87]]);
    // Speech from before its start maps before it: only the part inside it blocks.
    expect(where({ start: 40, duration: 30, offset: 60 }, 1.5, 2.5)).toEqual([
      [33, 40],
      [58, 87],
    ]);
  });

  it('blocks nothing for speech outside the source a clip retains, past its out point or before it', () => {
    const only = (fields: Partial<Clip>, from: number, to: number) => {
      const source = { id: 'x', transcript: { segments: [seg(from, to, 'hi')] } };
      const clips = [clip('a', 'voice', 'talk'), { ...clip('b', 'voice2', 'x'), ...fields }];
      return voiceCuts(clips, tracks, [], [], [...sources, source]).map((c) => [c.start, c.end]);
    };
    // 4x, out point at source frame 38: a word padded to start at frame 39 is never played.
    const trimmed = { start: 45, duration: 10, speed: 4, offset: 0, sourceEnd: 38 };
    expect(only(trimmed, 1.4, 2)).toEqual([[33, 87]]);
    // A word that starts inside the retained source still blocks, so the out point is not ignored.
    expect(only(trimmed, 1.2, 2)).not.toEqual([[33, 87]]);
    // 4x, out point at source frame 41: the clip ends at timeline 55, though 41 / 4 + 45 rounds up
    // to 56, so the frame after the clip is not protected.
    const long = { ...trimmed, sourceEnd: 41 };
    expect(only(long, 1.2, 2)).toEqual([
      [33, 53],
      [55, 87],
    ]);
    // Speech that ends exactly where the retained source begins maps to an empty span at 75.
    expect(only({ start: 75, duration: 30, offset: 60 }, 1, 1.9)).toEqual([[33, 87]]);
  });

  it('does not let a clip on a non-voice track block, transcribed or not', () => {
    expect(found([clip('a', 'voice', 'talk'), clip('m', 'music', 'untranscribed')])).toEqual([
      [33, 87, 'silence'],
    ]);
  });

  it('is empty without a transcript', () => {
    expect(voiceCuts([clip('a', 'voice', 'talk')], tracks, [], [], [{ id: 'talk' }])).toEqual([]);
  });
});

describe('suggestedCuts', () => {
  const clips: Clip[] = [
    { id: 'a', assetId: 'talk', track: 'voice', start: 0, duration: 150, offset: 0 },
  ];
  const run = (sources: Parameters<typeof suggestedCuts>[4]) =>
    suggestedCuts(clips, DEFAULT_TRACKS, [], [], sources);

  it('says why the list is empty: untranscribed, or a transcript it cannot read', () => {
    expect(run([{ id: 'talk' }])).toEqual({ cuts: [], state: 'untranscribed' });
    expect(
      run([{ id: 'talk', transcript: { segments: [{ start: 3, end: 1, text: 'x' }] } }]),
    ).toEqual({
      cuts: [],
      state: 'unreadable',
    });
  });

  it('is not unreadable because of a malformed transcript on an unused source', () => {
    const bad = { id: 'unused', transcript: { segments: [{ start: 3, end: 1, text: 'x' }] } };
    const talk = { segments: [seg(0, 1, 'hello'), seg(3, 4, 'world')] };
    expect(run([{ id: 'talk', transcript: talk }, bad]).state).toBe('ready');
  });

  it('is ready with its cuts, or ready and empty for a transcript with nothing to cut', () => {
    const talk = { segments: [seg(0, 1, 'hello'), seg(3, 4, 'world')] };
    expect(run([{ id: 'talk', transcript: talk }])).toEqual({
      cuts: [{ start: 33, end: 87, reasons: ['silence'] }],
      state: 'ready',
    });
    expect(run([{ id: 'talk', transcript: { segments: [seg(0, 4, 'hello')] } }])).toEqual({
      cuts: [],
      state: 'ready',
    });
  });
});
