import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BINDINGS,
  defaultKey,
  press,
  rebind,
  saveBindings,
  savedBindings,
  type Bindings,
} from './shortcuts';

const store = (items: Record<string, string> = {}) => {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items[key] ?? null,
    setItem: (key: string, value: string) => void (items[key] = value),
  });
  return items;
};
afterEach(() => vi.unstubAllGlobals());

const moved = rebind(DEFAULT_BINDINGS, 'razor-tool', 'r') as Bindings;

describe('custom shortcuts', () => {
  it('reads a moved key as its default, and the vacated default as nothing', () => {
    expect(defaultKey(moved, 'r')).toBe('c');
    expect(defaultKey(moved, 'c')).toBe('');
    // Untouched and unbound keys pass through.
    expect(defaultKey(moved, 'v')).toBe('v');
    expect(defaultKey(moved, 'arrowleft')).toBe('arrowleft');
  });

  it('refuses a taken key, a fixed key and a non-character key', () => {
    expect(rebind(DEFAULT_BINDINGS, 'razor-tool', 'v')).toBe('V is taken by Selection tool.');
    // Its own key is not taken by itself.
    expect(rebind(DEFAULT_BINDINGS, 'razor-tool', 'c')).toMatchObject({ 'razor-tool': 'c' });
    // S cuts a focused caption, so it holds no other action.
    for (const key of [' ', '?', 's', 'arrowleft', '', 'f1', '\n', '\t', '\u00a0', '\u200b']) {
      expect(typeof rebind(DEFAULT_BINDINGS, 'razor-tool', key)).toBe('string');
    }
  });

  it('waits past a lone modifier, refuses a modified or taken key, and ends on a move or Escape', () => {
    const none = { shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };
    const at = (key: string, extra = {}) =>
      press(DEFAULT_BINDINGS, 'razor-tool', { ...none, key, ...extra });
    expect(at('Shift', { shiftKey: true })).toBeUndefined();
    expect(at('Tab')).toBeUndefined();
    expect(at('r', { metaKey: true })).toEqual({
      message: 'Press one character key, without Shift, ⌘, Ctrl or Alt. Space, ? and S stay fixed.',
      done: false,
    });
    expect(at('v')).toEqual({ message: 'V is taken by Selection tool.', done: false });
    expect(at('Escape')).toEqual({ message: 'Razor tool keeps its key.', done: true });
    expect(at('R')).toEqual({ message: 'Razor tool is now R.', bindings: moved, done: true });
  });

  it('remembers keys, and falls back to defaults for bad or clashing saves', () => {
    store();
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    saveBindings(moved);
    expect(savedBindings()).toEqual(moved);
    store({ 'clipper.shortcuts': '{"razor-tool":" ","zoom":7}' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    store({ 'clipper.shortcuts': '{"razor-tool":"v"}' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    // A saved set is taken whole or not at all: an upper-case V clashes with Selection's v, and
    // one bad entry drops the good one beside it.
    store({ 'clipper.shortcuts': '{"razor-tool":"V"}' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    store({ 'clipper.shortcuts': '{"razor-tool":"r","zoom":"s"}' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    // A control character or space is no key a person can see or press.
    store({ 'clipper.shortcuts': '{"razor-tool":"\\n","zoom":"r"}' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    store({ 'clipper.shortcuts': '["r"]' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    // An entry left out keeps its default.
    store({ 'clipper.shortcuts': '{"razor-tool":"r"}' });
    expect(savedBindings()).toEqual(moved);
    store({ 'clipper.shortcuts': 'not json' });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
  });

  it('survives a blocked store', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(savedBindings()).toEqual(DEFAULT_BINDINGS);
    expect(() => saveBindings(moved)).not.toThrow();
  });
});
