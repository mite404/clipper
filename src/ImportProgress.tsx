import { useSyncExternalStore } from 'react';

/** Where an import stands: the file being read (0-based of `total`) and how much of it is decoded. */
export type ImportProgress = { name: string; position: number; total: number; ratio: number };

/** The progress and cancel of one import at a time, readable outside React state like the playhead. */
export type ImportStore = {
  get: () => ImportProgress | null;
  /** Starts an import of `total` files; → the signal to read them with. */
  begin: (total: number) => AbortSignal;
  /** Moves the bar; a change under one percent of the whole notifies nobody. */
  report: (position: number, name: string, ratio: number) => void;
  end: () => void;
  /** Aborts the signal; the files already read stay. */
  cancel: () => void;
  subscribe: (listener: () => void) => () => void;
};

// The share of the whole import done, to a percent.
const overall = ({ position, total, ratio }: ImportProgress) =>
  Math.round(((position + ratio) / total) * 100) / 100;

/** One store per editor, so only the strip below re-renders as an import advances. */
export function createImportStore(): ImportStore {
  let progress: ImportProgress | null = null;
  let abort: AbortController | null = null;
  const listeners = new Set<() => void>();
  const set = (next: ImportProgress | null) => {
    progress = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: () => progress,
    begin: (total) => {
      abort = new AbortController();
      set({ name: '', position: 0, total, ratio: 0 });
      return abort.signal;
    },
    report: (position, name, ratio) => {
      if (!progress) return;
      const next = { ...progress, name, position, ratio };
      if (next.name !== progress.name || overall(next) !== overall(progress)) set(next);
    },
    end: () => {
      abort = null;
      set(null);
    },
    cancel: () => abort?.abort(),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The import's status strip, in the export strip's look; nothing while no import runs. */
export function ImportProgressStrip({ importing }: { importing: ImportStore }) {
  const progress = useSyncExternalStore(importing.subscribe, importing.get);
  if (!progress) return null;
  return (
    <div className="export-progress" role="status">
      Importing {progress.name} · {progress.position + 1} of {progress.total}
      <progress aria-label="Import progress" max="1" value={overall(progress)} />
      <button className="text-button" onClick={importing.cancel}>
        Cancel import
      </button>
    </div>
  );
}
