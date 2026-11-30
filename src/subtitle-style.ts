import { MAX_FRAMES } from './timeline-model';

/** Where the subtitle block sits on the stage. */
export const SUBTITLE_POSITIONS = ['bottom', 'middle', 'top'] as const;

/** How a project's burned-in subtitles look: one style for the whole project. */
export type SubtitleStyle = {
  /** Text height in stage pixels (the 1280 x 720 edit stage), whole numbers. */
  size: number;
  /** Text colour, #rrggbb. */
  color: string;
  /** Opacity of the black backing box behind the text, 0 for none to 1 for solid. */
  backing: number;
  position: (typeof SUBTITLE_POSITIONS)[number];
  /** Put "Name: " before the text of a segment that has a speaker. */
  showSpeaker: boolean;
};

export const SUBTITLE_LIMITS = { size: { min: 16, max: 96 }, backing: { min: 0, max: 1 } };

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  size: 32,
  color: '#ffffff',
  backing: 0.6,
  position: 'bottom',
  showSpeaker: false,
};

const HEX = /^#[0-9a-f]{6}$/i;

function fail(field: string, rule: string): never {
  throw new Error(`subtitleStyle${field} ${rule}`);
}

function pick<V>(
  raw: Record<string, unknown>,
  key: keyof SubtitleStyle,
  ok: (v: unknown) => v is V,
  rule: string,
  fallback: V,
): V {
  const value = raw[key];
  if (value === undefined) return fallback;
  if (!ok(value)) fail(`.${key}`, rule);
  return value;
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * A subtitle style from untrusted JSON, such as a project file. Absent fields take the default, so
 * a file without a style opens with it. Types are checked before any value is read.
 * @throws {Error} When the value is not an object, has a field outside SubtitleStyle, or a value
 * outside its limits. Every message starts with `subtitleStyle`.
 */
export function parseSubtitleStyle(value: unknown): SubtitleStyle {
  if (value === undefined) return { ...DEFAULT_SUBTITLE_STYLE };
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    fail('', 'must be an object.');
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).find((key) => !Object.hasOwn(DEFAULT_SUBTITLE_STYLE, key));
  if (unknown !== undefined) fail('', `has unknown field ${unknown}.`);
  const { size, backing } = SUBTITLE_LIMITS;
  const d = DEFAULT_SUBTITLE_STYLE;
  return {
    size: pick(
      raw,
      'size',
      (v): v is number => isNumber(v) && Number.isInteger(v) && v >= size.min && v <= size.max,
      `must be a whole number from ${size.min} to ${size.max}.`,
      d.size,
    ),
    color: pick(
      raw,
      'color',
      (v): v is string => typeof v === 'string' && HEX.test(v),
      'must be #rrggbb.',
      d.color,
    ),
    backing: pick(
      raw,
      'backing',
      (v): v is number => isNumber(v) && v >= backing.min && v <= backing.max,
      `must be from ${backing.min} to ${backing.max}.`,
      d.backing,
    ),
    position: pick(
      raw,
      'position',
      (v): v is SubtitleStyle['position'] => (SUBTITLE_POSITIONS as readonly unknown[]).includes(v),
      `must be ${SUBTITLE_POSITIONS.join(', ')}.`,
      d.position,
    ),
    showSpeaker: pick(
      raw,
      'showSpeaker',
      (v): v is boolean => typeof v === 'boolean',
      'must be true or false.',
      d.showSpeaker,
    ),
  };
}

/** The longest a caption's text, and a speaker's name, may be. */
export const MAX_TEXT = 4000;
export const MAX_SPEAKER = 60;

/**
 * Whether a value may be a clip ID, by the clip parser's own rule (`string()` in project.ts): any
 * string that is not blank, with no length limit. A clip's ID grows by `-<frame>` with every split
 * of its right half, so a caption's link must take any ID a project accepts, never cut or capped.
 */
const isClipId = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/**
 * Whether a value may be a caption's ID: a clip ID that is also one trimmed line, so adding
 * `-<frame>` and `.<n>` as `splitClip` does always makes another. No length limit.
 */
export const isCaptionId = (value: unknown): value is string =>
  isClipId(value) && value === value.replace(/\s+/g, ' ').trim();

/** Text as captions keep it: each line's spaces collapsed and trimmed, blank lines dropped. */
export function cleanLines(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * One caption: a stored subtitle on the timeline in whole frames, edited like any clip. `clipId`
 * is the voice clip it was built from, which it follows when that clip moves.
 */
export type Caption = {
  id: string;
  start: number;
  duration: number;
  text: string;
  speaker?: string;
  clipId?: string;
};

/**
 * A sequence's captions. Absent from the edit means none. `items` are in time order and never
 * overlap. `hidden` keeps them but draws none.
 */
export type Captions = { style: SubtitleStyle; items: Caption[]; hidden?: true };

function refuse(path: string, rule: string): never {
  throw new Error(`${path} ${rule}`);
}

function objectOf(value: unknown, path: string, allowed: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return refuse(path, 'must be an object.');
  const raw = value as Record<string, unknown>;
  const bad = Object.keys(raw).find((key) => !allowed.includes(key));
  if (bad !== undefined) refuse(path, `has unknown field ${bad}.`);
  return raw;
}

function frameField(value: unknown, path: string, min: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
    refuse(path, `must be a whole number of frames from ${min}.`);
  return value;
}

// A string that is already clean, within a limit; `lines` lets it have several.
function textField(value: unknown, path: string, max: number, lines: boolean): string {
  const clean =
    typeof value === 'string' && (lines ? cleanLines(value) : value.replace(/\s+/g, ' ').trim());
  if (typeof value !== 'string' || value === '' || clean !== value)
    refuse(path, lines ? 'must be trimmed lines of text.' : 'must be one trimmed line of text.');
  if (value.length > max) refuse(path, `must be at most ${max} characters.`);
  return value;
}

function captionOf(value: unknown, path: string): Caption {
  const raw = objectOf(value, path, ['id', 'start', 'duration', 'text', 'speaker', 'clipId']);
  if (!isCaptionId(raw.id)) refuse(`${path}.id`, 'must be one trimmed line of text.');
  const { id } = raw;
  const start = frameField(raw.start, `${path}.start`, 0);
  const duration = frameField(raw.duration, `${path}.duration`, 1);
  if (start + duration > MAX_FRAMES) refuse(path, 'must end within 24 hours.');
  return {
    id,
    start,
    duration,
    text: textField(raw.text, `${path}.text`, MAX_TEXT, true),
    ...(raw.speaker !== undefined && {
      speaker: textField(raw.speaker, `${path}.speaker`, MAX_SPEAKER, false),
    }),
    ...(raw.clipId !== undefined && {
      clipId: isClipId(raw.clipId)
        ? raw.clipId
        : refuse(`${path}.clipId`, 'must be a nonempty string.'),
    }),
  };
}

/**
 * The captions from untrusted JSON, such as a project file. An absent style is the default.
 * @throws {Error} When the value is not an object with `items` an array, has a field it does not
 * know, an item is not whole frames inside 24 hours with trimmed text up to 4000 characters and a
 * speaker up to 60, two items share an ID, or items are out of order or overlap. Messages start
 * with `captions`, or `subtitleStyle` for the style.
 */
export function parseCaptions(value: unknown): Captions {
  const raw = objectOf(value, 'captions', ['style', 'items', 'hidden']);
  if (!Array.isArray(raw.items)) refuse('captions.items', 'must be an array.');
  if (raw.hidden !== undefined && raw.hidden !== true)
    refuse('captions.hidden', 'must be true when present.');
  const items = raw.items.map((item, i) => captionOf(item, `captions.items[${i}]`));
  items.forEach((item, i) => {
    if (items.findIndex((other) => other.id === item.id) !== i)
      refuse(`captions.items[${i}].id`, 'must be unique.');
    const before = items[i - 1];
    if (before && before.start + before.duration > item.start)
      refuse(`captions.items[${i}]`, 'must start after the caption before it ends.');
  });
  return {
    style: parseSubtitleStyle(raw.style),
    items,
    ...(raw.hidden === true && { hidden: true as const }),
  };
}
