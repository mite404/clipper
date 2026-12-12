import { describe, expect, it } from 'vitest';
import { classifyChange, sameCursor, type Gesture } from './history';
import type { CursorTrack } from './cursor';
import type { Edit } from './project';
import { DEFAULT_SUBTITLE_STYLE, type Caption } from './subtitle-style';
import { DEFAULT_TRACKS, createTrack, moveTrack } from './timeline-model';

const base: Edit = {
  clips: [
    { id: 'a', assetId: 'x', track: 'screen', start: 0, duration: 90, offset: 0 },
    { id: 'b', assetId: 'x', track: 'screen', start: 90, duration: 90, offset: 200 },
  ],
  zooms: [{ id: 'z', start: 10, duration: 60, scale: 1.8, x: 50, y: 50 }],
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 50 },
  tracks: DEFAULT_TRACKS,
};
const radius = (edit: Edit, value: number): Edit => ({
  ...edit,
  layout: { ...edit.layout, radius: value },
});

// Applies edits in order at the given times and reports how each entered history.
function run(
  start: Edit,
  steps: [atMs: number, next: (edit: Edit) => Edit, discrete?: true][],
): string[] {
  let edit = start;
  let gesture: Gesture | null = null;
  return steps.map(([at, next, discrete]) => {
    const proposed = next(edit);
    const step = classifyChange(edit, proposed, gesture, at, discrete);
    if (step.kind === 'none') return 'none';
    gesture = step.gesture;
    edit = proposed;
    return step.kind;
  });
}

it('ignores an edit that is value-equal to the current one, even when its objects are new', () => {
  const copy: Edit = JSON.parse(JSON.stringify(base));
  expect(classifyChange(base, copy, null, 0)).toEqual({ kind: 'none' });
});

it('makes one step of a slider drag and a new step once the drag has paused', () => {
  expect(
    run(base, [
      [0, (edit) => radius(edit, 23)],
      [16, (edit) => radius(edit, 24)],
      [799, (edit) => radius(edit, 40)],
      // The window runs from the last change, not from the start of the drag.
      [1598, (edit) => radius(edit, 41)],
      [2398, (edit) => radius(edit, 42)],
    ]),
  ).toEqual(['push', 'merge', 'merge', 'merge', 'push']);
});

it('makes a discrete command its own step, however soon it follows, and closes the open one', () => {
  expect(
    run(base, [
      [0, (edit) => radius(edit, 23), true],
      // Same numeric value again inside the window: a drag would fold it, a command never does.
      [10, (edit) => radius(edit, 24), true],
      [20, (edit) => radius(edit, 25), true],
      // The step a command made stays closed to a drag that follows.
      [30, (edit) => radius(edit, 26)],
      [40, (edit) => radius(edit, 27)],
      [50, (edit) => radius(edit, 28), true],
      [60, (edit) => radius(edit, 28), true],
    ]),
  ).toEqual(['push', 'push', 'push', 'push', 'merge', 'push', 'none']);
});

it('starts a new step when a different value changes', () => {
  expect(
    run(base, [
      [0, (edit) => radius(edit, 23)],
      [10, (edit) => ({ ...edit, layout: { ...edit.layout, screenX: 40 } })],
      [20, (edit) => radius(edit, 24)],
    ]),
  ).toEqual(['push', 'push', 'push']);
});

it('never folds an added, removed or replaced clip or zoom into another step', () => {
  const dropFirst = (edit: Edit): Edit => ({ ...edit, clips: edit.clips.slice(1) });
  const move = (edit: Edit): Edit => ({
    ...edit,
    clips: edit.clips.map((clip, index) => (index ? clip : { ...clip, start: clip.start + 5 })),
  });
  expect(
    run(base, [
      [0, move],
      // Clip b now sits where clip a was just moved; it must not inherit that step.
      [10, dropFirst],
      [20, move],
      [30, (edit) => ({ ...edit, zooms: [{ ...edit.zooms[0], id: 'regenerated' }] })],
      [40, (edit) => ({ ...edit, zooms: [{ ...edit.zooms[0], id: 'again' }] })],
    ]),
  ).toEqual(['push', 'push', 'push', 'push', 'push']);
  // A reorder touches every field of both clips; a move right after it is still its own step.
  expect(
    run(base, [
      [0, (edit) => ({ ...edit, clips: [edit.clips[1], edit.clips[0]] })],
      [10, move],
    ]),
  ).toEqual(['push', 'push']);
});

it('does not treat a repeated switch as a drag', () => {
  const swap = (edit: Edit): Edit => ({
    ...edit,
    layout: { ...edit.layout, swapped: !edit.layout.swapped },
  });
  expect(
    run(base, [
      [0, swap],
      [10, swap],
    ]),
  ).toEqual(['push', 'push']);
});

it('keeps a drag in one step when its first change also cleared another field', () => {
  const instant: Edit = { ...base, zooms: [{ ...base.zooms[0], instant: true }] };
  const scale = (value: number) => (edit: Edit) => ({
    ...edit,
    zooms: [{ ...edit.zooms[0], scale: value, instant: undefined }],
  });
  expect(
    run(instant, [
      [0, scale(1.9)],
      [16, scale(2)],
      [32, scale(2.1)],
    ]),
  ).toEqual(['push', 'merge', 'merge']);
});

it('does not continue a gesture after the edit was replaced by an undo or an opened project', () => {
  const first = radius(base, 23);
  const step = classifyChange(base, first, null, 0);
  expect(step.kind).toBe('push');
  const gesture = step.kind === 'none' ? null : step.gesture;
  // The editor is back on `base`, which is not the edit the gesture produced.
  expect(classifyChange(base, radius(base, 24), gesture, 10).kind).toBe('push');
});

it('makes a created or reordered track its own step, even mid-drag', () => {
  expect(
    run(base, [
      [0, (edit) => radius(edit, 23)],
      [10, (edit) => ({ ...edit, tracks: createTrack(edit.tracks, 'background').tracks })],
      [20, (edit) => ({ ...edit, tracks: moveTrack(edit.tracks, 'camera', -1) })],
      [30, (edit) => ({ ...edit, tracks: structuredClone(edit.tracks) })],
    ]),
  ).toEqual(['push', 'push', 'push', 'none']);
});

it('makes a chapter added, renamed or removed its own step, even mid-drag, and ignores no change', () => {
  const chaptered = (edit: Edit, ...frames: number[]): Edit => ({
    ...edit,
    chapters: frames.map((frame) => ({ frame, title: `Chapter ${frame}` })),
  });
  expect(
    run(base, [
      [0, (edit) => radius(edit, 23)],
      [10, (edit) => chaptered(edit, 5)],
      [20, (edit) => radius(edit, 24)],
      [30, (edit) => ({ ...edit, chapters: [{ frame: 5, title: 'Intro' }] })],
      [40, (edit) => chaptered(edit)],
    ]),
  ).toEqual(['push', 'push', 'push', 'push', 'push']);
  // Absent and empty are the same list: no change, so nothing enters history.
  expect(run(base, [[0, (edit) => ({ ...edit, chapters: [] })]])).toEqual(['none']);
});

it('makes a mask added, edited or removed its own step, and ignores no change', () => {
  const mask = {
    id: 'm',
    kind: 'solid',
    start: 0,
    duration: 90,
    x: 0.1,
    y: 0.1,
    width: 0.3,
    height: 0.2,
    opacity: 1,
  } as const;
  expect(
    run(base, [
      [0, (edit) => ({ ...edit, masks: [mask] })],
      [10, (edit) => ({ ...edit, masks: [{ ...mask, x: 0.2 }] })],
      [20, (edit) => ({ ...edit, masks: undefined })],
    ]),
  ).toEqual(['push', 'push', 'push']);
  // Absent and empty are the same list: no change, so nothing enters history.
  expect(run(base, [[0, (edit) => ({ ...edit, masks: [] })]])).toEqual(['none']);
  // The same masks as new objects are no change either.
  const masked = { ...base, masks: [mask] };
  expect(run(masked, [[0, (edit) => ({ ...edit, masks: [{ ...mask }] })]])).toEqual(['none']);
});

it('treats cursor tracks as one undo value only for equal recording, offset and settings', () => {
  const recording = { version: 2 } as unknown as CursorTrack['recording'];
  const track: CursorTrack = {
    recording,
    offsetMs: 0,
    settings: { mode: 'smooth', hidden: false, size: 2 },
  };
  // A fresh object with equal values is no change, so an echoed setting adds no undo step.
  expect(
    sameCursor(track, { ...track, settings: { mode: 'smooth', hidden: false, size: 2 } }),
  ).toBe(true);
  expect(sameCursor(undefined, undefined)).toBe(true);
  // A re-read sidecar with the same contents is the same track; different contents are not.
  expect(sameCursor(track, { ...track, recording: { ...recording } })).toBe(true);
  expect(sameCursor(track, { ...track, recording: { ...recording, samples: [] } })).toBe(false);
  expect(sameCursor(track, { ...track, offsetMs: -40 })).toBe(false);
  expect(
    sameCursor(track, { ...track, settings: { mode: 'smooth', hidden: false, size: 3 } }),
  ).toBe(false);
  expect(sameCursor(track, undefined)).toBe(false);
  expect(sameCursor(undefined, track)).toBe(false);
});

describe('captions', () => {
  const [a, b, c]: Caption[] = [
    { id: 'a', start: 0, duration: 30, text: 'one' },
    { id: 'b', start: 30, duration: 30, text: 'two', speaker: 'Ann' },
    { id: 'c', start: 90, duration: 30, text: 'three', speaker: 'Ann' },
  ];
  const captioned = (edit: Edit, items: Caption[], style = DEFAULT_SUBTITLE_STYLE): Edit => ({
    ...edit,
    captions: { style, items },
  });
  const start = captioned(base, [a, b, c]);
  const items = (edit: Edit) => edit.captions!.items;
  const mapItem = (edit: Edit, id: string, change: object): Edit =>
    captioned(
      edit,
      items(edit).map((item) => (item.id === id ? { ...item, ...change } : item)),
      edit.captions!.style,
    );
  const nudge = (edit: Edit) => mapItem(edit, 'b', { start: items(edit)[1].start + 1 });

  it('makes captions turned on, hidden, shown and removed each a step of its own', () => {
    const hidden = (edit: Edit): Edit => ({
      ...edit,
      captions: { ...edit.captions!, hidden: true },
    });
    const shown = (edit: Edit): Edit => {
      const { hidden: _hidden, ...captions } = edit.captions!;
      return { ...edit, captions };
    };
    const removed = (edit: Edit): Edit => {
      const { captions: _captions, ...rest } = edit;
      return rest;
    };
    expect(
      run(base, [
        [0, (edit) => captioned(edit, [a])],
        [10, hidden],
        [20, shown],
        [30, removed],
      ]),
    ).toEqual(['push', 'push', 'push', 'push']);
  });

  it('merges the number changes of a caption nudge, and makes a text edit its own step', () => {
    expect(
      run(start, [
        [0, nudge],
        [10, nudge],
        [20, (edit) => mapItem(edit, 'b', { text: 'dos' })],
        [30, nudge],
      ]),
    ).toEqual(['push', 'merge', 'push', 'push']);
  });

  it('merges a clip drag that carries its captions, as it merges without them', () => {
    const carry = (edit: Edit): Edit => ({
      ...nudge(edit),
      clips: edit.clips.map((clip) =>
        clip.id === 'a' ? { ...clip, start: clip.start + 1 } : clip,
      ),
    });
    expect(
      run(start, [
        [0, carry],
        [10, carry],
        [20, carry],
      ]),
    ).toEqual(['push', 'merge', 'merge']);
  });

  it('merges the number drag of a subtitle style and makes a colour change its own step', () => {
    const style = (edit: Edit, change: object) =>
      captioned(edit, items(edit), { ...edit.captions!.style, ...change });
    expect(
      run(start, [
        [0, (edit) => style(edit, { size: 33 })],
        [10, (edit) => style(edit, { size: 34 })],
        [20, (edit) => style(edit, { color: '#ffcc00' })],
        [30, (edit) => style(edit, { size: 35 })],
      ]),
    ).toEqual(['push', 'merge', 'push', 'push']);
  });

  it('makes a speaker rename across every caption one step, even mid-drag', () => {
    const rename = (edit: Edit): Edit =>
      captioned(
        edit,
        items(edit).map((item) => (item.speaker === 'Ann' ? { ...item, speaker: 'Annie' } : item)),
        edit.captions!.style,
      );
    expect(run(start, [[0, rename]])).toEqual(['push']);
    expect(
      run(start, [
        [0, nudge],
        [10, rename],
        [20, nudge],
      ]),
    ).toEqual(['push', 'push', 'push']);
  });

  it('makes captions split, merged, deleted or rebuilt a step of their own, even mid-drag', () => {
    const split = (edit: Edit) =>
      captioned(
        edit,
        [a, { ...b, duration: 10 }, { ...b, id: 'b2', start: 40, duration: 20 }, c],
        edit.captions!.style,
      );
    const merged = (edit: Edit) => captioned(edit, [a, c], edit.captions!.style);
    const rebuilt = (edit: Edit) =>
      captioned(
        edit,
        items(edit).map((item) => ({ ...item, id: `n-${item.id}` })),
        edit.captions!.style,
      );
    expect(
      run(start, [
        [0, nudge],
        [10, split],
        [20, nudge],
        [30, merged],
        [40, rebuilt],
      ]),
    ).toEqual(['push', 'push', 'push', 'push', 'push']);
  });

  it('ignores a caption edit that is equal in value', () => {
    const same = (edit: Edit) => JSON.parse(JSON.stringify(edit)) as Edit;
    expect(run(start, [[0, same]])).toEqual(['none']);
  });
});
