import { useEffect, useRef } from 'react';
import type { Asset } from './media';
import type { ReadUrls } from './sync-apply';
import type { SyncPlan } from './timecode-sync';
import { FPS, timecode, type Clip, type TrackDef } from './timeline-model';
import './sync-dialog.css';

/**
 * A plan, the clips it was made against and the URLs its timecodes were read from: it applies only
 * while those are still the clips and the sources.
 */
export type SyncView = { plan: SyncPlan; clips: Clip[]; urls: ReadUrls };

type Reason = SyncPlan['unplaced'][number]['reason'];
// Said after a clip's name: "Interview cam has no timecode".
const WHY: Record<Reason, string> = {
  'no-timecode': 'has no timecode',
  retimed: 'is retimed, so its timecode no longer matches its frames',
  'link-disagrees': 'is linked to clips that would move differently',
  'before-start': 'would start before the timeline does',
  'past-end': 'would run past the longest timeline',
  locked: 'is on a locked track',
  occupied: 'would land on a clip that stays',
  'selected-clash': 'would land on another clip being moved',
};

// What the plan's clips are called and where they sit. Every ID in a plan is one of its clips.
type Names = {
  name: (id: string) => string;
  lane: (id: string) => string;
  start: (id: string) => number;
};

function namesOf({ clips }: SyncView, assets: Asset[], tracks: TrackDef[]): Names {
  const byId = new Map(clips.map((c) => [c.id, c]));
  const assetName = new Map(assets.map((a) => [a.id, a.name]));
  const laneName = new Map(tracks.map((t) => [t.id, t.label]));
  return {
    name: (id) => assetName.get(byId.get(id)!.assetId) ?? 'Missing media',
    lane: (id) => laneName.get(byId.get(id)!.track) ?? '',
    start: (id) => byId.get(id)!.start,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

// How far a move goes: "1.50 s later (45 frames)".
function shift(frames: number) {
  const size = `${(Math.abs(frames) / FPS).toFixed(2)} s`;
  return `${size} ${frames > 0 ? 'later' : 'earlier'} (${plural(Math.abs(frames), 'frame')})`;
}

const moving = (n: number) =>
  n === 1
    ? '1 clip moves to play when it was recorded.'
    : `${n} clips move to play when they were recorded.`;

// The one sentence that says what the plan comes to.
function headline({ plan }: SyncView, name: (id: string) => string) {
  const own = plan.unplaced.find((u) => u.clipId === plan.reference);
  const ref = name(plan.reference);
  if (own) return `${ref} ${WHY[own.reason]}, so nothing can be placed against it.`;
  if (plan.moves.length) return `${ref} stays put. ${moving(plan.moves.length)}`;
  return plan.unplaced.length ? 'Nothing can be moved.' : 'These clips already line up.';
}

// How many clips of a moving link the selection did not name: they move along.
function riders({ plan, clips }: SyncView) {
  const going = new Set(plan.moves.map((m) => m.clipId));
  const links = new Set(clips.flatMap((c) => (going.has(c.id) && c.linkId ? [c.linkId] : [])));
  return clips.filter((c) => c.linkId && links.has(c.linkId) && !going.has(c.id)).length;
}

function MoveList({ view, names }: { view: SyncView; names: Names }) {
  const { moves } = view.plan;
  if (!moves.length) return null;
  return (
    <ul className="sync-list" aria-label="Clips that move">
      {moves.map((move) => (
        <li key={move.clipId}>
          <strong>{names.name(move.clipId)}</strong> <small>{names.lane(move.clipId)}</small>
          <span>
            {timecode(names.start(move.clipId))} to {timecode(move.start)}
          </span>
          <span>{shift(move.start - names.start(move.clipId))}</span>
        </li>
      ))}
    </ul>
  );
}

function StayList({ view, names }: { view: SyncView; names: Names }) {
  const stays = view.plan.unplaced.filter((u) => u.clipId !== view.plan.reference);
  if (!stays.length) return null;
  return (
    <ul className="sync-list sync-stays" aria-label="Clips that stay">
      {stays.map((u) => (
        <li key={u.clipId}>
          <strong>{names.name(u.clipId)}</strong> <small>{names.lane(u.clipId)}</small>
          <span>Stays: {WHY[u.reason]}.</span>
        </li>
      ))}
    </ul>
  );
}

function Notes({ view, stale }: { view: SyncView; stale: boolean }) {
  const along = riders(view);
  return (
    <>
      {along > 0 && <p>{plural(along, 'linked clip')} you did not select move along with them.</p>}
      {stale && (
        <p role="alert" className="sync-stale">
          The timeline changed since this plan was made. Close this and sync again.
        </p>
      )}
    </>
  );
}

// Move has focus when there is something to move, so Enter confirms and Escape cancels.
function Actions({
  moves,
  stale,
  onApply,
}: {
  moves: number;
  stale: boolean;
  onApply: () => void;
}) {
  return (
    <form method="dialog" className="export-dialog-actions">
      <button className="secondary-button" data-autofocus={moves ? undefined : ''}>
        {moves ? 'Cancel' : 'Close'}
      </button>
      {moves > 0 && (
        <button
          className="save-button"
          type="button"
          data-autofocus=""
          disabled={stale}
          onClick={onApply}
        >
          Move {plural(moves, 'clip')}
        </button>
      )}
    </form>
  );
}

// A modal dialog that is open while `view` is set, with focus on its [data-autofocus] control.
function useModal(view: SyncView | null) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!view) return el.close();
    if (!el.open) el.showModal();
    el.querySelector<HTMLElement>('[data-autofocus]')!.focus();
  }, [view]);
  return ref;
}

function Body(props: { view: SyncView; assets: Asset[]; tracks: TrackDef[]; stale: boolean }) {
  const { view, stale } = props;
  const names = namesOf(view, props.assets, props.tracks);
  return (
    <>
      <p>{headline(view, names.name)}</p>
      <MoveList view={view} names={names} />
      <StayList view={view} names={names} />
      <Notes view={view} stale={stale} />
    </>
  );
}

/**
 * What syncing by timecode would do, always shown before anything moves: the clips that move with
 * where from and to, how many linked clips ride along, and the clips that stay with why. Move
 * has focus, so Enter confirms and Escape cancels. A plan made against clips that have since
 * changed cannot be applied. With nothing to move there is only Close. Display only: the caller
 * applies the plan.
 */
export function SyncDialog({
  view,
  stale,
  onApply,
  onClose,
  ...rest
}: {
  view: SyncView | null;
  assets: Asset[];
  tracks: TrackDef[];
  stale: boolean;
  onApply: () => void;
  onClose: () => void;
}) {
  const dialog = useModal(view);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="sync-title"
      className="export-dialog sync-dialog"
      onClose={onClose}
    >
      <h2 id="sync-title">Sync with timecode</h2>
      {view && <Body view={view} stale={stale} {...rest} />}
      <Actions moves={view?.plan.moves.length ?? 0} stale={stale} onApply={onApply} />
    </dialog>
  );
}
