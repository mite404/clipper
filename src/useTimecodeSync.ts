import { useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Asset } from './media';
import type { Edit } from './project';
import { applyIfCurrent, isCurrent } from './sync-apply';
import { readTimecodes, type TimecodeCache } from './sync-read';
import { syncInWorker } from './sync';
import type { SyncMode, SyncView } from './SyncDialog';
import { planTimecodeSync } from './timecode-sync';
import type { Clip, Track } from './timeline-model';

const BY: Record<SyncMode, string> = { timecode: 'timecode', audio: 'audio' };
const synced = (n: number, mode: SyncMode) =>
  `Synced ${n} clip${n === 1 ? '' : 's'} by ${BY[mode]}.`;

/**
 * Sync with timecode or audio waveforms, from the clips picked to the Undo it ends in. `ids` is the selection sync
 * acts on: the primary selected clip plus any clips toggled in beside it, kept apart from the
 * primary selection, which nothing else reads from here. `start` plans against the clips as they
 * are then, from the picked sources' timecodes (cached per asset) or, in a worker, their audio,
 * and opens the dialog, at once for audio so Cancel can stop the worker; `apply` is one `change`,
 * refused when the clips are no longer the ones planned against.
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
  const [mode, setMode] = useState<SyncMode>('timecode');
  const [planning, setPlanning] = useState<AbortController | null>(null);
  const cache = useRef<TimecodeCache>(new Map());
  const reading = useRef(false);
  // Picks that left the timeline drop out here, so nothing is ever cleaned up.
  const ids = useMemo(() => {
    const live = new Set(edit.clips.map((clip) => clip.id));
    return [...new Set([selected, ...picks])].filter((id) => live.has(id));
  }, [selected, picks, edit.clips]);

  // How each mode plans against `clips`: from the picked sources' timecodes, read now, or from
  // their audio, matched in a worker with the dialog open so Cancel can stop it.
  const planners = {
    timecode: async (clips: Clip[], reference: string, read: Asset[]) => {
      setMessage('Reading timecode…');
      const timecodes = await readTimecodes(read, cache.current);
      return planTimecodeSync({ clips, selected: ids, reference, timecodes, locked });
    },
    audio: (clips: Clip[], reference: string, _read: Asset[], controller: AbortController) => {
      setPlanning(controller);
      const peaks = Object.fromEntries(assets.map((a) => [a.id, a.peaks]));
      return syncInWorker({ clips, selected: ids, reference, peaks, locked }, controller.signal);
    },
  };
  // Says why a sync failed; a cancelled one needs no word.
  const failed = (by: SyncMode, error: unknown, signal: AbortSignal) => {
    if (signal.aborted) return;
    announce(`Could not sync by ${BY[by]}. ${error instanceof Error ? error.message : ''}`, true);
  };

  const start = async (reference: string, by: SyncMode = 'timecode') => {
    if (reading.current) return;
    reading.current = true;
    setMode(by);
    const controller = new AbortController();
    // What the plan stands on, taken now, before the read: the clips as they are, and each
    // source's URL. The read may finish after the timeline or a source has changed.
    const clips = editRef.current.clips;
    const used = new Set(clips.filter((c) => ids.includes(c.id)).map((c) => c.assetId));
    const read = assets.filter((asset) => used.has(asset.id));
    try {
      const plan = await planners[by](clips, reference, read, controller);
      setView({ plan, clips, urls: Object.fromEntries(read.map((a) => [a.id, a.url])) });
      setMessage('');
    } catch (error) {
      failed(by, error, controller.signal);
    } finally {
      reading.current = false;
      setPlanning(null);
    }
  };

  const apply = () => {
    if (!view) return;
    // Applying reads only the moves, which both kinds of plan share.
    const plan = { reference: view.plan.reference, moves: view.plan.moves, unplaced: [] };
    const clips = applyIfCurrent(view.clips, plan, editRef.current.clips, view.urls, assets);
    if (!clips) return; // the dialog says what changed, and its Move is off
    setView(null);
    if (change({ ...editRef.current, clips }, true)) announce(synced(view.plan.moves.length, mode));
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
      mode,
      view,
      planning: planning !== null,
      stale: view !== null && !isCurrent(view.clips, view.urls, edit.clips, assets),
      onApply: apply,
      onClose: () => {
        planning?.abort();
        setView(null);
      },
    },
  };
}
