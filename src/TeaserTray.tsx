import { Plus, X } from 'lucide-react';
import type { FrameRange } from './derive';
import { FPS } from './timeline-model';
import './teaser-tray.css';

const seconds = (frame: number) => (frame / FPS).toFixed(1);

// The ranges as removable chips, or a hint while there are none.
function Parts({
  ranges,
  busy,
  onRemove,
}: {
  ranges: FrameRange[];
  busy: boolean;
  onRemove: (index: number) => void;
}) {
  if (!ranges.length) return <span className="teaser-empty">No ranges yet</span>;
  return (
    <ol className="teaser-ranges">
      {ranges.map((range, i) => (
        <li key={i}>
          <span>
            {i + 1}. {seconds(range.start)}–{seconds(range.end)} s
          </span>
          <button
            type="button"
            aria-label={`Remove range ${i + 1}`}
            onClick={() => onRemove(i)}
            disabled={busy}
          >
            <X size={10} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * The ranges of a teaser in the order they were added, with Add range for the timeline's In/Out
 * and Save teaser for the lot. Display only: the ranges live in the caller's state, outside undo
 * and the saved project.
 */
export function TeaserTray({
  ranges,
  canAdd,
  busy,
  onAdd,
  onRemove,
  onSave,
}: {
  ranges: FrameRange[];
  canAdd: boolean;
  busy: boolean;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onSave: () => void;
}) {
  return (
    <section className="teaser-tray" aria-label="Teaser">
      <span className="teaser-title">Teaser</span>
      <Parts ranges={ranges} busy={busy} onRemove={onRemove} />
      <button
        type="button"
        className="teaser-action"
        onClick={onAdd}
        disabled={busy || !canAdd}
        title={canAdd ? undefined : 'Set In and Out first'}
      >
        <Plus size={11} aria-hidden="true" /> Add range
      </button>
      <button
        type="button"
        className="teaser-action"
        onClick={onSave}
        disabled={busy || !ranges.length}
      >
        Save teaser
      </button>
    </section>
  );
}
