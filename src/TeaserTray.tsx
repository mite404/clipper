import { useLayoutEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { FrameRange } from './derive';
import { FPS } from './timeline-model';
import './teaser-tray.css';

const seconds = (frame: number) => (frame / FPS).toFixed(1);

// Whether the list runs past its left or right edge, so a cut-off chip is marked, not just hidden.
function useClipped(ranges: number) {
  const ref = useRef<HTMLOListElement>(null);
  const [clip, setClip] = useState({ start: false, end: false });
  const measure = () => {
    const el = ref.current;
    if (!el) return;
    const next = {
      start: el.scrollLeft > 1,
      end: el.scrollWidth - el.clientWidth - el.scrollLeft > 1,
    };
    setClip((was) => (was.start === next.start && was.end === next.end ? was : next));
  };
  // Chips come and go, and the box resizes with the window.
  useLayoutEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ranges]);
  return { ref, clip, measure };
}

// The chips of the ranges, each removable; a fade at an edge says more are scrolled out of view.
function RangeList({
  ranges,
  busy,
  onRemove,
}: {
  ranges: FrameRange[];
  busy: boolean;
  onRemove: (index: number) => void;
}) {
  const { ref, clip, measure } = useClipped(ranges.length);
  return (
    <ol
      ref={ref}
      className="teaser-ranges"
      onScroll={measure}
      data-clip-start={clip.start || undefined}
      data-clip-end={clip.end || undefined}
    >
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

// The ranges as removable chips, or a hint while there are none.
function Parts(props: { ranges: FrameRange[]; busy: boolean; onRemove: (index: number) => void }) {
  if (!props.ranges.length) return <span className="teaser-empty">No ranges yet</span>;
  return <RangeList {...props} />;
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
