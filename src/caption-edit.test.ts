import { describe, expect, it } from 'vitest';
import { createCaptions, followCaptions, withCaptionItems } from './caption-edit';
import type { Edit } from './project';
import { DEFAULT_TRACKS, type Clip } from './timeline-model';

const voice: Clip = { id: 'a1', assetId: 'v', track: 'voice', start: 0, duration: 300, offset: 0 };
const edit = (over: Partial<Edit> = {}): Edit => ({
  clips: [voice],
  zooms: [],
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
  tracks: DEFAULT_TRACKS,
  ...over,
});
const sources = [
  {
    id: 'v',
    transcript: {
      segments: [
        { start: 1, end: 3, text: 'first words here' },
        { start: 5, end: 8, text: 'second line of speech' },
      ],
    },
  },
];

describe('createCaptions', () => {
  it('builds captions from audible voice dialogue, none when muted or without a transcript', () => {
    const made = createCaptions(edit(), [], [], sources, null);
    expect(made.count).toBe(2);
    expect(made.edit.captions!.items.map((c) => [c.start, c.clipId])).toEqual([
      [30, 'a1'],
      [150, 'a1'],
    ]);
    expect(createCaptions(edit(), ['voice'], [], sources, null).count).toBe(0);
    expect(createCaptions(edit(), [], [], [{ id: 'v' }], null).count).toBe(0);
  });

  it('replaces only what lies in the range, under unused IDs', () => {
    const first = createCaptions(edit(), [], [], sources, null).edit;
    const again = createCaptions(first, [], [], sources, { start: 120, end: 300 });
    const items = again.edit.captions!.items;
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual(first.captions!.items[0]); // outside the range: untouched
    expect(new Set(items.map((c) => c.id)).size).toBe(2);
    expect(items[1].id).not.toBe(first.captions!.items[1].id);
  });
});

describe('createCaptions IDs', () => {
  it('names the right remnant of a cut caption apart from one that already has that name', () => {
    const base = createCaptions(edit(), [], [], sources, null).edit;
    const taken = withCaptionItems(base, [
      { id: 'cap', start: 30, duration: 90, text: 'one two three four five six', clipId: 'a1' },
      { id: 'cap-106', start: 200, duration: 60, text: 'later words here', clipId: 'a1' },
    ]);
    const made = createCaptions(taken, [], [], sources, { start: 45, end: 106 });
    const ids = made.edit.captions!.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('cap');
    expect(ids).toContain('cap-106');
    expect(ids).toContain('cap-106.2');
  });
});

describe('followCaptions', () => {
  const made = createCaptions(edit(), [], [], sources, null).edit;

  it('moves captions with the clip they were built from', () => {
    const moved = followCaptions(made, { ...made, clips: [{ ...voice, start: 60 }] });
    expect(moved.captions!.items.map((c) => c.start)).toEqual([90, 210]);
  });

  it('drops them with a deleted clip, and leaves captions the change itself set alone', () => {
    expect(followCaptions(made, { ...made, clips: [] }).captions!.items).toEqual([]);
    const own = withCaptionItems(made, made.captions!.items.slice(0, 1));
    const both = { ...own, clips: [{ ...voice, start: 60 }] };
    expect(followCaptions(made, both).captions!.items).toHaveLength(1);
    expect(followCaptions(made, both).captions!.items[0].start).toBe(30);
  });

  it('is no change without captions or when no clip changed', () => {
    const plain = edit();
    expect(followCaptions(plain, { ...plain, clips: [voice] })).toEqual(plain);
    expect(followCaptions(made, made)).toBe(made);
  });
});
