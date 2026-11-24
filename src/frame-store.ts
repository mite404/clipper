import { createElement, useSyncExternalStore, type ComponentType } from 'react';
import { timecode } from './timeline-model';

/** The playhead frame the editor last painted, readable and subscribable outside React state. */
export type FrameStore = {
  get: () => number;
  /** Publishes a frame; the same frame again notifies nobody, as `useState` would not render. */
  set: (frame: number) => void;
  subscribe: (listener: () => void) => () => void;
};

/** One store per editor, so a remounted App starts at frame 0 and two Apps never share a playhead. */
export function createFrameStore(): FrameStore {
  let frame = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => frame,
    set: (next) => {
      if (Object.is(next, frame)) return;
      frame = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * Re-renders the caller only when `select(frame)` changes, so a primitive such as the zoom under the
 * playhead costs a render at its boundaries instead of one per tick.
 */
export function useFrame<T = number>(store: FrameStore, select?: (frame: number) => T): T {
  return useSyncExternalStore(store.subscribe, () =>
    select ? select(store.get()) : (store.get() as T),
  );
}

/** The transport's timecode readout; only it re-renders as frames tick. */
export function Timecode({ frames }: { frames: FrameStore }) {
  return createElement('span', { 'data-testid': 'timecode' }, timecode(useFrame(frames)));
}

/** Gives a component that takes a `frame` prop that frame from the store, without its parent. */
export function withFrame<P extends { frame: number }>(Component: ComponentType<P>) {
  return function AtFrame({ frames, ...rest }: Omit<P, 'frame'> & { frames: FrameStore }) {
    return createElement(Component, { ...rest, frame: useFrame(frames) } as unknown as P);
  };
}
