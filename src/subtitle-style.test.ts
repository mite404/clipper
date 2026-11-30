import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUBTITLE_STYLE,
  MAX_SPEAKER,
  MAX_TEXT,
  SUBTITLE_LIMITS,
  SUBTITLE_POSITIONS,
  cleanLines,
  parseCaptions,
  parseSubtitleStyle,
} from './subtitle-style';
import { MAX_FRAMES } from './timeline-model';

const FULL = {
  size: 40,
  color: '#ffcc00',
  backing: 0.5,
  position: 'top',
  showSpeaker: true,
};
const SUBTITLE_STYLE = /^subtitleStyle/;

describe('parseSubtitleStyle', () => {
  it('gives the default style for nothing, and for an empty object', () => {
    expect(parseSubtitleStyle(undefined)).toEqual(DEFAULT_SUBTITLE_STYLE);
    expect(parseSubtitleStyle({})).toEqual(DEFAULT_SUBTITLE_STYLE);
  });

  it('keeps every field it is given and fills the rest from the default', () => {
    expect(parseSubtitleStyle(FULL)).toEqual(FULL);
    expect(parseSubtitleStyle({ size: 40 })).toEqual({ ...DEFAULT_SUBTITLE_STYLE, size: 40 });
    expect(parseSubtitleStyle({ showSpeaker: true }).size).toBe(DEFAULT_SUBTITLE_STYLE.size);
  });

  it('returns a new object, never the default itself', () => {
    expect(parseSubtitleStyle(undefined)).not.toBe(DEFAULT_SUBTITLE_STYLE);
  });

  it('accepts the limits themselves', () => {
    for (const size of [SUBTITLE_LIMITS.size.min, SUBTITLE_LIMITS.size.max])
      expect(parseSubtitleStyle({ size }).size).toBe(size);
    for (const backing of [0, 1]) expect(parseSubtitleStyle({ backing }).backing).toBe(backing);
    expect(parseSubtitleStyle({ color: '#ABCDEF' }).color).toBe('#ABCDEF');
    for (const position of SUBTITLE_POSITIONS)
      expect(parseSubtitleStyle({ position }).position).toBe(position);
  });

  it.each([
    [{ size: SUBTITLE_LIMITS.size.min - 1 }],
    [{ size: SUBTITLE_LIMITS.size.max + 1 }],
    [{ size: 40.5 }],
    [{ size: Number.NaN }],
    [{ size: '40' }],
    [{ size: [40] }],
    [{ backing: -0.01 }],
    [{ backing: 1.01 }],
    [{ backing: Number.NaN }],
    [{ backing: '0.5' }],
    [{ color: '#abc' }],
    [{ color: 'red' }],
    [{ color: '#12345g' }],
    [{ color: ['#abcdef'] }],
    [{ position: 'left' }],
    [{ position: ['top'] }],
    [{ showSpeaker: 'yes' }],
    [{ showSpeaker: 1 }],
    [{ bogus: 1 }],
  ])('refuses %j', (style) => {
    expect(() => parseSubtitleStyle(style)).toThrow(SUBTITLE_STYLE);
  });

  it('refuses a value that is not an object', () => {
    for (const value of [null, 7, 'style', [], [FULL]])
      expect(() => parseSubtitleStyle(value)).toThrow(SUBTITLE_STYLE);
  });

  it('refuses a field the file sets to undefined only when it is not undefined', () => {
    expect(parseSubtitleStyle({ size: undefined })).toEqual(DEFAULT_SUBTITLE_STYLE);
  });
});

describe('cleanLines', () => {
  it('collapses spaces, trims each line and drops blank lines', () => {
    expect(cleanLines('  one   two \r\n\n  three\t four\n')).toBe('one two\nthree four');
    expect(cleanLines(' \n ')).toBe('');
  });
});

describe('parseCaptions', () => {
  const item = (id: string, start: number, duration: number, over = {}) => ({
    id,
    start,
    duration,
    text: 'Hi',
    ...over,
  });
  const items = [
    item('a', 0, 30, { text: 'one\ntwo', speaker: 'Ann', clipId: 'v' }),
    item('b', 30, 30), // → touches the one before
    item('c', 100, 1),
  ];
  const CAPTIONS = /^captions/;
  const attempt = (value: unknown) => () => parseCaptions(value);

  it('keeps items in order with their fields, and fills the style from the default', () => {
    const parsed = parseCaptions({ items });
    expect(parsed).toStrictEqual({ style: DEFAULT_SUBTITLE_STYLE, items });
    expect(parseCaptions({ items: [] })).toStrictEqual({
      style: DEFAULT_SUBTITLE_STYLE,
      items: [],
    });
  });

  it('keeps a style and the hidden flag, which is only ever true', () => {
    const parsed = parseCaptions({ style: { size: 40 }, items, hidden: true });
    expect(parsed.style.size).toBe(40);
    expect(parsed.hidden).toBe(true);
    expect(parseCaptions({ items })).not.toHaveProperty('hidden');
    expect(attempt({ items, hidden: false })).toThrow(CAPTIONS);
    expect(attempt({ items, hidden: 1 })).toThrow(CAPTIONS);
  });

  it('prefixes a bad style with the style path', () => {
    expect(() => parseCaptions({ items, style: { size: 1 } })).toThrow(/^subtitleStyle\.size/);
  });

  it('accepts the limits of an item', () => {
    const long = item('long', MAX_FRAMES - 1, 1, {
      text: 'x'.repeat(MAX_TEXT),
      speaker: 'y'.repeat(MAX_SPEAKER),
    });
    expect(parseCaptions({ items: [long] }).items).toEqual([long]);
  });

  it('takes an ID and a clip link of any length, as clip IDs have no limit', () => {
    const wide = item('x'.repeat(5000), 0, 1, { clipId: 'c'.repeat(5000) });
    expect(parseCaptions({ items: [wide] }).items).toEqual([wide]);
  });

  it('checks a clip link as a clip ID is checked: any string that is not blank', () => {
    const padded = item('a', 0, 1, { clipId: ' c ' });
    expect(parseCaptions({ items: [padded] }).items[0].clipId).toBe(' c ');
    for (const clipId of ['', '  ', '\n', 7, ['c'], null])
      expect(attempt({ items: [item('a', 0, 1, { clipId })] })).toThrow(CAPTIONS);
  });

  it('keeps a caption ID to one trimmed line, so it can be a new ID', () => {
    for (const id of [' a', 'a ', 'a\nb', 'a  b', '  '])
      expect(attempt({ items: [item(id, 0, 1)] })).toThrow(CAPTIONS);
  });

  it.each([
    [{ id: '', start: 0, duration: 1, text: 'a' }],
    [{ id: 7, start: 0, duration: 1, text: 'a' }],
    [{ id: 'a', start: -1, duration: 1, text: 'a' }],
    [{ id: 'a', start: 0.5, duration: 1, text: 'a' }],
    [{ id: 'a', start: '0', duration: 1, text: 'a' }],
    [{ id: 'a', start: [0], duration: 1, text: 'a' }],
    [{ id: 'a', start: 0, duration: 0, text: 'a' }],
    [{ id: 'a', start: 0, duration: Number.NaN, text: 'a' }],
    [{ id: 'a', start: MAX_FRAMES, duration: 1, text: 'a' }],
    [{ id: 'a', start: 0, duration: 1, text: '' }],
    [{ id: 'a', start: 0, duration: 1, text: ' a' }],
    [{ id: 'a', start: 0, duration: 1, text: 'a\n\nb' }],
    [{ id: 'a', start: 0, duration: 1, text: 'a  b' }],
    [{ id: 'a', start: 0, duration: 1, text: ['a'] }],
    [{ id: 'a', start: 0, duration: 1, text: 'x'.repeat(MAX_TEXT + 1) }],
    [{ id: 'a', start: 0, duration: 1, text: 'a', speaker: '' }],
    [{ id: 'a', start: 0, duration: 1, text: 'a', speaker: 'A\nB' }],
    [{ id: 'a', start: 0, duration: 1, text: 'a', speaker: 'y'.repeat(MAX_SPEAKER + 1) }],
    [{ id: 'a', start: 0, duration: 1, text: 'a', speaker: 7 }],
    [{ id: 'a', start: 0, duration: 1, text: 'a', clipId: '' }],
    [{ id: 'a', start: 0, duration: 1, text: 'a', end: 5 }],
    [null],
    [[]],
  ])('refuses the item %j', (bad) => {
    expect(attempt({ items: [bad] })).toThrow(CAPTIONS);
  });

  it('refuses items that share an ID, are out of order, or overlap', () => {
    expect(attempt({ items: [item('a', 0, 10), item('a', 20, 10)] })).toThrow(CAPTIONS);
    expect(attempt({ items: [item('a', 20, 10), item('b', 0, 10)] })).toThrow(CAPTIONS);
    expect(attempt({ items: [item('a', 0, 10), item('b', 9, 10)] })).toThrow(CAPTIONS);
    expect(parseCaptions({ items: [item('a', 0, 10), item('b', 10, 10)] }).items).toHaveLength(2);
  });

  it('refuses a value that is not an object, items that is not an array, or an unknown field', () => {
    for (const value of [undefined, null, 7, [], 'x', {}, { items: {} }, { items: [], bogus: 1 }])
      expect(attempt(value)).toThrow(CAPTIONS);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
    'refuses %s as a field, however JSON spells it',
    (key) => {
      const body = `{"items":[],"${key}":1}`;
      expect(attempt(JSON.parse(body))).toThrow(CAPTIONS);
      expect(
        attempt({ items: [JSON.parse(`{"id":"a","start":0,"duration":1,"text":"a","${key}":1}`)] }),
      ).toThrow(CAPTIONS);
    },
  );
});

describe('parseSubtitleStyle keys', () => {
  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
    'refuses %s as a field, however JSON spells it',
    (key) => {
      expect(() => parseSubtitleStyle(JSON.parse(`{"${key}":1}`))).toThrow(/^subtitleStyle/);
    },
  );
});
