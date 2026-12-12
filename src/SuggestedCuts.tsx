import { Scissors } from 'lucide-react';
import type { CutsState, VoiceCut } from './edit-suggestions';
import { FPS, timecode } from './timeline-model';
import './suggested-cuts.css';

const EMPTY: Record<Exclude<CutsState, 'ready'>, string> = {
  untranscribed: 'Transcribe a voice source to find fillers and silences.',
  unreadable: 'Could not read the transcript.',
};
const LABEL = { filler: 'Filler', silence: 'Silence' } as const;

const seconds = (cut: VoiceCut) => ((cut.end - cut.start) / FPS).toFixed(1);

// Why there is nothing to list, or null when there is.
const emptyText = (cuts: VoiceCut[], state: CutsState) =>
  state === 'ready' ? (cuts.length ? null : 'No fillers or silences found.') : EMPTY[state];

function CutRow({
  cut,
  onSeek,
  onApply,
}: {
  cut: VoiceCut;
  onSeek: () => void;
  onApply: () => void;
}) {
  const at = timecode(cut.start);
  return (
    <li>
      <button
        type="button"
        className="suggested-cut-seek"
        aria-label={`Go to cut at ${at}`}
        onClick={onSeek}
      >
        <span>{at}</span>
        <small>
          {seconds(cut)} s · {cut.reasons.map((reason) => LABEL[reason]).join(' + ')}
        </small>
      </button>
      <button
        type="button"
        className="suggested-cut-apply"
        aria-label={`Apply cut at ${at}`}
        onClick={onApply}
      >
        Apply
      </button>
    </li>
  );
}

/**
 * The fillers and silences the transcript finds, each with its time, why and an Apply that removes
 * it from every track, and one Apply all. A press on the time seeks to the cut. Display only: the
 * caller owns the edit.
 */
export function SuggestedCuts({
  cuts,
  state,
  onSeek,
  onApply,
  onApplyAll,
}: {
  cuts: VoiceCut[];
  state: CutsState;
  onSeek: (frame: number) => void;
  onApply: (index: number) => void;
  onApplyAll: () => void;
}) {
  const empty = emptyText(cuts, state);
  return (
    <section className="inspector-section suggested-cuts" aria-label="Suggested cuts">
      <h3>
        <span className="zoom-heading">
          <Scissors size={12} aria-hidden="true" /> Suggested cuts
        </span>
        {!empty && <span>{cuts.length}</span>}
      </h3>
      {empty ? (
        <p className="suggested-cuts-empty">{empty}</p>
      ) : (
        <>
          <ol className="suggested-cuts-list">
            {cuts.map((cut, i) => (
              <CutRow
                key={`${cut.start}-${cut.end}`}
                cut={cut}
                onSeek={() => onSeek(cut.start)}
                onApply={() => onApply(i)}
              />
            ))}
          </ol>
          <button type="button" className="suggested-cuts-all" onClick={onApplyAll}>
            Apply all ({cuts.length})
          </button>
        </>
      )}
    </section>
  );
}
