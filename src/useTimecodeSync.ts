import { useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Asset } from './media';
import type { Edit } from './project';
import { applyIfCurrent, isCurrent } from './sync-apply';
import { readTimecodes, type TimecodeCache } from './sync-read';
import type { SyncView } from './SyncDialog';
import { planTimecodeSync } from './timecode-sync';
import type { Track } from './timeline-model';

const synced = (n: number) => `Synced ${n} clip${n === 1 ? '' : 's'} by timecode.`;

/**
 * Sync with timecode, from the clips picked to the Undo it ends in. `ids` is the selection sync
 * acts on: the primary selected clip plus any clips toggled in beside it, kept apart from the
 * primary selection, which nothing else reads from here. `start` reads the picked sources'
 * timecodes (cached per asset), plans against the clips as they are then and opens the dialog;
 * `apply` is one `change`, refused when the clips are no longer the ones planned against.
 */
export function useTimecodeSync(input: {
  selected: string;
  edit: Edit;
  editRef: MutableRefObject<Edit>;
  assets: Asset[];
  locked: Track[];
  change: (wanted: Edit, discrete?: boolean) => boolean;
  setMessage: (text: string) => void;
  announce: (text: string, failed?: boolean) => void;
}) {
  const { selected, edit, editRef, assets, locked, change, setMessage, announce } = input;
  const [picks, setPicks] = useState<string[]>([]);
  const [view, setView] = useState<SyncView | null>(null);
  const cache = useRef<TimecodeCache>(new Map());
  const reading = useRef(false);
  // Picks that left the timeline drop out here, so nothing is ever cleaned up.
  const ids = useMemo(() => {
    const live = new Set(edit.clips.map((clip) => clip.id));
    return [...new Set([selected, ...picks])].filter((id) => live.has(id));
  }, [selected, picks, edit.clips]);

  const start = async (reference: string) => {
    if (reading.current) return;
    reading.current = true;
    setMessage('Reading timecode…');
    // What the plan stands on, taken now, before the read: the clips as they are, and each
    // source's URL. The read may finish after the timeline or a source has changed.
    const clips = editRef.current.clips;
    const used = new Set(clips.filter((c) => ids.includes(c.id)).map((c) => c.assetId));
    const read = assets.filter((asset) => used.has(asset.id));
    try {
      const timecodes = await readTimecodes(read, cache.current);
      const plan = planTimecodeSync({ clips, selected: ids, reference, timecodes, locked });
      setView({ plan, clips, urls: Object.fromEntries(read.map((a) => [a.id, a.url])) });
      setMessage('');
    } catch (error) {
      announce(`Could not sync by timecode. ${error instanceof Error ? error.message : ''}`, true);
    } finally {
      reading.current = false;
    }
  };

  const apply = () => {
    if (!view) return;
    const clips = applyIfCurrent(view.clips, view.plan, editRef.current.clips, view.urls, assets);
    if (!clips) return; // the dialog says what changed, and its Move is off
    setView(null);
    if (change({ ...editRef.current, clips }, true)) announce(synced(view.plan.moves.length));
  };

  return {
    /** The picked clips, and the gesture that toggles one in. */
    multi: {
      ids,
      onToggle: (id: string) => {
        if (id !== selected)
          setPicks((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));
      },
    },
    /** A plain selection starts over. */
    clearPicks: () => setPicks((all) => (all.length ? [] : all)),
    start,
    dialog: {
      view,
      stale: view !== null && !isCurrent(view.clips, view.urls, edit.clips, assets),
      onApply: apply,
      onClose: () => setView(null),
    },
  };
}
