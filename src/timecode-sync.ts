// CLIP-26: Sync with timecode, as a plan the editor shows before it moves anything. Pure: the
// editor reads each source's timecode with `readTimecode`, asks, then applies the moves as one Undo.
import type { TimecodeResult } from './timecode';
import { FPS, MAX_FRAMES, type Clip, type Track } from './timeline-model';

/** Why a selected clip stays where it is. A clip without timecode is left to audio sync. */
type Reason =
  | 'no-timecode'
  | 'retimed'
  | 'link-disagrees'
  | 'before-start'
  | 'past-end'
  | 'locked'
  | 'occupied'
  | 'selected-clash';

/**
 * What syncing would do: each clip's new start in whole timeline frames, with `residual`, the
 * frames its true position lies past that start (under half a frame either way), and the clips
 * that stay, with why. Unselected members of a moved clip's link move by the same amount, as in a
 * drag, and are not listed. A clip already in place is in neither list.
 */
export type SyncPlan = {
  reference: string;
  moves: { clipId: string; start: number; residual: number }[];
  unplaced: { clipId: string; reason: Reason }[];
};

// A link, or a clip without one, with the whole-frame moves its placed members ask for.
type Link = { members: Clip[]; deltas: Set<number> };
// A link that moves as one, where it lands.
type Move = { members: Clip[]; landed: Clip[]; delta: number };
// Marks every selected member of a link as staying, for one reason.
type Refuse = (members: Clip[], reason: Reason) => void;

const DAY = 86_400 * FPS; // frames

// The shortest way round the clock from one time of day to another, in frames within ±12 h.
const around = (frames: number) => ((((frames + DAY / 2) % DAY) + DAY) % DAY) - DAY / 2;

const overlaps = (a: Clip, b: Clip) =>
  a.track === b.track && a.start < b.start + b.duration && b.start < a.start + a.duration;

const lands = (move: Move, others: Clip[]) =>
  move.landed.some((c) => others.some((o) => overlaps(c, o)));

// The time of day of a clip's first shown frame, in frames, or why it has none.
// ponytail: a 29.97 NDF `tmcd` time counts real seconds (label × 1.001) while a recorder's `bext`
// may count from the label, which would put a jam-synced pair 3.6 s apart per hour of timecode.
// Checked on synthetic files only; a real camera and recorder pair is the fixture to add.
function recorded(clip: Clip, timecodes: Record<string, TimecodeResult>): number | Reason {
  const tc = timecodes[clip.assetId];
  if (!tc?.found) return 'no-timecode';
  if ((clip.speed ?? 1) !== 1) return 'retimed';
  return clip.offset + tc.seconds * FPS;
}

// Each link among `ref` and the selection once, with the moves its placed members ask for. The
// reference asks for none, so a link holding it moves only if nothing else in it would.
function linksOf(clips: Clip[], ref: Clip, selected: Clip[], at: Map<string, number>): Link[] {
  const links = new Map<string, Link>();
  for (const clip of [ref, ...selected]) {
    // Tagged, so a lone clip `a` and a link whose ID is `#a` never share a key.
    const key = clip.linkId === undefined ? `clip:${clip.id}` : `link:${clip.linkId}`;
    if (links.has(key)) continue;
    const members = clip.linkId ? clips.filter((c) => c.linkId === clip.linkId) : [clip];
    const asked = (c: Clip) =>
      c === ref ? [0] : at.has(c.id) ? [Math.round(at.get(c.id)!) - c.start] : [];
    links.set(key, { members, deltas: new Set(members.flatMap(asked)) });
  }
  return [...links.values()];
}

// The links that would move, each refused whole when its members disagree, a member is retimed,
// would leave the timeline or sits on a locked lane. Members without timecode ride with their link.
function movesOf(links: Link[], locked: Track[], refuse: Refuse, rides: Refuse): Move[] {
  return links.flatMap(({ members, deltas }) => {
    if (deltas.size > 1) refuse(members, 'link-disagrees');
    const [delta = 0] = deltas;
    if (deltas.size !== 1 || delta === 0) return [];
    const landed = members.map((c) => ({ ...c, start: c.start + delta }));
    if (members.some((c) => (c.speed ?? 1) !== 1)) refuse(members, 'retimed');
    else if (landed.some((c) => c.start < 0)) refuse(members, 'before-start');
    else if (landed.some((c) => c.start + c.duration > MAX_FRAMES)) refuse(members, 'past-end');
    else if (members.some((c) => locked.includes(c.track))) refuse(members, 'locked');
    else {
      rides(members, 'no-timecode');
      return [{ members, landed, delta }];
    }
    return [];
  });
}

// The moves left once none lands on anything. A refused move stays and may block another, so it
// repeats: first against clips that stay, then, when none is blocked, among the moves.
function settled(moves: Move[], clips: Clip[], refuse: Refuse): Move[] {
  for (;;) {
    const going = new Set(moves.flatMap(({ members }) => members.map((c) => c.id)));
    const stays = clips.filter((c) => !going.has(c.id));
    const occupied = moves.filter((move) => lands(move, stays));
    const blocked = occupied.length
      ? occupied
      : moves.filter((move) =>
          lands(
            move,
            moves.flatMap((o) => (o === move ? [] : o.landed)),
          ),
        );
    if (!blocked.length) return moves;
    for (const move of blocked)
      refuse(move.members, occupied.length ? 'occupied' : 'selected-clash');
    moves = moves.filter((move) => !blocked.includes(move));
  }
}

/**
 * Where each selected clip goes so it plays at the moment it was recorded, against `reference`,
 * which stays put: the time of day its file started plus its source offset, the difference
 * rounded to a whole frame. Nothing is ever overwritten. A clip that would land on a clip that is
 * not moving, or on another moving clip, stays, as do clips without timecode, retimed clips,
 * moves onto or off locked lanes or off the timeline, and links whose clips disagree. Without
 * timecode on the reference, or with the reference retimed, every selected clip stays for that
 * reason. Both lists keep the selection's order.
 * @throws {RangeError} When `reference` is not one of `clips`.
 */
export function planTimecodeSync(input: {
  clips: Clip[];
  selected: string[];
  reference: string;
  /** What `readTimecode` returned for each source, by asset ID. */
  timecodes: Record<string, TimecodeResult>;
  locked: Track[];
  /**
   * `time-of-day` (the default) takes the short way round midnight, as timecode labels wrap.
   * `relative` is for start times measured against one recording, such as an audio match, which
   * never wrap.
   */
  clock?: 'time-of-day' | 'relative';
}): SyncPlan {
  const { clips, reference, timecodes, locked } = input;
  const wrap = input.clock === 'relative' ? (frames: number) => frames : around;
  const ref = clips.find((c) => c.id === reference);
  if (!ref) throw new RangeError(`The reference clip ${reference} is not on the timeline.`);
  const selected = input.selected.flatMap((id) => clips.filter((c) => c.id === id && c !== ref));
  const anchor = recorded(ref, timecodes);
  if (typeof anchor !== 'number')
    return {
      reference,
      moves: [],
      unplaced: [ref, ...selected].map((c) => ({ clipId: c.id, reason: anchor })),
    };

  const at = new Map<string, number>(); // clip ID → exact new start, in frames
  const refused = new Map<string, Reason>();
  for (const clip of selected) {
    const own = recorded(clip, timecodes);
    if (typeof own === 'number') at.set(clip.id, ref.start + wrap(own - anchor));
    else refused.set(clip.id, own);
  }
  const picked = new Set(selected.map((c) => c.id));
  const refuse: Refuse = (members, reason) => {
    for (const c of members) if (picked.has(c.id)) refused.set(c.id, reason);
  };
  const rides: Refuse = (members) => {
    for (const c of members) refused.delete(c.id);
  };
  const moves = settled(
    movesOf(linksOf(clips, ref, selected, at), locked, refuse, rides),
    clips,
    refuse,
  );

  const delta = new Map(moves.flatMap((m) => m.members.map((c) => [c.id, m.delta] as const)));
  return {
    reference,
    moves: selected.flatMap((c) => {
      if (!delta.has(c.id)) return [];
      const to = at.get(c.id) ?? c.start + delta.get(c.id)!;
      const start = Math.round(to);
      return [{ clipId: c.id, start, residual: to - start }];
    }),
    unplaced: selected.flatMap((c) =>
      refused.has(c.id) ? [{ clipId: c.id, reason: refused.get(c.id)! }] : [],
    ),
  };
}
