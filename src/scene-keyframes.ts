import { frameTime, getDecl, getTiming, setDecl, setTiming } from './scene';
import { curveAt, ZOOM_CURVES, type ZoomCurve } from './timeline-model';
import { characterCount } from './typed-text';
import { typingLane, typingRanges, type TypingRange, type TypingLane } from './typing-ranges';

// Reveal is a mask: how much of the layer shows, from its left edge. A wipe, not typed text.
const common = ['position', 'scale', 'opacity', 'reveal'] as const;
const PROPERTIES = [...common, 'type'] as const;
/** Only text layers can type on. */
export const propertiesFor = (id: string, tracks?: Tracks): readonly Property[] =>
  id.startsWith('text-') ? trackedProperties(tracks) : common;
function trackedProperties(tracks?: Tracks): readonly Property[] {
  return tracks?.ranges.length
    ? [...common, ...tracks.ranges.map((r) => typingLane(r.id))]
    : PROPERTIES;
}
/** What each lane is called on screen. The scene file and the code keep the key: `reveal`. */
const LANE_NAMES = {
  position: 'position',
  scale: 'scale',
  opacity: 'opacity',
  reveal: 'mask reveal',
  type: 'txt animate',
} as const;
export type Property = (typeof PROPERTIES)[number] | TypingLane;
/** All character ranges use the same percentage controls and animation rules. */
export const laneKind = (p: Property) =>
  p in LANE_NAMES ? (p as keyof typeof LANE_NAMES) : 'type';
/** Disambiguate independent ranges on the same layer. */
export function laneName(p: Property, tracks?: Tracks, fallback: string = LANE_NAMES[laneKind(p)]) {
  const r = tracks?.ranges.find((r) => typingLane(r.id) === p);
  return r && tracks!.ranges.length > 1
    ? `txt animate ${r.from === r.to ? 'empty' : `${r.from + 1}–${r.to}`}`
    : fallback;
}
type Key = { time: number; values: number[] };
type Tracks = Record<Property, Key[]> & {
  curves: Record<Property, ZoomCurve>;
  ranges: TypingRange[];
};

// Position keeps the attribute, wrapper and CSS delimiters of previously saved slides.
const attr = (p: Property) => (p === 'position' ? 'data-points' : `data-${p}-points`);
const wrapperAttr = 'data-position-wrapper';
const ordered = (a: Key, b: Key) => a.time - b.time;

function readKeys(track: Element, property: Property): Key[] {
  const count = property === 'position' ? 2 : 1;
  return (track.getAttribute(attr(property)) ?? '')
    .split(';')
    .flatMap((row) => {
      const [time = NaN, ...values] = row.split(',').map(Number);
      return time >= 0 &&
        Number.isFinite(time) &&
        values.length === count &&
        values.every(Number.isFinite)
        ? [{ time, values }]
        : [];
    })
    .sort(ordered);
}

function readCurve(track: Element, property: Property): ZoomCurve {
  const values = track.getAttribute(`data-${property}-curve`)?.split(',').map(Number);
  if (values?.length !== 4 || !values.every((v) => v >= 0 && v <= 1)) return ZOOM_CURVES.Linear;
  return [values[0]!, values[1]!, values[2]!, values[3]!];
}

function readTracks(el: Element): Tracks {
  const layer = el.querySelector(':scope > [data-layer-id]');
  const ranges = layer?.id.startsWith('text-')
    ? typingRanges(el, characterCount(layer.textContent))
    : [];
  const tracks: Tracks = {
    ranges,
    position: readKeys(el, 'position'),
    scale: readKeys(el, 'scale'),
    opacity: readKeys(el, 'opacity'),
    reveal: readKeys(el, 'reveal'),
    type: readKeys(el, 'type'),
    curves: {
      position: readCurve(el, 'position'),
      scale: readCurve(el, 'scale'),
      opacity: readCurve(el, 'opacity'),
      reveal: readCurve(el, 'reveal'),
      type: readCurve(el, 'type'),
    },
  };
  for (const { id } of ranges) {
    const p = typingLane(id);
    tracks[p] = readKeys(el, p);
    tracks.curves[p] = readCurve(el, p);
  }
  return tracks;
}

export function propertyTracks(html: string) {
  const tracks = new Map<string, Tracks>();
  if (!html.includes(wrapperAttr)) return tracks;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll(`.scene [${wrapperAttr}]`))
    tracks.set(el.getAttribute(wrapperAttr)!, readTracks(el));
  return tracks;
}

export function valuesAt(keys: Key[], time: number, curve: ZoomCurve, base: number[]) {
  const i = keys.findIndex((key) => key.time >= time);
  if (i < 0) return keys.at(-1)?.values ?? base;
  const end = keys[i]!,
    start = keys[i - 1];
  if (!start) return end.values;
  const t = curveAt(curve, (time - start.time) / (end.time - start.time));
  return start.values.map((value, axis) => value + (end.values[axis]! - value) * t);
}

function laneCss(property: Property, tracks: Tracks, id: string) {
  const keys = tracks[property];
  const first = keys[0];
  if (!first) return [];
  const span = keys.at(-1)!.time - first.time;
  const name = `clipper-${property}-${id}`;
  const stops = keys.map(({ time, values: [v, y] }) => {
    // Divide first so the final stop is exactly 100%, even for fractional frame times.
    const at = span ? `${((time - first.time) / span) * 100}%` : 'from, to';
    const declarations =
      property === 'position'
        ? `left: ${v}px; top: ${y}px;`
        : property === 'reveal'
          ? `clip-path: inset(0 ${100 - v!}% 0 0);`
          : laneKind(property) === 'type'
            ? `--clipper-typed: ${v};`
            : `${property}: ${v! / 100};`;
    return `${at} { ${declarations} }`;
  });
  return [
    {
      rule: `@keyframes ${name} {\n${stops.join('\n')}\n}`,
      animation: `${name} ${span || 1}s cubic-bezier(${tracks.curves[property].join(',')}) ${first.time}s both`,
      inherit:
        property === 'position'
          ? 'left: inherit !important; top: inherit !important;'
          : `${property === 'reveal' ? 'clip-path' : property === 'type' ? '--clipper-typed' : property}: inherit !important;`,
    },
  ];
}

function writeCss(style: Element, uid: string, tracks: Tracks) {
  const id = CSS.escape(uid);
  const start = `/* clipper position ${encodeURIComponent(uid)} */`,
    end = '/* end clipper position */';
  const css = style.textContent ?? '';
  const from = css.indexOf(start),
    to = css.indexOf(end, from);
  const kept = from >= 0 && to >= 0 ? css.slice(0, from) + css.slice(to + end.length) : css;
  const lanes = PROPERTIES.flatMap((p) => laneCss(p, tracks, id));
  const selector = `[${wrapperAttr}="${id}"]`;
  const extra = tracks.ranges
    .filter((r) => r.id !== 0)
    .flatMap((r) => {
      const p = typingLane(r.id);
      return laneCss(p, tracks, id).flatMap((l) => [
        l.rule,
        `${selector} [data-typing-group="${p}"] {animation:${l.animation};}`,
      ]);
    });
  const rules = [
    start,
    ...lanes.map((l) => l.rule),
    ...extra,
    `${selector} { display: contents; animation: ${lanes.map((l) => l.animation).join(', ')}; }`,
    `${selector} > [data-layer-id] { ${lanes.map((l) => l.inherit).join(' ')} }`,
    end,
  ];
  style.textContent = kept + (lanes.length || extra.length ? rules.join('\n') : '');
}

/** The animation every clip runs: the layer rests hidden and is visible only while its clip plays. */
const CLIP = 'clipper-clip';

/** The frames layer `id` is on screen for, when the scene gives it a clip. Its keyframes live inside. */
export function clipOf(html: string, id: string, fps: number) {
  return getDecl(html, `#${id}`, 'animation-name')?.split(',')[0]?.trim() === CLIP
    ? getTiming(html, id, fps)
    : undefined;
}

// Keep a legacy entrance as a second animation when the author adds a typing track.
function withClip(
  html: string,
  id: string,
  start: number,
  end: number,
  fps: number,
  keepEntrance: boolean,
) {
  const sel = `#${id}`;
  const entrance = keepEntrance && getDecl(html, sel, 'animation-name');
  const fields = [
    ['name', CLIP, 'none'],
    ['duration', frameTime(end - start, fps), '0s'],
    ['delay', frameTime(start, fps), '0s'],
    ['fill-mode', 'forwards', 'both'],
    ['timing-function', 'linear', 'ease'],
  ];
  for (const [name, clip, fallback] of fields) {
    const key = `animation-${name}`;
    html = setDecl(
      html,
      sel,
      key,
      clip + (entrance ? `, ${getDecl(html, sel, key) ?? fallback}` : ''),
    );
  }
  html = setDecl(html, sel, 'visibility', 'hidden');
  return html.includes('@keyframes clipper-clip')
    ? html
    : html.replace(
        '</style>',
        '@keyframes clipper-clip {from {visibility:visible} to {visibility:hidden}}\n</style>',
      );
}

/** Convert a named typing entrance to editable keys; unrelated stepped motion stays unchanged. */
export function convertTyping(
  html: string,
  layers: Iterable<Element>,
  frames: number,
  fps: number,
) {
  const converted: {
    layer: string;
    animation: string;
    lane: 'type';
    start: number;
    end: number;
  }[] = [];
  for (const el of layers) {
    if (!el.id.startsWith('text-')) continue;
    const motion = getDecl(html, `#${el.id}`, 'animation-name') ?? '';
    const stepped = /^steps\(/i.test(getDecl(html, `#${el.id}`, 'animation-timing-function') ?? '');
    if (
      !/^(typewriter|type[-_]?on|typing|typed[-_]?out)$/i.test(motion) &&
      !(motion === 'type' && stepped)
    )
      continue;
    const timing = getTiming(html, el.id, fps)!;
    const start = Math.min(frames - 1, Math.max(0, timing.start)),
      end = Math.min(frames - 1, Math.max(start, timing.end));
    const existing = keySpan(propertyTracks(html).get(el.getAttribute('data-layer-id')!), fps);
    html = withClip(html, el.id, Math.min(start, existing?.start ?? start), frames, fps, false);
    const uid = el.getAttribute('data-layer-id')!;
    for (const [frame, value] of [
      [start, 0],
      [end, 100],
    ] as const)
      html = editProperty(html, uid, 'type', { frame, values: [value], fps });
    converted.push({ layer: el.id, animation: motion, lane: 'type', start, end });
  }
  return { html, converted };
}

// The frames a layer's keyframes span across all its lanes.
function keySpan(tracks: Tracks | undefined, fps: number) {
  const frames = trackedProperties(tracks)
    .flatMap((p) => tracks?.[p] ?? [])
    .map((k) => Math.round(k.time * fps));
  return frames.length ? { start: Math.min(...frames), end: Math.max(...frames) } : undefined;
}

// Every keyframe of layer `uid`, `by` frames later.
function shiftKeys(html: string, uid: string, by: number, fps: number) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const wrapper = doc.querySelector(`.scene [${wrapperAttr}="${CSS.escape(uid)}"]`);
  const style = doc.querySelector('style');
  if (!wrapper || !style) return html;
  for (const property of trackedProperties(readTracks(wrapper))) {
    const keys = readKeys(wrapper, property);
    if (!keys.length) continue;
    wrapper.setAttribute(
      attr(property),
      keys.map((k) => [(Math.round(k.time * fps) + by) / fps, ...k.values].join(',')).join(';'),
    );
  }
  writeCss(style, uid, readTracks(wrapper));
  return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
}

/**
 * Moves or trims layer `id`'s clip to `start`..`end`, in frames. A moved clip carries its
 * keyframes with it; a trimmed one stops at its outermost keyframes, so none is left outside it.
 * A layer animated by CSS alone has no clip yet: its animation window is set as before.
 */
export function setClip(
  html: string,
  id: string,
  uid: string,
  start: number,
  end: number,
  fps: number,
) {
  const was = clipOf(html, id, fps);
  if (!was) return setTiming(html, id, start, end, fps);
  const moved = end - start === was.end - was.start ? start - was.start : 0;
  const shifted = moved ? shiftKeys(html, uid, moved, fps) : html;
  const keys = keySpan(propertyTracks(shifted).get(uid), fps);
  return setTiming(
    shifted,
    id,
    Math.min(start, keys?.start ?? start),
    Math.max(end, keys ? keys.end + 1 : end),
    fps,
  );
}

type Change =
  | { curve: ZoomCurve }
  | { frame: number; fps: number; values: number[] | null; from?: number };

function changeLane(wrapper: Element, property: Property, change: Change) {
  if ('curve' in change) {
    wrapper.setAttribute(`data-${property}-curve`, change.curve.join(','));
    return;
  }
  const keys = readKeys(wrapper, property).filter(
    (k) => ![change.from, change.frame].includes(Math.round(k.time * change.fps)),
  );
  if (change.values) keys.push({ time: change.frame / change.fps, values: change.values });
  if (!keys.length) wrapper.removeAttribute(`data-${property}-curve`);
  wrapper.setAttribute(
    attr(property),
    keys
      .sort(ordered)
      .map((k) => [k.time, ...k.values].join(','))
      .join(';'),
  );
}

function insideClip(change: Change, clip: ReturnType<typeof clipOf>, keys: Key[]) {
  if (!clip || !('frame' in change) || !change.values) return change;
  const frame = Math.min(clip.end - 1, Math.max(clip.start, change.frame));
  if (change.from === undefined) return frame === change.frame ? change : undefined;
  if (frame !== change.from && keys.some((k) => Math.round(k.time * change.fps) === frame)) return;
  return { ...change, frame };
}

function validTyping(layer: Element, change: Change) {
  if (!layer.id.startsWith('text-')) return false;
  if (!('values' in change) || !change.values) return true;
  const [percent] = change.values;
  return percent !== undefined && percent >= 0 && percent <= 100;
}

function trackWrapper(layer: Element, uid: string) {
  if (layer.parentElement?.getAttribute(wrapperAttr) === uid) return layer.parentElement;
  const wrapper = layer.ownerDocument.createElement('span');
  wrapper.setAttribute(wrapperAttr, uid);
  layer.replaceWith(wrapper);
  wrapper.append(layer);
  return wrapper;
}

export function editProperty(html: string, uid: string, property: Property, change: Change) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const layer = doc.querySelector(`.scene [data-layer-id="${CSS.escape(uid)}"]`);
  const style = doc.querySelector('style');
  if (!layer || !style) return html;
  const clip = 'frame' in change ? clipOf(html, layer.id, change.fps) : undefined;
  if (laneKind(property) === 'type') {
    if (!validTyping(layer, change)) return html;
    if (!clip && 'frame' in change && change.values) {
      const total = Math.max(
        1,
        Math.round(
          Number(layer.closest('.scene')?.getAttribute('data-duration') || 10) * change.fps,
        ),
      );
      return editProperty(
        withClip(html, layer.id, 0, total, change.fps, true),
        uid,
        property,
        change,
      );
    }
  }
  // Keyframes live inside the layer's clip: a new one outside it is refused, and a dragged one
  // stops at the clip's edge.
  const wrapper = trackWrapper(layer, uid);
  const bounded = insideClip(change, clip, readKeys(wrapper, property));
  if (!bounded) return html;
  changeLane(wrapper, property, bounded);
  const tracks = readTracks(wrapper);
  writeCss(style, uid, tracks);
  if (!wrapper.hasAttribute('data-typing-ranges') && !PROPERTIES.some((p) => tracks[p].length))
    wrapper.replaceWith(...wrapper.childNodes);
  return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
}

/** Apply character bounds without retiming keys. A new range copies its source's timing once. */
export function setTypingRanges(
  html: string,
  uid: string,
  ranges: TypingRange[],
  source: TypingLane = 'type',
) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const layer = doc.querySelector(`[data-layer-id="${CSS.escape(uid)}"]`);
  if (!layer || !layer.id.startsWith('text-')) return html;
  const wrapper = trackWrapper(layer, uid);
  for (const { id } of readTracks(wrapper).ranges) {
    if (ranges.some((r) => r.id === id)) continue;
    const p = typingLane(id);
    wrapper.removeAttribute(attr(p));
    wrapper.removeAttribute(`data-${p}-curve`);
  }
  for (const { id } of ranges) {
    const p = typingLane(id);
    if (!wrapper.hasAttribute(attr(p))) {
      wrapper.setAttribute(attr(p), wrapper.getAttribute(attr(source)) ?? '');
      const curve = wrapper.getAttribute(`data-${source}-curve`);
      if (curve) wrapper.setAttribute(`data-${p}-curve`, curve);
    }
  }
  wrapper.setAttribute(
    'data-typing-ranges',
    ranges.map((r) => [r.id, r.from, r.to].join(',')).join(';'),
  );
  wrapper.style.display = 'contents';
  writeCss(doc.querySelector('style')!, uid, readTracks(wrapper));
  return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
}
