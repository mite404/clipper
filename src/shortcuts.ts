// The editor's single-key actions and the keys a person moved them to. The keydown handler still
// matches each action's default key: a press goes through defaultKey first, so moving Razor to R
// makes R read as C and leaves C doing nothing.

/** The actions a person can move to another key, each with its default key and Shortcuts text. */
export const ACTIONS = [
  { id: 'rewind', key: 'j', label: 'Rewind · repeat for 2× / 4× (silent)' },
  { id: 'pause', key: 'k', label: 'Pause' },
  { id: 'play', key: 'l', label: 'Play · repeat for 2× / 4×' },
  { id: 'select-tool', key: 'v', label: 'Selection tool' },
  {
    id: 'razor-tool',
    key: 'c',
    label: 'Razor tool · hover to preview the cut frame, click to cut',
  },
  { id: 'zoom', key: 'b', label: 'Create zoom at playhead (4 seconds)' },
  {
    id: 'select-clip',
    key: 'x',
    label: 'Select the clip under the playhead · the selected track, else the topmost video',
  },
  {
    id: 'trim-start',
    key: '[',
    label: "Trim the selected clip's start to the playhead · no ripple",
  },
  { id: 'trim-end', key: ']', label: "Trim the selected clip's end to the playhead · no ripple" },
  { id: 'chapter', key: 'm', label: 'Mark a chapter · Delete removes the selected one' },
  { id: 'zoom-out', key: '-', label: 'Zoom the timeline out · the display only, never a clip' },
  { id: 'zoom-in', key: '=', label: 'Zoom the timeline in' },
  { id: 'zoom-fit', key: '\\', label: 'Fit the whole timeline in view' },
  { id: 'mark-in', key: 'i', label: 'Mark in · on the source or the timeline' },
  { id: 'mark-out', key: 'o', label: 'Mark out · on the source or the timeline' },
] as const;

/** One action's id. */
export type ActionId = (typeof ACTIONS)[number]['id'];
/** Each action's current key, as a lowercased KeyboardEvent.key. */
export type Bindings = Record<ActionId, string>;

/** Every action on its default key. */
export const DEFAULT_BINDINGS = Object.fromEntries(ACTIONS.map((a) => [a.id, a.key])) as Bindings;

const STORE = 'clipper.shortcuts';
// Space plays, ? opens the command menu and S cuts a focused caption, so none can hold an action.
const FIXED = [' ', '?', 's'];
// Presses that are not a key to bind: a modifier waits for the key it modifies, Tab moves on.
const PASS = ['Shift', 'Meta', 'Control', 'Alt', 'AltGraph', 'CapsLock', 'Tab'];
const REFUSED =
  'Press one character key, without Shift, ⌘, Ctrl or Alt. Space, ? and S stay fixed.';

// A key as a press reads it: one visible lower-case character that holds no fixed meaning, so
// never a control character, a format character or white space.
const bindable = (key: unknown): key is string =>
  typeof key === 'string' &&
  /^[^\s\p{C}]$/u.test(key) &&
  key === key.toLowerCase() &&
  !FIXED.includes(key);
const short = (label: string) => label.split(' · ')[0];

/** How a key shows in the Shortcuts dialog. */
export const keyName = (key: string) => key.toUpperCase();

/** An action's name without its notes, as the Shortcuts dialog's buttons and messages say it. */
export const actionName = (id: ActionId) => short(ACTIONS.find((a) => a.id === id)!.label);

/**
 * The default key a press of `key` stands for, which the keydown handler matches: a moved action's
 * key gives its default, a default key whose action moved away gives '', any other key itself.
 */
export function defaultKey(bindings: Bindings, key: string): string {
  const action = ACTIONS.find((a) => bindings[a.id] === key);
  if (action) return action.key;
  return ACTIONS.some((a) => a.key === key) ? '' : key;
}

// The key a press in the Shortcuts dialog asks to bind: undefined for a press that binds nothing
// (see PASS), '' for a key held with a modifier, which no action takes.
function pressedKey(event: Press): string | undefined {
  if (PASS.includes(event.key)) return undefined;
  const modified = event.shiftKey || event.metaKey || event.ctrlKey || event.altKey;
  return modified ? '' : event.key.toLowerCase();
}

type Press = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>;

/**
 * What a press does while the Shortcuts dialog waits for action `id`'s new key: undefined for a
 * press that binds nothing yet (a lone modifier, Tab), else the message to show, the new
 * bindings when the key moved, and whether the wait is over (moved, or Escape kept the old key).
 */
export function press(
  bindings: Bindings,
  id: ActionId,
  event: Press,
): { message: string; bindings?: Bindings; done: boolean } | undefined {
  const key = pressedKey(event);
  if (key === undefined) return undefined;
  if (key === 'escape') return { message: `${actionName(id)} keeps its key.`, done: true };
  const next = rebind(bindings, id, key);
  if (typeof next === 'string') return { message: next, done: false };
  return { message: `${actionName(id)} is now ${keyName(key)}.`, bindings: next, done: true };
}

/** `bindings` with action `id` moved to `key`, or the reason it cannot move there. */
export function rebind(bindings: Bindings, id: ActionId, key: string): Bindings | string {
  if (!bindable(key)) return REFUSED;
  const holder = ACTIONS.find((a) => a.id !== id && bindings[a.id] === key);
  if (holder) return `${keyName(key)} is taken by ${short(holder.label)}.`;
  return { ...bindings, [id]: key };
}

/**
 * The keys saved on this device, taken whole: an entry left out keeps its default, but any entry
 * that is unknown, not a key, or shares a key with another action drops the set for the defaults,
 * as does blocked storage.
 */
export function savedBindings(): Bindings {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    if (typeof saved !== 'object' || saved === null || Array.isArray(saved))
      return DEFAULT_BINDINGS;
    const bindings = { ...DEFAULT_BINDINGS, ...saved } as Bindings;
    const valid =
      Object.keys(bindings).length === ACTIONS.length &&
      Object.values(bindings).every(bindable) &&
      new Set(Object.values(bindings)).size === ACTIONS.length;
    return valid ? bindings : DEFAULT_BINDINGS;
  } catch {
    return DEFAULT_BINDINGS;
  }
}

/** Remember the keys for next time. A blocked store only loses the memory, never the keys. */
export function saveBindings(bindings: Bindings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(bindings));
  } catch {
    // Private browsing or a full quota: the keys still hold for this session.
  }
}
