import { describe, expect, it } from 'vitest';
import {
  CAPTION_MIN_FRAMES,
  captionAt,
  captionCues,
  followClips,
  mergeCaptions,
  moveCaption,
  renameSpeaker,
  replaceRange,
  resizeCaption,
  setCaptionSpeaker,
  setCaptionText,
  speakerNames,
  splitCaption,
  splitCaptionAt,
} from './captions';
import { buildCaptions, toSrt, toVtt, voiceUses, type Draft } from './subtitles';
import { MAX_SPEAKER, MAX_TEXT, parseCaptions, type Caption } from './subtitle-style';
import {
  DEFAULT_TRACKS,
  MAX_FRAMES,
  clipPiece,
  insertClip,
  retimeClips,
  overwrite,
  splitClip,
  trimClip,
  type Clip,
} from './timeline-model';

const cap = (
  id: string,
  start: number,
  duration: number,
  text = 'one two',
  over: Partial<Caption> = {},
): Caption => ({ id, start, duration, text, ...over });
const span = (c: Caption) => [c.id, c.start, c.start + c.duration, c.text];
const spans = (items: Caption[]) => items.map(span);

describe('captionAt and captionCues', () => {
  const items = [cap('a', 10, 10, 'a'), cap('b', 20, 10, 'b'), cap('c', 40, 10, 'c')];

  it('finds the caption holding a frame, the end being exclusive', () => {
    expect(captionAt(items, 10)?.id).toBe('a');
    expect(captionAt(items, 19)?.id).toBe('a');
    expect(captionAt(items, 20)?.id).toBe('b');
    expect(captionAt(items, 49)?.id).toBe('c');
  });

  it('finds nothing before, after or between captions', () => {
    for (const frame of [0, 9, 30, 39, 50, 99]) expect(captionAt(items, frame)).toBeUndefined();
  });

  it('lists the cues in time order whatever the order of the captions', () => {
    const late = [cap('c', 40, 10, 'c'), cap('a', 10, 10, 'a'), cap('b', 20, 10, 'b')];
    expect(captionCues(late, false).map((cue) => cue.text)).toEqual(['a', 'b', 'c']);
  });

  it('turns captions into cues, with the speaker in the text only when asked', () => {
    const named = [cap('a', 0, 30, 'hi\nthere', { speaker: 'Ann' }), cap('b', 30, 30, 'yo')];
    expect(captionCues(named, false)).toEqual([
      { start: 0, end: 30, text: 'hi\nthere' },
      { start: 30, end: 60, text: 'yo' },
    ]);
    expect(captionCues(named, true).map((cue) => cue.text)).toEqual(['Ann: hi\nthere', 'yo']);
  });

  it('feeds the SRT and VTT writers, in time order, frame exact', () => {
    const late = [cap('b', 30, 30, 'yo'), cap('a', 0, 30, 'hi\nthere', { speaker: 'Ann' })];
    expect(toSrt(captionCues(late, true))).toBe(
      '1\n00:00:00,000 --> 00:00:01,000\nAnn: hi\nthere\n\n2\n00:00:01,000 --> 00:00:02,000\nyo\n\n',
    );
    expect(toVtt(captionCues(late, false))).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nhi\nthere\n\n00:00:01.000 --> 00:00:02.000\nyo\n\n',
    );
  });
});

describe('splitCaption', () => {
  it('cuts the time at the frame and the text at the word boundary nearest it', () => {
    const items = [cap('a', 100, 60, 'one two three four')];
    // 'one two' is 6 of 15 characters (0.4); 'one' 3 (0.2); 'one two three' 11 (0.73).
    const at = (frame: number) => spans(splitCaption(items, 'a', frame, 'b'));
    expect(at(124)).toEqual([
      ['a', 100, 124, 'one two'],
      ['b', 124, 160, 'three four'],
    ]);
    expect(at(112)[0]).toEqual(['a', 100, 112, 'one']);
    expect(at(150)[0]).toEqual(['a', 100, 150, 'one two three']);
  });

  it('takes the earlier boundary on a tie, keeps rows and gives the right half the new ID', () => {
    const items = [cap('a', 0, 60, 'ab\ncd', { speaker: 'Ann', clipId: 'v' })];
    const [left, right] = splitCaption(items, 'a', 30, 'b');
    expect(left).toEqual({ ...items[0], duration: 30, text: 'ab' });
    expect(right).toEqual({ ...items[0], id: 'b', start: 30, duration: 30, text: 'cd' });
    expect(splitCaption([cap('a', 0, 60, 'a\nb c')], 'a', 40, 'b')[0].text).toBe('a\nb');
    // Halfway between the first and second boundary of four equal words: the earlier wins.
    expect(splitCaption([cap('a', 0, 80, 'a b c d')], 'a', 30, 'b')[0].text).toBe('a');
  });

  it('refuses a new ID the parser would refuse, or one already used, however short', () => {
    const items = [cap('a', 0, 60, 'one two'), cap('b', 60, 10)];
    for (const id of ['', '  ', ' bad ', 'two\nlines', 'b', 'a'])
      expect(() => splitCaption(items, 'a', 30, id)).toThrow(RangeError);
  });

  it('takes any length of new ID, as a clip ID has no limit', () => {
    const items = [cap('a', 0, 60, 'one two')];
    const long = 'x'.repeat(5000);
    const split = splitCaption(items, 'a', 30, long);
    expect(split).toHaveLength(2);
    expect(parseCaptions({ items: split }).items).toHaveLength(2);
  });

  it('is no change when the frame is not inside, or there is only one word', () => {
    const items = [cap('a', 100, 60), cap('w', 200, 60, 'word')];
    for (const frame of [99, 100, 160, 300])
      expect(splitCaption(items, 'a', frame, 'x')).toBe(items);
    expect(splitCaption(items, 'w', 230, 'x')).toBe(items);
    expect(splitCaption(items, 'zz', 130, 'x')).toBe(items);
  });
});

describe('splitCaptionAt', () => {
  it('names the right half <id>-<frame>, then .2 and .3 while that is taken', () => {
    const items = [
      cap('a', 0, 60, 'one two three four'),
      cap('a-30', 60, 10),
      cap('a-30.2', 70, 10),
    ];
    const ids = splitCaptionAt(items, 'a', 30).map((item) => item.id);
    expect(ids).toEqual(['a', 'a-30.3', 'a-30', 'a-30.2']);
    expect(splitCaptionAt([items[0]], 'a', 30).map((item) => item.id)).toEqual(['a', 'a-30']);
  });

  it('is no change where splitCaption is none', () => {
    const items = [cap('w', 0, 60, 'word')];
    expect(splitCaptionAt(items, 'w', 30)).toBe(items);
    expect(splitCaptionAt(items, 'w', 60)).toBe(items);
  });
});

describe('mergeCaptions', () => {
  it('joins a caption and the next one over the gap, keeping the first speaker and link', () => {
    const items = [
      cap('a', 0, 30, 'one', { speaker: 'Ann', clipId: 'v' }),
      cap('b', 40, 20, 'two', { speaker: 'Bo', clipId: 'w' }),
      cap('c', 90, 10, 'three'),
    ];
    expect(mergeCaptions(items, 'a')).toEqual([
      { id: 'a', start: 0, duration: 60, text: 'one\ntwo', speaker: 'Ann', clipId: 'v' },
      items[2],
    ]);
    expect(mergeCaptions(items, 'b')[1]).toEqual({
      id: 'b',
      start: 40,
      duration: 60,
      text: 'two\nthree',
      speaker: 'Bo',
      clipId: 'w',
    });
  });

  it('takes the second speaker when the first has none', () => {
    const items = [cap('a', 0, 30, 'one'), cap('b', 30, 30, 'two', { speaker: 'Bo' })];
    expect(mergeCaptions(items, 'a')[0].speaker).toBe('Bo');
  });

  it('is no change for the last caption or one that is not there, and refuses too much text', () => {
    const items = [cap('a', 0, 30, 'one'), cap('b', 30, 30, 'two')];
    expect(mergeCaptions(items, 'b')).toBe(items);
    expect(mergeCaptions(items, 'zz')).toBe(items);
    const big = [cap('a', 0, 30, 'x'.repeat(MAX_TEXT - 1)), cap('b', 30, 30, 'y')];
    expect(() => mergeCaptions(big, 'a')).toThrow(/text/);
  });
});

describe('setCaptionText', () => {
  const items = [cap('a', 0, 30, 'one'), cap('b', 30, 30, 'two')];

  it('sets cleaned, multi-line text and changes nothing else', () => {
    expect(setCaptionText(items, 'a', '  dos \n\n  más  ')).toEqual([
      { ...items[0], text: 'dos\nmás' },
      items[1],
    ]);
    expect(items[0].text).toBe('one');
  });

  it('is no change when the text already is that', () => {
    expect(setCaptionText(items, 'a', ' one ')).toBe(items);
  });

  it('refuses empty or over-long text, and a caption that is not there', () => {
    expect(() => setCaptionText(items, 'a', ' \n ')).toThrow(/text/);
    expect(() => setCaptionText(items, 'a', 'x'.repeat(MAX_TEXT + 1))).toThrow(/text/);
    expect(setCaptionText(items, 'a', 'x'.repeat(MAX_TEXT))[0].text).toHaveLength(MAX_TEXT);
    expect(() => setCaptionText(items, 'zz', 'x')).toThrow(/caption/);
  });
});

describe('setCaptionSpeaker', () => {
  const items = [cap('a', 0, 30, 'one', { speaker: 'Ann' }), cap('b', 30, 30, 'two')];

  it('sets a trimmed one-line name, and clears it with a blank one', () => {
    expect(setCaptionSpeaker(items, 'b', '  Bo \n ')[1].speaker).toBe('Bo');
    expect(setCaptionSpeaker(items, 'a', '  ')[0]).toStrictEqual({
      id: 'a',
      start: 0,
      duration: 30,
      text: 'one',
    });
  });

  it('is no change when the name already is that, or there is none to clear', () => {
    expect(setCaptionSpeaker(items, 'a', ' Ann ')).toBe(items);
    expect(setCaptionSpeaker(items, 'b', '')).toBe(items);
  });

  it('refuses a name over the limit, and a caption that is not there', () => {
    expect(() => setCaptionSpeaker(items, 'a', 'x'.repeat(MAX_SPEAKER + 1))).toThrow(/speaker/);
    expect(setCaptionSpeaker(items, 'a', 'x'.repeat(MAX_SPEAKER))[0].speaker).toHaveLength(
      MAX_SPEAKER,
    );
    expect(() => setCaptionSpeaker(items, 'zz', 'Bo')).toThrow(/caption/);
  });
});

describe('renameSpeaker and speakerNames', () => {
  const items = [
    cap('a', 0, 10, 'a', { speaker: 'Ann' }),
    cap('b', 10, 10, 'b', { speaker: 'Bo' }),
    cap('c', 20, 10, 'c', { speaker: 'Ann' }),
    cap('d', 30, 10, 'd'),
  ];

  it('renames every caption with that name, and no other', () => {
    expect(renameSpeaker(items, 'Ann', ' Annie ').map((c) => c.speaker)).toEqual([
      'Annie',
      'Bo',
      'Annie',
      undefined,
    ]);
  });

  it('merges into a name that exists, and clears the name with a blank one', () => {
    expect(renameSpeaker(items, 'Ann', 'Bo').map((c) => c.speaker)).toEqual([
      'Bo',
      'Bo',
      'Bo',
      undefined,
    ]);
    const cleared = renameSpeaker(items, 'Ann', '  ');
    expect(cleared[0]).toStrictEqual({ id: 'a', start: 0, duration: 10, text: 'a' });
    expect(cleared[1].speaker).toBe('Bo');
  });

  it('is no change, the same list, when no one has the name or it stays the same', () => {
    expect(renameSpeaker(items, 'Zed', 'Q')).toBe(items);
    expect(renameSpeaker(items, 'Ann', ' Ann ')).toBe(items);
  });

  it('refuses a name over the limit, and does not change its input', () => {
    const snapshot = structuredClone(items);
    expect(() => renameSpeaker(items, 'Ann', 'x'.repeat(MAX_SPEAKER + 1))).toThrow(/speaker/);
    renameSpeaker(items, 'Ann', 'Annie');
    expect(items).toStrictEqual(snapshot);
  });

  it('lists the names in use once each, in order of first use', () => {
    expect(speakerNames(items)).toEqual(['Ann', 'Bo']);
    expect(speakerNames([])).toEqual([]);
  });
});

describe('moveCaption and resizeCaption', () => {
  const items = [cap('a', 0, 30, 'a'), cap('b', 100, 30, 'b'), cap('c', 200, 30, 'c')];

  it('keeps the captions in time order when one is moved past another', () => {
    const two = [cap('a', 0, 10, 'a'), cap('b', 20, 10, 'b')];
    const moved = moveCaption(two, 'a', 40, 100);
    expect(moved.map((c) => [c.id, c.start])).toEqual([
      ['b', 20],
      ['a', 40],
    ]);
    expect(parseCaptions({ items: moved }).items).toHaveLength(2);
    expect(mergeCaptions(moved, 'b')).toHaveLength(1);
    expect(moveCaption(two, 'missing', 5, 100)).toBe(two);
  });

  it('keeps a one-frame caption on the last frame at one frame when its right edge is dragged', () => {
    const last = [cap('a', MAX_FRAMES - 1, 1, 'a')];
    for (const frame of [MAX_FRAMES - 1, MAX_FRAMES, MAX_FRAMES + 500]) {
      const grown = resizeCaption(last, 'a', 'right', frame, MAX_FRAMES + 500);
      expect(grown.map((c) => [c.start, c.duration])).toEqual([[MAX_FRAMES - 1, 1]]);
      expect(parseCaptions({ items: grown }).items).toHaveLength(1);
    }
    const near = [cap('a', MAX_FRAMES - 3, 3, 'a')]; // → the minimum of 6 would pass the end
    const grown = resizeCaption(near, 'a', 'right', MAX_FRAMES + 99, MAX_FRAMES);
    expect(grown.map((c) => c.start + c.duration)).toEqual([MAX_FRAMES]);
    const left = resizeCaption(last, 'a', 'left', MAX_FRAMES - 100, MAX_FRAMES);
    expect(left.map((c) => [c.start, c.duration])).toEqual([[MAX_FRAMES - 100, 100]]);
  });

  it('never moves or resizes a caption past 24 hours', () => {
    const end = [cap('a', MAX_FRAMES - 40, 30, 'a')];
    expect(moveCaption(end, 'a', MAX_FRAMES + 99, MAX_FRAMES + 500)[0].start).toBe(MAX_FRAMES - 30);
    const grown = resizeCaption(end, 'a', 'right', MAX_FRAMES + 99, MAX_FRAMES + 500)[0];
    expect(grown.start + grown.duration).toBe(MAX_FRAMES);
  });

  it('moves over a neighbour, trimming it, and holds at the ends', () => {
    expect(spans(moveCaption(items, 'b', 190, 300))).toEqual([
      ['a', 0, 30, 'a'],
      ['b', 190, 220, 'b'],
      ['c', 220, 230, 'c'],
    ]);
    expect(moveCaption(items, 'b', -50, 300)[0].id).toBe('b');
    expect(moveCaption(items, 'b', 999, 300).find((c) => c.id === 'b')?.start).toBe(270);
  });

  it('drops a neighbour remnant under the minimum and resizes either edge to it', () => {
    expect(CAPTION_MIN_FRAMES).toBe(6);
    const near = moveCaption(items, 'b', 195, 300); // → c keeps 5 frames, under the minimum
    expect(near.map((c) => c.id)).toEqual(['a', 'b']);
    expect(resizeCaption(items, 'b', 'right', 100, 300)[1]).toMatchObject({ duration: 6 });
    expect(resizeCaption(items, 'b', 'left', 999, 300)[1]).toMatchObject({
      start: 124,
      duration: 6,
    });
  });
});

// A clip of voice at `start` showing source frames from `offset`.
const clip = (id: string, start: number, duration: number, over: Partial<Clip> = {}): Clip => ({
  id,
  assetId: 'a',
  track: 'voice',
  start,
  duration,
  offset: 0,
  ...over,
});

describe('followClips', () => {
  const v = clip('v', 100, 90); // → timeline 100 to 190, source 0 to 90
  const linked = (id: string, start: number, duration: number, text = 'a b c d') =>
    cap(id, start, duration, text, { clipId: 'v' });

  it('shifts a caption with its clip when the clip moves, and ripples every later clip', () => {
    const w = clip('w', 300, 60);
    const items = [linked('a', 110, 30), cap('w1', 310, 20, 'x', { clipId: 'w' })];
    const moved = followClips(
      items,
      [v, w],
      [
        { ...v, start: 150 },
        { ...w, start: 350 },
      ],
    );
    expect(spans(moved)).toEqual([
      ['a', 160, 190, 'a b c d'],
      ['w1', 360, 380, 'x'],
    ]);
  });

  it('leaves captions alone when their clip did not change, a hand-moved one included', () => {
    const items = [linked('a', 110, 30), linked('far', 500, 20), cap('own', 120, 10)];
    const other = clip('o', 400, 50);
    expect(followClips(items, [v, other], [v, { ...other, start: 450 }])).toEqual(items);
    expect(followClips(items, [v], [v])).toEqual(items);
  });

  it('keeps a hand-moved caption linked, and it follows from where it is', () => {
    const items = [linked('far', 500, 20)];
    expect(spans(followClips(items, [v], [{ ...v, start: 150 }]))).toEqual([
      ['far', 550, 570, 'a b c d'],
    ]);
  });

  it('does not move a caption on a left trim, which moves the clip start and offset together', () => {
    const trimmed = { ...v, start: 130, offset: 30, duration: 60 };
    const items = [linked('a', 140, 30)];
    expect(followClips(items, [v], [trimmed])).toEqual(items);
  });

  it('cuts a caption to what a left trim keeps, the text in proportion, and drops one left empty', () => {
    const trimmed = { ...v, start: 130, offset: 30, duration: 60 };
    const items = [linked('a', 110, 50), linked('gone', 100, 20, 'x y')];
    // 'a' loses its first 20 of 50 frames: 'a b' (middles 0.125, 0.375) go, 'c d' stay.
    expect(spans(followClips(items, [v], [trimmed]))).toEqual([['a', 130, 160, 'c d']]);
  });

  it('cuts a caption to what a right trim keeps', () => {
    const trimmed = { ...v, duration: 40 }; // → timeline 100 to 140
    const items = [
      linked('a', 120, 40),
      linked('gone', 150, 20, 'x y'),
      linked('in', 100, 20, 'z'),
    ];
    expect(spans(followClips(items, [v], [trimmed]))).toEqual([
      ['in', 100, 120, 'z'],
      ['a', 120, 140, 'a b'],
    ]);
  });

  it('keeps a caption whole when a trim widens the clip', () => {
    const items = [linked('a', 110, 30)];
    expect(followClips(items, [v], [{ ...v, duration: 120 }])).toEqual(items);
    expect(followClips(items, [v], [{ ...v, start: 80, offset: 0, duration: 110 }])).toEqual([
      { ...items[0], start: 90 },
    ]);
  });

  it('moves a trimmed clip and cuts the caption in the same step', () => {
    const both = { ...v, start: 200, offset: 30, duration: 60 }; // → key 170, kept source 30 to 90
    const items = [linked('a', 110, 50)];
    expect(spans(followClips(items, [v], [both]))).toEqual([['a', 200, 230, 'c d']]);
  });

  it('splits a caption between the halves of a split clip', () => {
    const items = [linked('a', 130, 20, 'one two'), linked('z', 100, 10, 'p')];
    const after = splitClip([v], 'v', 140);
    const result = followClips(items, [v], after);
    expect(result.map((c) => [...span(c), c.clipId])).toEqual([
      ['z', 100, 110, 'p', 'v'],
      ['a', 130, 140, 'one', 'v'],
      ['a-140', 140, 150, 'two', 'v-140'],
    ]);
    // Together they cover what the one caption did.
    expect(result.filter((c) => c.id !== 'z').reduce((n, c) => n + c.duration, 0)).toBe(20);
  });

  it('keeps a caption that sits wholly in one half with that half', () => {
    const after = splitClip([v], 'v', 140);
    const result = followClips(
      [linked('a', 150, 20, 'x y'), linked('b', 105, 20, 'q')],
      [v],
      after,
    );
    expect(result.map((c) => [c.id, c.clipId, c.start])).toEqual([
      ['b', 'v', 105],
      ['a', 'v-140', 150],
    ]);
  });

  it('keeps following through a repeated split, the right half moving with a ripple', () => {
    const first = splitClip([v], 'v', 140);
    const items = followClips([linked('a', 110, 60, 'a b c d e f')], [v], first);
    expect(items.map((c) => [c.id, c.clipId, c.start, c.duration])).toEqual([
      ['a', 'v', 110, 30],
      ['a-140', 'v-140', 140, 30],
    ]);
    const second = splitClip(first, 'v', 120);
    const again = followClips(items, first, second);
    expect(again.map((c) => [c.id, c.clipId, c.start, c.duration])).toEqual([
      ['a', 'v', 110, 10],
      ['a-120', 'v-120', 120, 20],
      ['a-140', 'v-140', 140, 30],
    ]);
    // A ripple insert of 50 frames at 130 pushes the later halves out by 50.
    const rippled = second.map((c) => (c.start >= 130 ? { ...c, start: c.start + 50 } : c));
    const ripple = followClips(again, second, rippled);
    expect(ripple.find((c) => c.id === 'a-140')?.start).toBe(190);
    expect(ripple.find((c) => c.id === 'a')?.start).toBe(110);
  });

  it('follows the remnants an overwrite leaves, and drops the part under the new clip', () => {
    const placed = clip('x', 120, 20, { assetId: 'b', offset: 25 }); // → shows source 25 to 45
    const after = overwrite([v], placed, (c) => c.track === 'voice', 1, clipPiece);
    const right = after.find((c) => c.id !== 'v' && c.id !== 'x')!;
    expect(right).toMatchObject({ start: 140, offset: 40, originId: 'v' });
    const items = [
      linked('under', 125, 10, 'u'),
      linked('over', 150, 20, 'a b'),
      linked('t', 100, 10, 'h'),
    ];
    const result = followClips(items, [v], after);
    expect(result.map((c) => [c.id, c.clipId, c.start, c.duration])).toEqual([
      ['t', 'v', 100, 10],
      ['over', right.id, 150, 20],
    ]);
  });

  it('moves the part that goes to the right half of a split with the ripple of an insert', () => {
    const inserted = clip('i', 0, 50, { assetId: 'b' });
    const after = insertClip([v], inserted, 140); // → v 100 to 140, i 140 to 190, right half 190 to 240
    const right = after.find((c) => c.originId === 'v' && c.id !== 'v')!;
    expect(right.start).toBe(190);
    const result = followClips([linked('a', 130, 20, 'one two')], [v], after);
    expect(result.map((c) => [c.id, c.clipId, c.start, c.duration, c.text])).toEqual([
      ['a', 'v', 130, 10, 'one'],
      ['a-140', right.id, 190, 10, 'two'],
    ]);
  });

  it('follows a slip, where the clip keeps its place and shows other footage', () => {
    const items = [linked('a', 110, 30)];
    expect(spans(followClips(items, [v], [{ ...v, offset: 10 }]))).toEqual([
      ['a', 100, 130, 'a b c d'],
    ]);
  });

  it('keeps the largest piece of a caption cut at both ends by a trim, the text in proportion', () => {
    // The caption reaches 10 frames past the clip on each side; the clip is trimmed to 130 to 160.
    const wide = linked('h', 90, 110, 'a b c d e f g h i j');
    const trimmed = { ...v, start: 130, offset: 30, duration: 30 };
    expect(spans(followClips([wide], [v], [trimmed]))).toEqual([['h', 130, 160, 'e f']]);
  });

  it('gives a re-homed caption an ID no other caption has', () => {
    const items = [linked('a', 130, 20, 'one two'), cap('a-140', 400, 10, 'z')];
    const result = followClips(items, [v], splitClip([v], 'v', 140));
    expect(result.map((c) => c.id)).toEqual(['a', 'a-140.2', 'a-140']);
  });

  it('keeps a remnant ID clear of a caption that moves in later, and splits the text with it', () => {
    // A moving 'x' lands inside the still caption 'a', whose right remnant would be named a-20,
    // the ID another moving caption already has.
    const items = [
      cap('a', 0, 40, 'a b c d e f g h'),
      linked('x', 100, 10, 'x'),
      linked('a-20', 120, 10, 'y'),
    ];
    const result = followClips(items, [v], [{ ...v, start: 10 }]);
    expect(spans(result)).toEqual([
      ['a', 0, 10, 'a b'],
      ['x', 10, 20, 'x'],
      ['a-20.2', 20, 30, 'e f'],
      ['a-20', 30, 40, 'y'],
    ]);
    expect(new Set(result.map((c) => c.id)).size).toBe(result.length);
  });

  it('leaves footage that was trimmed away alone when a same-origin clip already exists', () => {
    // 'l' and 'r' came from one clip. 'r' loses its first 20 frames to a left trim while 'l' is
    // extended over that same footage: 'l' is not new, so it takes nothing.
    const l = clip('l', 100, 40, { originId: 'o' });
    const r = clip('r', 300, 50, { originId: 'o', offset: 40 });
    const items = [cap('x', 300, 50, 'a b c d', { clipId: 'r' })];
    const after = [
      { ...l, duration: 60 },
      { ...r, start: 320, offset: 60, duration: 30 },
    ];
    expect(spans(followClips(items, [l, r], after))).toEqual([['x', 320, 350, 'c d']]);
  });

  it('names a split-off caption the way a clip split is named, without cutting a long ID', () => {
    const long = 'q'.repeat(300);
    const items = [linked(long, 110, 60, 'a b c d e f')];
    const first = splitClip([v], 'v', 140);
    const once = followClips(items, [v], first);
    expect(once.map((c) => c.id)).toEqual([long, `${long}-140`]);
    const again = followClips(once, first, splitClip(first, 'v-140', 160));
    expect(again.length).toBeGreaterThan(2);
    for (const found of [once, again]) {
      expect(new Set(found.map((c) => c.id)).size).toBe(found.length);
      expect(found.every((c) => c.id.startsWith(long))).toBe(true);
      expect(parseCaptions({ items: found }).items).toHaveLength(found.length);
    }
  });

  it('links captions through 600 right splits, whose clip IDs pass 2000 characters', () => {
    // Each split names the right half `${id}-${frame}`, so the clip ID, and the caption IDs
    // split off with it, grow without a limit; the clip parser has none, so a caption must not.
    let clips: Clip[] = [clip('v', 0, 1500)];
    const words = Array.from({ length: 700 }, (_, i) => `w${i}`).join(' ');
    let items = [cap('a', 0, 1500, words, { clipId: 'v' })];
    let right = 'v';
    for (let i = 1; i <= 600; i++) {
      const after = splitClip(clips, right, i * 2);
      right = after.find((c) => c.start === i * 2)!.id;
      items = followClips(items, clips, after);
      clips = after;
    }
    const linkedIds = items.map((c) => c.clipId ?? '');
    expect(Math.max(...linkedIds.map((id) => id.length))).toBeGreaterThan(2000);
    expect(Math.max(...items.map((c) => c.id.length))).toBeGreaterThan(200);
    expect(parseCaptions({ items }).items).toHaveLength(items.length);
    expect(new Set(items.map((c) => c.id)).size).toBe(items.length);
    expect(
      items
        .map((c) => c.text)
        .join(' ')
        .split(' ').length,
    ).toBeLessThanOrEqual(700);
  });

  it('splits the text of a stationary caption with a 200 character ID that a moved one lands in', () => {
    const long = 'q'.repeat(200);
    const items = [cap(long, 0, 40, 'a b c d e f g h'), linked('x', 100, 10, 'x')];
    const result = followClips(items, [v], [{ ...v, start: 10 }]);
    expect(result.map((c) => [c.id.length, c.start, c.start + c.duration, c.text])).toEqual([
      [200, 0, 10, 'a b'],
      [1, 10, 20, 'x'],
      [`${long}-20`.length, 20, 40, 'e f g h'],
    ]);
    expect(parseCaptions({ items: result }).items).toHaveLength(3);
  });

  it('never carries a caption past 24 hours', () => {
    const items = [linked('a', 110, 30, 'a b c d')];
    const result = followClips(items, [v], [{ ...v, start: MAX_FRAMES - 20 }]);
    expect(spans(result)).toEqual([['a', MAX_FRAMES - 10, MAX_FRAMES, 'a']]);
  });

  it('takes the captions of a deleted clip with it, in the same step', () => {
    const w = clip('w', 300, 60);
    const items = [
      linked('a', 110, 30),
      cap('w1', 310, 20, 'x', { clipId: 'w' }),
      cap('own', 120, 10),
    ];
    expect(spans(followClips(items, [v, w], [w]))).toEqual([
      ['own', 120, 130, 'one two'],
      ['w1', 310, 330, 'x'],
    ]);
  });

  it('leaves a caption with no link, or a link to a clip that was never there, alone', () => {
    const items = [cap('own', 110, 30), cap('stale', 140, 10, 'x', { clipId: 'nowhere' })];
    expect(followClips(items, [v], [{ ...v, start: 150 }])).toEqual(items);
  });

  it('puts a moved caption over a neighbour it lands on, trimming it', () => {
    const w = clip('w', 300, 60);
    const items = [linked('a', 110, 30), cap('u', 300, 40, 'u')]; // 'u' is unlinked, 300 to 340
    const result = followClips(items, [v, w], [{ ...v, start: 280 }, w]);
    expect(spans(result)).toEqual([
      ['a', 290, 320, 'a b c d'],
      ['u', 320, 340, 'u'],
    ]);
  });

  it('never leaves a caption before frame 0, cutting the text to what is left', () => {
    // A hand-moved caption at 60 to 200: the clip moving to 0 shifts it 100 frames earlier.
    const result = followClips([linked('h', 60, 140, 'a b c d')], [v], [{ ...v, start: 0 }]);
    expect(spans(result)).toEqual([['h', 0, 100, 'b c d']]);
  });

  it('is empty for no captions, and leaves its inputs alone', () => {
    expect(followClips([], [v], [{ ...v, start: 5 }])).toEqual([]);
    const items = [linked('a', 130, 20, 'one two')];
    const snapshot = structuredClone({ items, v });
    followClips(items, [v], splitClip([v], 'v', 140));
    expect(structuredClone({ items, v })).toEqual(snapshot);
  });
});

describe('replaceRange', () => {
  const ids = () => {
    let n = 0;
    return () => `n${++n}`;
  };
  const built = (start: number, duration: number, text: string) => ({
    start,
    duration,
    text,
    clipId: 'v',
  });

  it('removes the captions inside the range and adds the built ones, in time order', () => {
    const existing = [cap('a', 0, 20, 'a'), cap('b', 100, 20, 'b'), cap('c', 300, 20, 'c')];
    const result = replaceRange(
      existing,
      [built(110, 10, 'new'), built(200, 30, 'two')],
      { start: 50, end: 250 },
      ids(),
    );
    expect(result.map((c) => [c.id, c.start, c.duration, c.text, c.clipId])).toEqual([
      ['a', 0, 20, 'a', undefined],
      ['n1', 110, 10, 'new', 'v'],
      ['n2', 200, 30, 'two', 'v'],
      ['c', 300, 20, 'c', undefined],
    ]);
  });

  it('leaves captions that only touch the range as they are, and spends no ID on them', () => {
    const existing = [cap('a', 80, 20, 'a'), cap('b', 200, 20, 'b')]; // → touching both edges
    const result = replaceRange(existing, [built(110, 10, 'new')], { start: 100, end: 200 }, ids());
    expect(result.map((c) => c.id)).toEqual(['a', 'n1', 'b']);
    expect(result[0]).toBe(existing[0]);
    expect(result[2]).toBe(existing[1]);
  });

  it('refuses a new ID that is already used or the parser would refuse', () => {
    const existing = [cap('a', 0, 20, 'a')];
    const range = { start: 0, end: 100 };
    for (const id of ['a', '', ' ', ' bad ', 'two\nlines'])
      expect(() => replaceRange(existing, [built(5, 5, 'b')], range, () => id)).toThrow(RangeError);
  });

  it('takes any length of new ID', () => {
    const existing = [cap('a', 0, 20, 'a')];
    const long = 'x'.repeat(5000);
    const result = replaceRange(existing, [built(5, 5, 'b')], { start: 0, end: 100 }, () => long);
    expect(parseCaptions({ items: result }).items).toHaveLength(1);
  });

  it('refuses a generator that hands out the same ID twice', () => {
    const existing = [cap('a', 0, 20, 'a')];
    expect(() =>
      replaceRange(
        existing,
        [built(30, 5, 'b'), built(40, 5, 'c')],
        { start: 25, end: 100 },
        () => 'dup',
      ),
    ).toThrow(RangeError);
  });

  it('keeps the part outside a caption that crosses the start, the text in proportion', () => {
    const existing = [cap('a', 80, 40, 'a b c d', { speaker: 'Ann', clipId: 'w' })];
    const result = replaceRange(existing, [], { start: 100, end: 200 }, ids());
    expect(spans(result)).toEqual([['a', 80, 100, 'a b']]);
    expect(result[0]).toMatchObject({ speaker: 'Ann', clipId: 'w' });
  });

  it('gives a word whose middle sits exactly at the range end to the part after it', () => {
    const existing = [cap('a', 0, 80, 'a b c d')]; // → the middle of 'b' is 30 of 80 frames
    expect(spans(replaceRange(existing, [], { start: 0, end: 30 }, ids()))).toEqual([
      ['a', 30, 80, 'b c d'],
    ]);
  });

  it('keeps the part outside a caption that crosses the end', () => {
    const existing = [cap('a', 180, 40, 'a b c d')];
    const result = replaceRange(existing, [], { start: 100, end: 200 }, ids());
    expect(spans(result)).toEqual([['a', 200, 220, 'c d']]);
  });

  it('keeps both ends of a caption that spans the whole range, the right one under a new ID', () => {
    const existing = [cap('a', 0, 100, 'a b c d e f g h')];
    const result = replaceRange(existing, [], { start: 25, end: 75 }, ids());
    expect(spans(result)).toEqual([
      ['a', 0, 25, 'a b'],
      ['n1', 75, 100, 'g h'],
    ]);
  });

  it('drops a boundary piece that has no words left, and keeps what starts at the end', () => {
    const existing = [cap('a', 99, 2, 'x'), cap('b', 200, 20, 'b')];
    // 'x' (99 to 101) has one word, its middle at half: the half before 100 holds none.
    expect(spans(replaceRange(existing, [], { start: 100, end: 200 }, ids()))).toEqual([
      ['b', 200, 220, 'b'],
    ]);
  });

  it('replaces the whole timeline for an unbounded range', () => {
    const existing = [cap('a', 0, 20, 'a'), cap('b', 100, 20, 'b')];
    const result = replaceRange(existing, [built(0, 10, 'x')], { start: 0, end: Infinity }, ids());
    expect(spans(result)).toEqual([['n1', 0, 10, 'x']]);
  });

  it('does not change its inputs', () => {
    const existing = [cap('a', 80, 40, 'a b c d')];
    const snapshot = structuredClone(existing);
    replaceRange(existing, [built(100, 10, 'x')], { start: 100, end: 200 }, ids());
    expect(existing).toEqual(snapshot);
  });
});

// A small seeded generator, so a failure names the seed that reproduces it.
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return {
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(list: T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}

const WORDS = ['a', 'bb', 'okay', 'right', 'so', 'transcription', 'um', 'x'.repeat(30), 'é'];
const TRACKS = DEFAULT_TRACKS.map((t) => (t.id === 'voice' ? { ...t, voice: true as const } : t));

// Why captions would not open again, or nothing: a failure names the seed and step to reproduce.
function problem(items: Caption[], seed: number, step: string): string[] {
  try {
    parseCaptions({ items });
    return [];
  } catch (error) {
    return [`seed ${seed}, ${step}: ${error instanceof Error ? error.message : String(error)}`];
  }
}

type Random = ReturnType<typeof random>;

// A random transcript of up to eight segments in one source, and one to three voice clips.
function scenario(seed: number) {
  const r = random(seed);
  let n = 0;
  const id = () => `c${seed}-${n++}`;
  const sentence = () => Array.from({ length: r.int(1, 14) }, () => r.pick(WORDS)).join(' ');
  let at = 0;
  const segments = Array.from({ length: r.int(1, 8) }, () => {
    const start = at + r.int(0, 20) / 10;
    at = start + r.int(1, 30) / 10;
    return { start, end: at, text: sentence() };
  });
  const clips: Clip[] = Array.from({ length: r.int(1, 3) }, (_, i) => ({
    id: `v${i}`,
    assetId: 'a',
    track: r.chance(0.3) ? 'voice2' : 'voice',
    start: r.int(0, 200),
    duration: r.int(1, 240),
    offset: r.int(0, 150),
  }));
  return { r, id, sources: [{ id: 'a', transcript: { segments } }], clips };
}

const VOICE2 = { id: 'voice2', label: 'V2', kind: 'audio' as const, gain: 1, voice: true as const };

// One random change to the clips under the captions: a move, a trim of either edge, a split or a delete.
function clipChange(r: Random, clips: Clip[]): Clip[] {
  const target = r.pick(clips);
  const delta = r.int(-60, 60);
  const change = r.pick(['move', 'left', 'right', 'split', 'delete']);
  const swap = (next: Clip) => clips.map((c) => (c === target ? next : c));
  if (change === 'move') return swap({ ...target, start: Math.max(0, target.start + delta) });
  if (change === 'split') {
    const at = target.start + r.int(1, Math.max(1, target.duration - 1));
    return splitClip(clips, target.id, at);
  }
  if (change === 'delete') return clips.filter((c) => c !== target);
  return swap(
    trimClip(target, change === 'left' ? 'left' : 'right', delta, { start: 0, end: 700 }),
  );
}

// One random edit of the captions, given the clips and how to build captions for a range.
function captionEdit(
  r: Random,
  items: Caption[],
  id: () => string,
  build: (range: { start: number; end: number }) => Draft[],
): Caption[] {
  const item = items.length ? r.pick(items) : undefined;
  const name = r.pick(['split', 'merge', 'text', 'speaker', 'rename', 'move', 'resize', 'rebuild']);
  if (name === 'rename')
    return renameSpeaker(items, r.pick(['Ann', 'Bo']), r.pick(['Bo', 'Cy', '']));
  if (name === 'rebuild') {
    const from = r.int(0, 300);
    const range = { start: from, end: from + r.int(1, 300) };
    return replaceRange(items, build(range), range, id);
  }
  if (!item) return items;
  const edits: Record<string, () => Caption[]> = {
    split: () => splitCaption(items, item.id, item.start + r.int(0, item.duration), id()),
    merge: () => mergeCaptions(items, item.id),
    text: () => setCaptionText(items, item.id, `${r.pick(WORDS)} ${r.pick(WORDS)}`),
    speaker: () => setCaptionSpeaker(items, item.id, r.pick(['Ann', 'Bo', ' '])),
    move: () => moveCaption(items, item.id, r.int(-20, 500), 600),
    resize: () =>
      resizeCaption(items, item.id, r.pick(['left', 'right'] as const), r.int(-20, 500), 600),
  };
  return edits[name]();
}

// Captions packed against the 24 hour end, each edit of a random kind with totals past it.
function nearEnd(seed: number): string[] {
  const r = random(seed);
  let n = 0;
  const id = () => `e${seed}-${n++}`;
  let items: Caption[] = Array.from({ length: r.int(1, 4) }, (_, i) => ({
    id: id(),
    start: MAX_FRAMES - 120 + i * 25,
    duration: r.int(1, 24),
    text: `${r.pick(WORDS)} ${r.pick(WORDS)} ${r.pick(WORDS)}`,
  }));
  const failures = problem(items, seed, 'start');
  for (let step = 0; step < 12 && !failures.length; step++) {
    const item = r.pick(items);
    const total = MAX_FRAMES + r.int(-30, 80);
    const frame = MAX_FRAMES + r.int(-130, 130);
    const edits: (() => Caption[])[] = [
      () => resizeCaption(items, item.id, 'right', frame, total),
      () => resizeCaption(items, item.id, 'left', frame, total),
      () => moveCaption(items, item.id, frame, total),
      () => splitCaption(items, item.id, item.start + r.int(0, item.duration), id()),
      () => mergeCaptions(items, item.id),
    ];
    items = r.pick(edits)();
    failures.push(...problem(items, seed, `step ${step}`));
  }
  return failures;
}

describe('every output passes parseCaptions', () => {
  it('from buildCaptions across random transcripts, clips, options and ranges', () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= 150; seed++) {
      const { r, id, sources, clips } = scenario(seed);
      const options = {
        charsPerLine: r.int(20, 60),
        lines: r.pick([1, 2] as const),
        minDuration: r.pick([0, 1, 30, 150]),
        gap: r.int(0, 10),
      };
      const range = r.chance(0.4) ? { start: r.int(0, 100), end: r.int(101, 400) } : undefined;
      const uses = voiceUses(clips, [...TRACKS, VOICE2], [], [], sources);
      const built = buildCaptions(uses, options, range);
      failures.push(
        ...problem(replaceRange([], built, { start: 0, end: Infinity }, id), seed, 'build'),
      );
    }
    expect(failures).toEqual([]);
  });

  it('from resizes, moves, splits and merges against the 24 hour end', () => {
    const failures = Array.from({ length: 200 }, (_, i) => nearEnd(i + 1)).flat();
    expect(failures).toEqual([]);
  });

  it('from a sequence of edits, splits, merges, moves, rebuilds and clip changes', () => {
    const failures: string[] = [];
    for (let seed = 1; seed <= 120; seed++) {
      const { r, id, sources, clips: first } = scenario(seed);
      let clips = first;
      const build = (range?: { start: number; end: number }) =>
        buildCaptions(voiceUses(clips, TRACKS, [], [], sources), {}, range);
      let items = replaceRange([], build(), { start: 0, end: Infinity }, id);
      failures.push(...problem(items, seed, 'start'));
      for (let step = 0; step < 18 && !failures.length; step++) {
        if (r.chance(0.25)) {
          const after = clipChange(r, clips);
          if (after.length) {
            items = followClips(items, clips, after);
            clips = after;
          }
        } else items = captionEdit(r, items, id, build);
        failures.push(...problem(items, seed, `step ${step}`));
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('followClips on a retimed clip', () => {
  const fast = clip('v', 100, 90, { speed: 2 }); // → timeline 100 to 190, source 0 to 180
  const linked = (id: string, start: number, duration: number, text = 'a b c d') =>
    cap(id, start, duration, text, { clipId: 'v' });

  it('does not move a caption on a left trim, which moves start and offset by the speed', () => {
    const trimmed = { ...fast, start: 130, offset: 60, duration: 60 };
    const items = [linked('a', 140, 30)];
    expect(followClips(items, [fast], [trimmed])).toEqual(items);
  });

  it('cuts a caption to what a left trim keeps, as at 1x', () => {
    const trimmed = { ...fast, start: 130, offset: 60, duration: 60 };
    expect(spans(followClips([linked('a', 110, 50)], [fast], [trimmed]))).toEqual([
      ['a', 130, 160, 'c d'],
    ]);
  });

  it('stretches a caption with its footage when the clip is retimed: 2x to 1x doubles it', () => {
    const plain = { id: 'v', assetId: 'a', track: 'voice', start: 100, offset: 0, duration: 180 };
    // Source 20 to 80 at 2x plays 110 to 140; at 1x it plays 120 to 180.
    expect(spans(followClips([linked('a', 110, 30)], [fast], [plain]))).toEqual([
      ['a', 120, 180, 'a b c d'],
    ]);
  });

  it('gives the footage cut into a split half at another speed its own place', () => {
    const left = { ...fast, duration: 20 }; // → source 0 to 40 at 2x
    const right = { ...fast, id: 'v-120', originId: 'v', start: 120, offset: 40, duration: 50 };
    delete right.speed; // → source 40 to 90 at 1x
    const split = [{ ...left, originId: 'v' }, right];
    // The caption plays source 20 to 60: 20 to 40 stay at 110 to 120, 40 to 60 land at 120 to 140.
    expect(spans(followClips([linked('a', 110, 20)], [fast], split))).toEqual([
      ['a', 110, 120, 'a b'],
      ['a-120', 120, 140, 'c d'],
    ]);
  });

  it('follows a clip whose out point was cut back with no change of length', () => {
    const plain = clip('v', 100, 90);
    const cut: Clip = { ...plain, sourceEnd: 80 };
    // Footage 80 to 90 is no longer shown: the caption at 160 to 190 keeps its first 20 frames.
    expect(spans(followClips([linked('a', 160, 30)], [plain], [cut]))).toEqual([
      ['a', 160, 180, 'a b c'],
    ]);
  });

  it('places footage moved to a clip with a cut-back out point where it ends', () => {
    const whole = clip('v', 100, 90);
    const left: Clip = { ...whole, originId: 'v', duration: 60 };
    const right: Clip = {
      ...clip('v-160', 160, 30, { offset: 60 }),
      originId: 'v',
      sourceEnd: 75,
    };
    expect(spans(followClips([linked('a', 160, 20)], [whole], [left, right]))).toEqual([
      ['a', 160, 175, 'a b c'],
    ]);
  });

  it('cuts the text with the part of a stretched caption that survives frame 0', () => {
    // Source frame 0 plays at frame 20 at 2x; at 1x from start 10 the caption maps to [-10, 30).
    const before = clip('v', 20, 70, { speed: 2 });
    const after = clip('v', 10, 140);
    expect(spans(followClips([linked('a', 10, 20)], [before], [after]))).toEqual([
      ['a', 0, 30, 'b c d'],
    ]);
  });

  it('cuts the text with the part of a stretched caption that survives 24 hours', () => {
    const before = clip('v', MAX_FRAMES - 100, 100, { speed: 2 });
    const after = clip('v', MAX_FRAMES - 100, 200);
    // [MAX - 60, MAX - 20) maps to [MAX - 20, MAX + 60): only its first quarter fits.
    expect(spans(followClips([linked('a', MAX_FRAMES - 60, 40)], [before], [after]))).toEqual([
      ['a', MAX_FRAMES - 20, MAX_FRAMES, 'a'],
    ]);
  });

  it('keeps a caption outside the footage at its timing relative to the clip when the speed changes', () => {
    // 2x over 3 frames with 5 source frames: the out point clamps, a caption at [5,9) is beyond it.
    const before: Clip = { ...clip('v', 0, 3, { speed: 2 }), sourceEnd: 5 };
    const after = clip('v', 0, 5);
    expect(spans(followClips([linked('a', 5, 4)], [before], [after]))).toEqual([
      ['a', 10, 18, 'a b c d'],
    ]);
    // With 6 source frames nothing clamps and the same caption lands in the same place.
    const six = clip('v', 0, 3, { speed: 2 });
    expect(spans(followClips([linked('a', 5, 4)], [six], [clip('v', 0, 6)]))).toEqual([
      ['a', 10, 18, 'a b c d'],
    ]);
  });

  it('keeps a neighbour through a retime round trip: clip ends map to the true out point', () => {
    const base = clip('v', 0, 5);
    // 2x rounds the clip to 3 frames (5 source frames), so its end must map back to source 5, not 6.
    // 0.5x doubles it; the neighbour sits just past the clip's end at each speed.
    for (const [speed, after] of [
      [2, 5],
      [0.5, 10],
    ]) {
      const items = [linked('a', 0, 5), cap('n', after, 1, 'x')];
      const there = retimeClips([base], 'v', speed);
      const back = retimeClips(there, 'v', 1);
      const end = followClips(followClips(items, [base], there), there, back);
      expect(spans(end).map(([id, start, stop]) => [id, start, stop])).toEqual([
        ['a', 0, 5],
        ['n', after, after + 1],
      ]);
    }
  });

  it('keeps a caption over a whole 14-frame clip over the whole clip at 1.12x: 12.5 rounds up to 13', () => {
    const plain = clip('v', 0, 14);
    const there = retimeClips([plain], 'v', 1.12);
    expect(there[0].duration).toBe(13);
    const mid = followClips([linked('a', 0, 14)], [plain], there);
    expect(spans(mid)).toEqual([['a', 0, 13, 'a b c d']]);
    expect(spans(followClips(mid, there, retimeClips(there, 'v', 1)))).toEqual([
      ['a', 0, 14, 'a b c d'],
    ]);
  });

  it('keeps a caption over a whole clip over it through a retime and back, for every grid speed', () => {
    const wrong: string[] = [];
    for (let rate = 150; rate <= 2400; rate++) {
      const speed = rate / 600;
      for (let length = 1; length <= 150; length++) {
        const plain = clip('v', 0, length);
        const there = retimeClips([plain], 'v', speed);
        if (speed === 1) continue;
        const mid = followClips([linked('a', 0, length)], [plain], there);
        const back = followClips(mid, there, retimeClips(there, 'v', 1));
        const [a, b] = [mid[0], back[0]];
        const ok =
          a && b && a.start === 0 && a.duration === there[0].duration && b.duration === length;
        if (!ok) wrong.push(`${speed}x ${length}`);
      }
    }
    expect(wrong).toEqual([]);
    // ~340k cases take about 5 s alone, so the default 5 s timeout fails under load.
  }, 60_000);

  it('keeps a caption whose interior end falls on a half frame: offset 1/600, 7/6x to 7/3x', () => {
    // (701 - 1) / 1400 is exactly 0.5, which rounds up to 1; 701 / 600 * 600 must not fall short of 701.
    const before: Clip = clip('v', 0, 50, { offset: 1 / 600, speed: 7 / 6 });
    const after = retimeClips([before], 'v', 7 / 3)[0];
    expect(spans(followClips([linked('a', 0, 1)], [before], [after]))).toEqual([
      ['a', 0, 1, 'a b c d'],
    ]);
  });

  it('keeps a caption when a fractional-offset clip is reset to 1x: 302/600 minus 2/600 is 0.5', () => {
    const before: Clip = clip('v', 0, 50, { offset: 2 / 600, speed: 0.5 });
    const after = retimeClips([before], 'v', 1)[0];
    expect(spans(followClips([linked('a', 0, 1)], [before], [after]))).toEqual([
      ['a', 0, 1, 'a b c d'],
    ]);
  });

  // An edge `e` frames in plays source offset + e * rate1 (in 1/600ths), which the new clip plays at
  // (e * rate1) / rate2 frames: a whole number, or a half that rounds up.
  const ahead = (e: number, from: number, to: number) => Math.floor((2 * e * from + to) / (2 * to));
  const interior = (offset: number, rate1: number, rate2: number, length: number): string[] => {
    const before: Clip = clip('v', 0, length, { offset: offset / 600, speed: rate1 / 600 });
    const after = retimeClips([before], 'v', rate2 / 600)[0];
    const edges = [
      [1, 2],
      [1, 3],
      [2, 5],
      [length / 2 - 1, length / 2],
    ];
    return edges.flatMap(([a, b]) => {
      const [start, end] = [ahead(a, rate1, rate2), ahead(b, rate1, rate2)];
      const got = followClips([linked('a', a, b - a)], [before], [after])[0];
      const here =
        end <= start ? got === undefined : got?.start === start && got.duration === end - start;
      return here ? [] : [`${offset}/600 ${rate1}->${rate2} len ${length} [${a},${b})`];
    });
  };

  it('puts every interior caption edge where exact integer arithmetic puts it, ties included', () => {
    const rates = [0.25, 0.7, 1, 7 / 6, 1.12, 1.5, 2, 7 / 3, 2.4, 3.3, 4].map((v) =>
      Math.round(v * 600),
    );
    const pairs = rates.flatMap((a) => rates.filter((b) => b !== a).map((b) => [a, b]));
    const wrong = Array.from({ length: 600 }, (_, offset) => offset).flatMap((offset) =>
      pairs.flatMap(([a, b]) => [6, 50].flatMap((length) => interior(offset, a, b, length))),
    );
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
