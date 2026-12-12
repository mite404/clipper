import { followClips, replaceRange } from './captions';
import type { Edit } from './project';
import { buildCaptions, voiceUses } from './subtitles';
import { DEFAULT_SUBTITLE_STYLE, type Caption } from './subtitle-style';
import type { Track } from './timeline-model';

/** The edit with its captions' items replaced; the style and the hidden flag stay. */
export const withCaptionItems = (edit: Edit, items: Caption[]): Edit => ({
  ...edit,
  captions: { style: DEFAULT_SUBTITLE_STYLE, ...edit.captions, items },
});

/**
 * `proposed` with its captions carried along with the clips that changed: a caption follows the
 * voice clip it was built from when that clip moves, is cut with it and goes with it when it is
 * deleted. A change that sets the captions itself is left as it is.
 */
export function followCaptions(current: Edit, proposed: Edit): Edit {
  const { captions } = proposed;
  if (!captions || captions !== current.captions || proposed.clips === current.clips)
    return proposed;
  return withCaptionItems(proposed, followClips(captions.items, current.clips, proposed.clips));
}

/**
 * The edit with captions built from the dialogue of the audible voice tracks, in `range` or, with
 * none, the whole timeline. Captions there are replaced; those outside it stay.
 * @returns The edit and how many captions were built; 0 when there is no dialogue to caption.
 * @throws {RangeError} When the range is not usable by `buildCaptions`.
 */
export function createCaptions(
  edit: Edit,
  muted: Track[],
  solo: Track[],
  sources: Parameters<typeof voiceUses>[4],
  range: { start: number; end: number } | null,
): { edit: Edit; count: number } {
  const uses = voiceUses(edit.clips, edit.tracks, muted, solo, sources);
  const built = buildCaptions(uses, {}, range ?? undefined);
  if (!built.length) return { edit, count: 0 };
  const existing = edit.captions?.items ?? [];
  // The one place IDs are minted, for a built caption and for the right remnant of a cut one alike:
  // never one an existing caption, or one minted before, already has.
  const used = new Set(existing.map((item) => item.id));
  let n = 0;
  const items = replaceRange(existing, built, range ?? { start: 0, end: Infinity }, (from, tag) => {
    let id = `${from}${tag}`;
    if (from) for (let k = 2; used.has(id); k++) id = `${from}${tag}.${k}`;
    else while (used.has((id = `caption-${++n}`)));
    used.add(id);
    return id;
  });
  return { edit: withCaptionItems(edit, items), count: built.length };
}
