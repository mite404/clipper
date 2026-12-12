import type { SyncPlan } from './timecode-sync';
import type { Clip } from './timeline-model';

/**
 * The clips with a sync plan applied: every moving clip, and the unselected members of its link,
 * placed at once. All of them are lifted before any is put down, so one landing on a spot another
 * is leaving is never cut, and no move overwrites anything: the planner has already refused any
 * move that would land on a clip that stays or on another mover. The same list back when nothing
 * moves, and the clips that stay keep their identity.
 * @throws {RangeError} When a move names a clip that is not in `clips`.
 */
export function applySync(clips: Clip[], plan: SyncPlan): Clip[] {
  const to = new Map(plan.moves.map(({ clipId, start }) => [clipId, start]));
  const delta = new Map<string, number>(); // link ID → frames its members move by
  for (const [id, start] of to) {
    const clip = clips.find((c) => c.id === id);
    if (!clip) throw new RangeError(`Sync moves ${id}, which is not on the timeline.`);
    if (clip.linkId) delta.set(clip.linkId, start - clip.start);
  }
  const moved = clips.map((c) => {
    const start = to.get(c.id) ?? c.start + (delta.get(c.linkId ?? '') ?? 0);
    return start === c.start ? c : { ...c, start };
  });
  return moved.some((c, i) => c !== clips[i]) ? moved : clips;
}

/** The URL each source had when its timecode was read, by asset ID. */
export type ReadUrls = Record<string, string>;

/**
 * Whether a plan is still safe: `now` is the very clip list it was planned against (`planned`,
 * taken when the sync began, before any await) and every source whose timecode was read still has
 * the URL it was read from. A relinked, reopened or removed source reads differently now.
 */
export function isCurrent(
  planned: Clip[],
  read: ReadUrls,
  now: Clip[],
  assets: { id: string; url: string }[],
): boolean {
  const same = (id: string, url: string) => assets.some((a) => a.id === id && a.url === url);
  return now === planned && Object.entries(read).every(([id, url]) => same(id, url));
}

/**
 * `applySync` for a plan made against `planned`, only while `isCurrent`. Any change since, such as
 * a clip added where a move lands or a source relinked, makes the plan unsafe, so it is refused
 * whole rather than applied over what is there now.
 */
export function applyIfCurrent(
  planned: Clip[],
  plan: SyncPlan,
  now: Clip[],
  read: ReadUrls,
  assets: { id: string; url: string }[],
): Clip[] | undefined {
  return isCurrent(planned, read, now, assets) ? applySync(planned, plan) : undefined;
}
