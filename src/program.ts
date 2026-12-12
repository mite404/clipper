import { rebaseMasks } from './derive';
import { validateMask, type Mask } from './masks';
import type { Edit } from './project';
import type { Caption } from './subtitle-style';
import { MAX_FRAMES, type Clip, type TrackDef, type Zoom } from './timeline-model';

/** One piece of a program: an edit and how many frames it takes, as `sliceEdit` returns them. */
export type ProgramPart = { edit: Edit; frames: number };

const fail = (message: string): never => {
  throw new RangeError(message);
};

const endOf = (item: { start: number; duration: number }) => item.start + item.duration;

type Namer = (name: string) => string;

// Hands out names no earlier part took: the name itself when free, else `<name>.2`, `.3`, as
// `splitClip` suffixes a taken right half. One old name always gets one new name, so an ID, a
// split's origin and a caption's link inside a part stay the same name.
function namer(taken: Set<string>): Namer {
  const names = new Map<string, string>();
  return (name) => {
    const known = names.get(name);
    if (known !== undefined) return known;
    let fresh = name;
    for (let n = 2; taken.has(fresh); n++) fresh = `${name}.${n}`;
    taken.add(fresh);
    names.set(name, fresh);
    return fresh;
  };
}

function checkPart({ edit, frames }: ProgramPart, index: number): void {
  const where = `Part ${index + 1}`;
  if (!Number.isInteger(frames) || frames < 1) fail(`${where} must be a whole number of frames.`);
  const content = [...edit.clips, ...edit.zooms, ...(edit.captions?.items ?? [])];
  if (content.some((item) => endOf(item) > frames))
    fail(`${where} has content past its ${frames} frames.`);
}

// The registry of every part, tracks matched by ID, in order of first appearance.
// ponytail: the first part's settings (gain, pan, label, eye) win for a track a later part repeats.
function mergeTracks(tracks: TrackDef[]): TrackDef[] {
  const merged = new Map<string, TrackDef>();
  for (const track of tracks) {
    const known = merged.get(track.id);
    if (!known) merged.set(track.id, track);
    else if (known.kind !== track.kind || rolesDiffer(known, track))
      fail(`Track ${track.id} is a different kind of track in two parts.`);
  }
  return [...merged.values()];
}

// Whether two visual tracks of one ID paint in different places.
const rolesDiffer = (a: TrackDef, b: TrackDef) =>
  a.kind === 'visual' && b.kind === 'visual' && a.role !== b.role;

type Names = { id: Namer; link: Namer; caption: Namer };
type Moved = {
  clips: Clip[];
  zooms: Zoom[];
  items: Caption[];
  chapters: NonNullable<Edit['chapters']>;
  masks: Mask[];
};

// A part's content moved to `by` and renamed through the program's namespaces. Clips are named
// first, so an origin, a zoom or a caption link that means a clip gets that clip's new name.
function move(edit: Edit, frames: number, by: number, names: Names): Moved {
  const clips = edit.clips.map(({ originId, linkId, ...clip }) => ({
    ...clip,
    id: names.id(clip.id),
    start: clip.start + by,
    ...(originId !== undefined && { originId: names.id(originId) }),
    ...(linkId !== undefined && { linkId: names.link(linkId) }),
  }));
  const zooms = edit.zooms.map((zoom) => ({
    ...zoom,
    id: names.id(zoom.id),
    start: zoom.start + by,
  }));
  const items = (edit.captions?.items ?? []).map(({ clipId, ...item }) => ({
    ...item,
    id: names.caption(item.id),
    start: item.start + by,
    ...(clipId !== undefined && { clipId: names.id(clipId) }),
  }));
  const chapters = (edit.chapters ?? [])
    .filter((chapter) => chapter.frame < frames)
    .map((chapter) => ({ ...chapter, frame: chapter.frame + by }));
  // Cut to the part first, so a mask never covers the next part's frames.
  const masks = rebaseMasks(edit.masks, { start: 0, end: frames }).map((mask) =>
    validateMask({ ...mask, id: names.id(mask.id), start: mask.start + by }),
  );
  return { clips, zooms, items, chapters, masks };
}

/**
 * Join edits end to end into one edit, the program, and say where each part starts.
 *
 * Every part is copied in, so the program shares nothing with its parts and later changes to them
 * never reach it: a teaser is a copy of a range, not a live reference. Clips, zooms, chapters and
 * captions move by the part's start, and a chapter at or past its part's end is dropped. Masks are
 * cut to their part and moved with it, so a repeated range gets its own copies. The
 * program has every part's tracks, matched by ID.
 *
 * Names stay unique: the first part keeps its IDs, and a later part's clip, zoom, split origin,
 * link or caption name that an earlier part uses takes a `.n` suffix, with caption links
 * following. Without it a shared `linkId` would join clips of two parts, and a split's origin
 * would match another part's clip.
 *
 * ponytail: hard cuts only, parts butt end to end; a crossfade needs a fade field on clips.
 * ponytail: one layout for the program, the first part's; per-segment layouts wait on CLIP-23's
 * `layoutAt`.
 *
 * @returns The program and the frame each part starts at.
 * @throws {RangeError} When there are no parts, a part's frames are not whole or end before its
 * content does, the program passes 24 hours, parts differ in `layout.aspect`, or a track ID is two
 * kinds of track.
 */
export function assembleProgram(parts: ProgramPart[]): { edit: Edit; starts: number[] } {
  if (!parts.length) fail('A program needs at least one part.');
  parts.forEach(checkPart);
  if (parts.reduce((sum, part) => sum + part.frames, 0) > MAX_FRAMES)
    fail('A program cannot pass 24 hours.');
  // ponytail: one aspect per program; mixing 16:9, square and 9:16 parts needs reframing first.
  if (parts.some((part) => part.edit.layout.aspect !== parts[0].edit.layout.aspect))
    fail('Every part of a program needs the same aspect.');

  const [ids, links, captions] = [new Set<string>(), new Set<string>(), new Set<string>()];
  let at = 0;
  const starts: number[] = [];
  const moved = parts.map(({ edit, frames }) => {
    const copy = structuredClone(edit);
    const names = { id: namer(ids), link: namer(links), caption: namer(captions) };
    starts.push(at);
    const part = move(copy, frames, at, names);
    at += frames;
    return { ...part, copy };
  });
  const first = moved.find((part) => part.copy.captions)?.copy.captions;
  const chapters = moved.flatMap((part) => part.chapters);
  const masks = moved.flatMap((part) => part.masks);
  return {
    starts,
    edit: {
      clips: moved.flatMap((part) => part.clips),
      zooms: moved.flatMap((part) => part.zooms),
      layout: moved[0].copy.layout,
      tracks: mergeTracks(moved.flatMap((part) => part.copy.tracks)),
      ...(chapters.length && { chapters }),
      ...(masks.length && { masks }),
      // ponytail: one caption style (and hidden flag) per program, the first part's that has any.
      ...(first && { captions: { ...first, items: moved.flatMap((part) => part.items) } }),
    },
  };
}
