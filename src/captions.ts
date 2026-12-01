import { moveSpan, resizeSpan } from './span-edit';
import { MAX_SPEAKER, MAX_TEXT, cleanLines, isCaptionId, type Caption } from './subtitle-style';
import { sliceText, wordsOf, type Cue, type Draft } from './subtitles';
import { outPoint, splitOffset, timelineAt } from './retime';
import { MAX_FRAMES, covers, type Clip } from './timeline-model';

/** The shortest a caption may be made by a resize, and the shortest remnant a move leaves. */
export const CAPTION_MIN_FRAMES = 6;

type Span = { start: number; end: number };

const endOf = (item: { start: number; duration: number }) => item.start + item.duration;

/** The caption holding a timeline frame, the end being exclusive. */
export function captionAt(items: Caption[], frame: number): Caption | undefined {
  return items.find((item) => covers(item, frame));
}

/**
 * The captions as cues for the SRT and VTT writers or a painter, in time order. `showSpeakers`
 * puts "Name: " before the text of a caption that has a speaker.
 */
export function captionCues(items: Caption[], showSpeakers: boolean): Cue[] {
  return items
    .map((item) => ({
      start: item.start,
      end: endOf(item),
      text: showSpeakers && item.speaker ? `${item.speaker}: ${item.text}` : item.text,
    }))
    .sort((a, b) => a.start - b.start);
}

// The part of a caption between two frames, its text cut in proportion and its place moved by
// `shift`; undefined when none of it is left. Nothing before frame 0 is kept.
function part(item: Caption, id: string, from: number, to: number, shift = 0): Caption | undefined {
  const start = Math.max(item.start, from, -shift);
  const end = Math.min(endOf(item), to, MAX_FRAMES - shift); // → the project file ends at 24 hours
  if (end <= start) return undefined;
  const whole = start === item.start && end === endOf(item);
  const text = whole
    ? item.text
    : sliceText(
        item.text,
        (start - item.start) / item.duration,
        (end - item.start) / item.duration,
      );
  return text ? { ...item, id, start: start + shift, duration: end - start, text } : undefined;
}

/**
 * Split a caption in two at a frame inside it, the right half under `newId`. The text is cut at
 * the word boundary nearest the time proportion, the earlier on a tie, keeping its rows. Both
 * halves keep the speaker and link. No change when the frame is not inside, or the text has one
 * word.
 * @throws {RangeError} When `newId` is not one trimmed line of text, or is the ID of a caption.
 */
export function splitCaption(
  items: Caption[],
  id: string,
  frame: number,
  newId: string,
): Caption[] {
  const item = items.find((i) => i.id === id);
  if (!item || frame <= item.start || frame >= endOf(item)) return items;
  const words = wordsOf(item.text);
  if (words.length < 2) return items;
  if (!isCaptionId(newId) || items.some((i) => i.id === newId))
    throw new RangeError('The new caption ID must be unused and one trimmed line of text.');
  const total = words.reduce((sum, word) => sum + word.to - word.at, 0);
  const wanted = (frame - item.start) / item.duration;
  let best = 1;
  let distance = Infinity;
  let seen = 0;
  for (let k = 1; k < words.length; k++) {
    seen += words[k - 1].to - words[k - 1].at;
    if (Math.abs(seen / total - wanted) < distance) {
      best = k;
      distance = Math.abs(seen / total - wanted);
    }
  }
  const left = {
    ...item,
    duration: frame - item.start,
    text: item.text.slice(0, words[best - 1].to),
  };
  const right = {
    ...item,
    id: newId,
    start: frame,
    duration: endOf(item) - frame,
    text: item.text.slice(words[best].at),
  };
  return items.flatMap((i) => (i === item ? [left, right] : [i]));
}

/**
 * `splitCaption` with the right half named `<id>-<frame>`, then `.2`, `.3` while that is taken,
 * as `splitClip` names clips.
 */
export function splitCaptionAt(items: Caption[], id: string, frame: number): Caption[] {
  let newId = `${id}-${frame}`;
  for (let n = 2; items.some((item) => item.id === newId); n++) newId = `${id}-${frame}.${n}`;
  return splitCaption(items, id, frame, newId);
}

/**
 * Merge a caption with the next one: it then spans both and the gap between, the texts joined as
 * rows. The first caption's link is kept, and its speaker, or the second's when it has none. No
 * change for the last caption or one that is not there.
 * @throws {RangeError} When the joined text is over 4000 characters.
 */
export function mergeCaptions(items: Caption[], id: string): Caption[] {
  const at = items.findIndex((item) => item.id === id);
  if (at < 0 || at === items.length - 1) return items;
  const [first, second] = [items[at], items[at + 1]];
  const text = `${first.text}\n${second.text}`;
  if (text.length > MAX_TEXT)
    throw new RangeError(`The merged caption text is over ${MAX_TEXT} characters.`);
  const speaker = first.speaker ?? second.speaker;
  const merged: Caption = {
    ...first,
    duration: endOf(second) - first.start,
    text,
    ...(speaker !== undefined && { speaker }),
  };
  return [...items.slice(0, at), merged, ...items.slice(at + 2)];
}

function edit(items: Caption[], id: string, change: (item: Caption) => Caption): Caption[] {
  const found = items.find((item) => item.id === id);
  if (!found) throw new RangeError(`There is no caption ${id}.`);
  const next = change(found);
  return JSON.stringify(next) === JSON.stringify(found)
    ? items
    : items.map((item) => (item === found ? next : item));
}

/**
 * The captions with one's text set: lines trimmed and spaces collapsed, blank lines dropped.
 * No change when it already reads that way.
 * @throws {RangeError} When the caption is not there, or the text is empty or over 4000 characters.
 */
export function setCaptionText(items: Caption[], id: string, text: string): Caption[] {
  const clean = cleanLines(text);
  if (clean === '' || clean.length > MAX_TEXT)
    throw new RangeError(`The caption text must be 1 to ${MAX_TEXT} characters.`);
  return edit(items, id, (item) => ({ ...item, text: clean }));
}

// A speaker's name as stored: on one line, spaces collapsed; blank is none.
function nameOf(speaker: string): string {
  const name = speaker.replace(/\s+/g, ' ').trim();
  if (name.length > MAX_SPEAKER)
    throw new RangeError(`The speaker must be at most ${MAX_SPEAKER} characters.`);
  return name;
}

const withSpeaker = (item: Caption, name: string): Caption => {
  const { speaker: _old, ...rest } = item;
  return name ? { ...rest, speaker: name } : rest;
};

/**
 * The captions with one's speaker set to a one-line name, or cleared with a blank one.
 * @throws {RangeError} When the caption is not there, or the name is over 60 characters.
 */
export function setCaptionSpeaker(items: Caption[], id: string, speaker: string): Caption[] {
  const name = nameOf(speaker);
  return edit(items, id, (item) => withSpeaker(item, name));
}

/**
 * The captions with every speaker named `from` renamed `to`, which may be a name already in use,
 * or cleared by a blank one. No change when no one has the name or it stays the same. The caller
 * puts the result in one edit, so the rename is one undo step.
 * @throws {RangeError} When the new name is over 60 characters.
 */
export function renameSpeaker(items: Caption[], from: string, to: string): Caption[] {
  const name = nameOf(to);
  if (name === from || !items.some((item) => item.speaker === from)) return items;
  return items.map((item) => (item.speaker === from ? withSpeaker(item, name) : item));
}

/** The speaker names in use, each once, in order of first use: the pick-list. */
export function speakerNames(items: Caption[]): string[] {
  return [...new Set(items.flatMap((item) => (item.speaker ? [item.speaker] : [])))];
}

// Captions in time order. The same list when they already are.
const inOrder = (items: Caption[]) =>
  items.every((item, i) => i === 0 || items[i - 1].start <= item.start)
    ? items
    : [...items].sort((a, b) => a.start - b.start);

/**
 * Move a caption to a frame, over its neighbours as a zoom does, and keep the list in time order.
 * See `moveSpan`.
 */
export const moveCaption = (items: Caption[], id: string, start: number, total: number) =>
  inOrder(moveSpan(items, id, start, Math.min(total, MAX_FRAMES), CAPTION_MIN_FRAMES));

/**
 * Move one edge of a caption to a frame, over its neighbours as a zoom does, and keep the list in
 * time order. The minimum length `resizeSpan` keeps never takes a caption past 24 hours, so a
 * caption on the last frames stays within them. See `resizeSpan`.
 */
export function resizeCaption(
  items: Caption[],
  id: string,
  edge: 'left' | 'right',
  frame: number,
  total: number,
): Caption[] {
  const sized = resizeSpan(items, id, edge, frame, Math.min(total, MAX_FRAMES), CAPTION_MIN_FRAMES);
  return inOrder(
    sized.map((item) =>
      item.id === id && endOf(item) > MAX_FRAMES
        ? { ...item, duration: Math.max(1, MAX_FRAMES - item.start) }
        : item,
    ),
  );
}

// Draws a new ID for a caption cut from `from` at `tag`, or for a built one (`from` is empty).
type NewId = (from: string, tag: string) => string;

// The captions with `range` cleared: one that crosses an edge keeps its part outside, its text cut
// in proportion, the right part under an ID from `newId`, drawn only when there is such a part.
function clearRange(items: Caption[], range: Span, newId: NewId): Caption[] {
  return items.flatMap((item) => {
    if (endOf(item) <= range.start || item.start >= range.end) return [item];
    const left = part(item, item.id, item.start, range.start);
    const right = part(item, item.id, range.end, endOf(item));
    return [
      left,
      right && { ...right, id: left ? newId(item.id, `-${range.end}`) : item.id },
    ].filter((kept) => kept !== undefined);
  });
}

/**
 * The captions with those in `range` replaced by the `built` ones: a caption that crosses an edge
 * keeps its part outside, its text cut in proportion, the right part under a new ID. Captions that
 * only touch the range are left as they are. An unbounded range is `{ start: 0, end: Infinity }`.
 * `newId(from, tag)` draws each new ID, `from` being the caption cut (empty for a built one) and
 * `tag` a hint such as `-200`.
 * @throws {RangeError} When `newId` returns an ID that is used or not one trimmed line of text.
 */
export function replaceRange(
  existing: Caption[],
  built: Draft[],
  range: Span,
  newId: NewId,
): Caption[] {
  const used = new Set(existing.map((item) => item.id));
  const claim: NewId = (from, tag) => {
    const id = newId(from, tag);
    if (!isCaptionId(id) || used.has(id))
      throw new RangeError('A new caption ID must be unused and one trimmed line of text.');
    used.add(id);
    return id;
  };
  const outside = clearRange(existing, range, claim);
  const fresh = built.map((draft) => ({ ...draft, id: claim('', '') }));
  return [...outside, ...fresh].sort((a, b) => a.start - b.start);
}

const overlap = (a: Span, b: Span): Span | undefined => {
  const [start, end] = [Math.max(a.start, b.start), Math.min(a.end, b.end)];
  return end > start ? { start, end } : undefined;
};

// The span with each cut taken out, as the pieces left.
const minus = (span: Span, cuts: Span[]): Span[] =>
  cuts.reduce<Span[]>(
    (pieces, cut) =>
      pieces.flatMap((piece) => {
        const gone = overlap(piece, cut);
        if (!gone) return [piece];
        return [
          { start: piece.start, end: gone.start },
          { start: gone.end, end: piece.end },
        ].filter((rest) => rest.end > rest.start);
      }),
    [span],
  );

// The whole timeline frame a source position plays at in `clip`. The out point plays at the end of
// the clip's last frame, whatever rounding made of its length.
const playsAt = (clip: Clip, source: number): number =>
  source === outPoint(clip) ? endOf(clip) : Math.round(timelineAt(clip, source));

// The part of a caption between two frames of `before`, moved to where `to` plays the same
// footage. At one speed that is a whole-frame shift, the origin of source frame 0 moving; at
// another, the cut caption is stretched with its footage and its ends rounded to whole frames,
// and what falls before frame 0 or past 24 hours is cut away with its share of the text.
function carry(
  caption: Caption,
  id: string,
  frames: Span,
  before: Clip,
  to: Clip,
): Caption | undefined {
  if ((before.speed ?? 1) === (to.speed ?? 1))
    return part(
      caption,
      id,
      frames.start,
      frames.end,
      Math.round(timelineAt(to, 0) - timelineAt(before, 0)),
    );
  const cut = part(caption, id, frames.start, frames.end);
  if (!cut) return undefined;
  // Unclamped: a caption beyond the footage keeps its timing relative to the clip, not the out point.
  // A frame exactly at the clip's end is its true out point, which rounding can have moved off the
  // speed line; only a frame really off the footage is extrapolated. (The start is exact already.)
  const source = (frame: number) =>
    frame === endOf(before) ? outPoint(before) : splitOffset(before, frame - before.start);
  const place = (frame: number) => playsAt(to, source(frame));
  const [from, to2] = [place(cut.start), place(endOf(cut))];
  const [start, end] = [Math.max(0, from), Math.min(MAX_FRAMES, to2)];
  if (end <= start) return undefined;
  const text =
    start > from || end < to2
      ? sliceText(cut.text, (start - from) / (to2 - from), (end - from) / (to2 - from))
      : cut.text;
  return text ? { ...cut, start, duration: end - start, text } : undefined;
}

// Where a clip shows the source range [from, to), in `before` timeline frames, rounded.
const footage = (before: Clip, clip: Clip): Span => ({
  start: playsAt(before, clip.offset),
  end: playsAt(before, outPoint(clip)),
});

// The captions that follow one changed clip, from `before` to `after`.
function follow(
  caption: Caption,
  before: Clip,
  after: Clip,
  added: Clip[],
  fresh: NewId,
): Caption[] {
  const own = { start: before.start, end: endOf(before) };
  // What `after` still shows, placed where `before` had it.
  const kept = footage(before, after);
  const whole = { start: caption.start, end: endOf(caption) };
  const overOwn = overlap(whole, own);
  const lost = overOwn ? minus(overOwn, [kept]) : [];
  const piece = minus(whole, lost).sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  const stays = piece && carry(caption, caption.id, piece, before, after);
  // Footage cut from this clip may live on in a clip a split or an overwrite made from it.
  const moved = lost.flatMap((gone) =>
    added.flatMap((clip) => {
      const over = overlap(gone, footage(before, clip));
      const made = over && carry(caption, fresh(caption.id, `-${over.start}`), over, before, clip);
      return made ? [{ ...made, clipId: clip.id }] : [];
    }),
  );
  // A caption that moves wholly to one new clip is the same caption, so it keeps its ID.
  return stays
    ? [stays, ...moved]
    : moved.map((made) => (moved.length === 1 ? { ...made, id: caption.id } : made));
}

/**
 * The captions after the clips under them change, so they follow: each caption is linked to the
 * clip it was built from and keeps its place on that clip's footage.
 * - A clip that moved, or rippled, carries its captions by the change in where its source frame 0
 *   plays (`timelineAt(clip, 0)`), so a trim does not move them. A clip retimed to another speed
 *   stretches them with its footage. A hand-moved caption follows from where
 *   it now is.
 * - A trim cuts a caption to the footage the clip still shows, its text in proportion, and drops
 *   it when nothing is left. A caption beyond the clip's span is not touched by a trim.
 * - A split or an overwrite makes new clips of the same origin: the footage a caption loses
 *   from its clip goes, as a caption of its own, to the new clip that now shows it.
 * - A deleted clip takes its captions with it. A clip that did not change leaves its captions as
 *   they are, and so does a caption with no link or one to a clip that was not in `before`.
 * - A caption that moved over a neighbour trims it, its text cut in proportion, so captions never
 *   overlap and none is out of time order.
 *
 * ponytail: a hand-moved caption that crosses a split is relinked from where it was, so it
 * is approximate. Trimmed words are gone for good, not restored by dragging the edge back out.
 */
export function followClips(captions: Caption[], before: Clip[], after: Clip[]): Caption[] {
  const was = new Map(before.map((clip) => [clip.id, clip]));
  const now = new Map(after.map((clip) => [clip.id, clip]));
  // Every ID in the output is reserved up front, so a new one never takes the ID of a caption
  // that is placed later. A new one is `<id>-<frame>`, then `.<n>`, as `splitClip` names clips.
  const taken = new Set(captions.map((caption) => caption.id));
  const fresh: NewId = (id, tag) => {
    for (let n = 1; ; n++) {
      const suffix = n === 1 ? tag : `${tag}.${n}`;
      const next = id + suffix;
      if (!taken.has(next)) {
        taken.add(next);
        return next;
      }
    }
  };
  const staying: Caption[] = [];
  const placed: Caption[] = [];
  let changed = false;
  for (const caption of captions) {
    const clip = caption.clipId === undefined ? undefined : was.get(caption.clipId);
    const next = clip && now.get(clip.id);
    if (!clip) staying.push(caption);
    else if (!next) changed = true; // → the clip is gone
    else if (
      next.start === clip.start &&
      next.offset === clip.offset &&
      next.duration === clip.duration &&
      (next.speed ?? 1) === (clip.speed ?? 1) &&
      outPoint(next) === outPoint(clip)
    )
      staying.push(caption);
    else {
      changed = true;
      const origin = clip.originId ?? clip.id;
      const added = after.filter((c) => !was.has(c.id) && (c.originId ?? c.id) === origin);
      placed.push(...follow(caption, clip, next, added, fresh));
    }
  }
  if (!changed) return captions;
  return placed
    .sort((a, b) => a.start - b.start)
    .reduce(
      (items, caption) =>
        [...clearRange(items, { start: caption.start, end: endOf(caption) }, fresh), caption].sort(
          (a, b) => a.start - b.start,
        ),
      inOrder(staying),
    );
}
