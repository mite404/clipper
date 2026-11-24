import { describe, expect, it, vi } from 'vitest';
import { createFrameStore } from './frame-store';

describe('createFrameStore', () => {
  it('starts at frame 0 and publishes each new frame once to every subscriber', () => {
    const store = createFrameStore();
    const a = vi.fn<() => void>();
    const b = vi.fn<() => void>();
    store.subscribe(a);
    store.subscribe(b);
    expect(store.get()).toBe(0);
    store.set(7);
    store.set(7); // the same frame again: useState would not render, so nobody is told
    expect(store.get()).toBe(7);
    expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1]);
  });

  it('stops telling an unsubscribed listener and lets a listener unsubscribe while notified', () => {
    const store = createFrameStore();
    const gone = vi.fn<() => void>();
    const stay = vi.fn<() => void>();
    const off = store.subscribe(gone);
    store.subscribe(() => off());
    store.subscribe(stay);
    store.set(1);
    store.set(2);
    expect(gone).toHaveBeenCalledTimes(1);
    expect(stay).toHaveBeenCalledTimes(2);
  });

  it('keeps stores apart, so a second editor never moves the first playhead', () => {
    const first = createFrameStore();
    const second = createFrameStore();
    second.set(99);
    expect(first.get()).toBe(0);
  });
});
