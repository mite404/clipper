import { useEffect, useRef } from 'react';
import type { ActiveSpeakerPlan } from './active-speaker';
import type { Clip, Track, TrackDef } from './timeline-model';

/**
 * The angles to cut between and the speaker audio track chosen for each ('' for none), beside the
 * pairing and audio tracks the timeline had when they were planned, and the angles a review marks.
 */
export type SpeakerView = {
  pairs: Record<Track, Track>;
  planned: Record<Track, Track>;
  audio: Track[];
  changed?: Track[];
};

/** A plan's angles and pairing as a fresh view: what is shown is exactly what the planner gets. */
export function speakerView(
  plan: { hide: Track[]; pairs: Record<Track, Track> },
  tracks: TrackDef[],
): SpeakerView {
  const planned = Object.fromEntries(plan.hide.map((a) => [a, plan.pairs[a] ?? '']));
  const audio = tracks.flatMap((t) => (t.kind === 'audio' ? [t.id] : []));
  return { pairs: planned, planned, audio };
}

/**
 * The view to review before cutting when the timeline changed since `view` was planned, else
 * null. An angle whose planned pair changed or whose chosen track is gone takes the new plan's
 * pair and is marked; the other choices stay.
 */
export function reviewSpeakers(view: SpeakerView, now: SpeakerView): SpeakerView | null {
  const angles = Object.keys(now.planned);
  // A changed default, or a chosen speaker track that is gone, takes the new plan's pair.
  const kept = (a: Track) => ['', ...now.audio].includes(view.pairs[a]);
  const changed = angles.filter((a) => view.planned[a] !== now.planned[a] || !kept(a));
  const same =
    !changed.length &&
    Object.keys(view.planned).join() === angles.join() &&
    view.audio.join() === now.audio.join();
  if (same) return null;
  const pairs = Object.fromEntries(
    angles.map((a) => [a, changed.includes(a) ? now.planned[a] : view.pairs[a]]),
  );
  return { ...now, pairs, changed };
}

/** `edit` with the plan's track above every visual track, its clips added and its angles hidden. */
export function speakerEdit<E extends { tracks: TrackDef[]; clips: Clip[] }>(
  edit: E,
  plan: ActiveSpeakerPlan,
): E {
  const top = edit.tracks.map((t) => t.kind).lastIndexOf('visual') + 1;
  const tracks = [...edit.tracks.slice(0, top), plan.track, ...edit.tracks.slice(top)].map((t) =>
    plan.hide.includes(t.id) ? { ...t, hidden: true as const } : t,
  );
  return { ...edit, tracks, clips: [...edit.clips, ...plan.clips] };
}

const CLOSED: SpeakerView = { pairs: {}, planned: {}, audio: [] };

/**
 * Cut to active speaker, asked before anything changes: one select per camera angle for the audio
 * track whose voice puts it on screen, prefilled with the planned pairing. Cut has focus, so Enter
 * confirms and Escape cancels. Display only: the caller holds the pairs, plans and applies.
 */
export function ActiveSpeakerDialog({
  view,
  tracks,
  onPair,
  onApply,
  onClose,
}: {
  view: SpeakerView | null;
  tracks: TrackDef[];
  onPair: (angle: Track, speaker: Track) => void;
  onApply: (view: SpeakerView) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = view !== null;
  useEffect(() => {
    const el = ref.current!;
    if (!open) return el.close();
    if (!el.open) el.showModal();
    el.querySelector<HTMLElement>('[data-autofocus]')!.focus();
  }, [open]);
  const label = (id: Track) => tracks.find((t) => t.id === id)?.label ?? id;
  const audio = tracks.filter((t) => t.kind === 'audio');
  const { pairs, changed } = view ?? CLOSED;
  return (
    <dialog
      ref={ref}
      aria-labelledby="speaker-title"
      className="export-dialog sync-dialog"
      onClose={onClose}
    >
      <h2 id="speaker-title">Cut to active speaker</h2>
      <p>
        A new top track shows each angle while its speaker talks. The angles are hidden; the audio
        stays as it is.
      </p>
      {changed && <p role="alert">The timeline changed. Review the pairing, then Cut.</p>}
      {Object.entries(pairs).map(([angle, speaker]) => (
        // ponytail: inline layout, as styles.css is outside this grant; move it there when touched
        <label key={angle} style={{ display: 'grid', gap: 4, margin: '10px 0', fontSize: 12 }}>
          {label(angle)}
          {changed?.includes(angle) && ' · changed'}
          <select
            className="select"
            aria-label={label(angle)}
            value={speaker}
            aria-invalid={changed?.includes(angle) || undefined}
            onChange={(event) => onPair(angle, event.target.value)}
          >
            <option value="">No speaker</option>
            {audio.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <form method="dialog" className="export-dialog-actions">
        <button className="secondary-button">Cancel</button>
        <button
          className="save-button"
          type="button"
          data-autofocus=""
          onClick={() => view && onApply(view)}
        >
          Cut
        </button>
      </form>
    </dialog>
  );
}
