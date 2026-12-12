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

/**
 * `applySync` for a plan made against `planned`, only while `now` is still those clips. Any change
 * since, such as a clip added where a move lands, makes the plan unsafe, so it is refused whole
 * rather than applied over what is there now.
 */
export function applyIfCurrent(planned: Clip[], plan: SyncPlan, now: Clip[]): Clip[] | undefined {
  return now === planned ? applySync(planned, plan) : undefined;
}
