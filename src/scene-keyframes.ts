import {
  frameTime,
  getDecl,
  getTiming,
  rateFps,
  sceneRate,
  setDecl,
  setTiming,
  toFrames,
  toNumber,
} from './scene';
import { animationRules, readEntrance, type sampleSceneStyles } from './scene-animation';
import { serialize, sourceRoot } from './scene-source';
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
  if (values?.length !== 4 || !values.every(Number.isFinite)) return ZOOM_CURVES.Linear;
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
  const doc = sourceRoot(html);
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

/** Look up the current stage element; editing a scene can replace its mounted nodes. */
export function renderedLayer(host: HTMLElement | null, id: string) {
  return host?.shadowRoot?.getElementById(id);
}

function borderBoxWidth(style: CSSStyleDeclaration) {
  const width = parseFloat(style.width);
  if (style.boxSizing === 'border-box') return width;
  return (
    width +
    [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth].reduce(
      (sum, side) => sum + parseFloat(side),
      0,
    )
  );
}

// The reveal lane writes a right-only inset against the default border box. An empty value
// means that writing this lane would replace geometry it cannot describe.
function resolvedReveal(layer: Element, style: CSSStyleDeclaration) {
  const path = style.clipPath.replace(/(?:^border-box | border-box$)/, '');
  if (path === 'none' || /^inset\(0(?:px|%)?(?: 0(?:px|%)?){0,3}\)$/.test(path)) return [100];
  const right = /^inset\(0(?:px|%)? ([\d.]+)(%|px) 0(?:px|%)? 0(?:px|%)?\)$/.exec(path);
  if (!right) return [];
  const inset = Number(right[1]);
  const percent =
    right[2] === '%'
      ? inset
      : (100 * inset) / (layer instanceof HTMLElement ? borderBoxWidth(style) : NaN);
  return percent >= 0 && percent <= 100 ? [100 - percent] : [];
}

/** Numeric lane values representable by the editor, read from the mounted stage. */
export function resolvedLanes(layer: Element) {
  const style = getComputedStyle(layer);
  return {
    position: [toNumber(style.left, 0), toNumber(style.top, 0)],
    scale: [100 * toNumber(style.scale, 1)],
    opacity: [100 * toNumber(style.opacity, 1)],
    reveal: resolvedReveal(layer, style),
  };
}

/** Evaluate the editable lane at the playhead, using the rendered value until it has keys. */
export function laneValues(
  property: Property,
  frame: number,
  fps: number,
  tracks?: Tracks,
  resolved?: ReturnType<typeof resolvedLanes>,
) {
  const kind = laneKind(property);
  const base =
    kind === 'type' ? [100] : (resolved?.[kind] ?? (kind === 'position' ? [0, 0] : [100]));
  return valuesAt(
    tracks?.[property] ?? [],
    frame / fps,
    tracks?.curves[property] ?? ZOOM_CURVES.Linear,
    base,
  );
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
export const CLIP = 'clipper-clip';
const HIDDEN_CLIP = 'clipper-clip-hidden';

/** The frames layer `id` is on screen for, when the scene gives it a clip. Its keyframes live inside. */
export function clipOf(html: string, id: string, fps: number) {
  return [CLIP, HIDDEN_CLIP].includes(
    getDecl(html, `#${id}`, 'animation-name')?.split(',')[0]?.trim() ?? '',
  )
    ? getTiming(html, id, fps)
    : undefined;
}

// A motion without a lane stays on its own layer after the visibility animation.
function withClip(
  html: string,
  id: string,
  start: number,
  end: number,
  fps: number,
  keepEntrance: boolean,
  authored = (name: string) => getDecl(html, `#${id}`, name) ?? '',
) {
  const sel = `#${id}`;
  const entrance = keepEntrance && authored('animation-name');
  const clipName = authored('visibility') === 'hidden' ? HIDDEN_CLIP : CLIP;
  const fields = [
    ['name', clipName, 'none'],
    ['duration', frameTime(end - start, fps), '0s'],
    ['delay', frameTime(start, fps), '0s'],
    ['fill-mode', 'forwards', 'both'],
    ['timing-function', 'linear', 'ease'],
    ['iteration-count', '1', '1'],
    ['direction', 'normal', 'normal'],
  ];
  const merged = fields.map(([name, clip, fallback]) => {
    const key = `animation-${name}`;
    return [key, clip + (entrance ? `, ${authored(key) || fallback}` : '')] as const;
  });
  for (const [key, value] of merged) html = setDecl(html, sel, key, value);
  html = setDecl(html, sel, 'visibility', 'hidden');
  const visibility = clipName === HIDDEN_CLIP ? 'hidden' : 'visible';
  return html.includes(`@keyframes ${clipName} {`)
    ? html
    : html.replace(
        '</style>',
        `@keyframes ${clipName} {from {visibility:${visibility}} to {visibility:hidden}}\n</style>`,
      );
}

// Named typing only; unrelated stepped motion stays as CSS.
function isTyping(id: string, motion: string, easing: string) {
  return (
    id.startsWith('text-') &&
    (/^(typewriter|type[-_]?on|typing|typed[-_]?out)$/i.test(motion) ||
      (motion === 'type' && /^steps\(/i.test(easing)))
  );
}

function convertTyping(
  html: string,
  el: Element,
  timing: { start: number; end: number },
  frames: number,
  fps: number,
  read: (name: string) => string,
) {
  const uid = el.getAttribute('data-layer-id')!;
  const start = Math.min(frames - 1, Math.max(0, timing.start));
  const end = Math.min(frames - 1, Math.max(start, timing.end));
  const existing = keySpan(propertyTracks(html).get(uid), fps);
  const clipped = withClip(
    html,
    el.id,
    Math.min(start, existing?.start ?? start),
    frames,
    fps,
    false,
    read,
  );
  const typed = editProperty(clipped, uid, 'type', { frame: start, values: [0], fps });
  return editProperty(typed, uid, 'type', { frame: end, values: [100], fps });
}

function invisible(track: NonNullable<ReturnType<typeof readEntrance>>['track'], edge: 0 | -1) {
  return (['opacity', 'scale', 'reveal'] as const).some(
    (lane) => track.get(lane)?.at(edge)?.values[0] === 0,
  );
}

function authoredTiming(read: (name: string) => string, fps: number) {
  const start = toFrames(toNumber(read('animation-delay'), 0), fps);
  return { start, end: start + toFrames(toNumber(read('animation-duration'), 0), fps) };
}

function writeEntrance(
  html: string,
  uid: string,
  entrance: NonNullable<ReturnType<typeof readEntrance>>,
  frames: number,
  fps: number,
) {
  for (const [lane, points] of entrance.track) {
    for (const { frame, values } of points)
      html = editProperty(html, uid, lane, { frame: Math.min(frame, frames - 1), fps, values });
    html = editProperty(html, uid, lane, { curve: entrance.curve });
  }
  return html;
}

function clipWindow(
  el: Element,
  frames: number,
  timing: ReturnType<typeof getTiming>,
  rule: CSSKeyframesRule | undefined,
  mode: string,
  entrance: ReturnType<typeof readEntrance>,
) {
  if (!timing) return { start: 0, end: frames };
  const first = rule?.cssRules[0];
  const draw =
    el.id.startsWith('line-') && first instanceof CSSKeyframeRule && first.style.strokeDashoffset;
  const startsHidden =
    ['both', 'backwards'].includes(mode) &&
    (entrance ? invisible(entrance.track, 0) : Boolean(draw));
  const start = startsHidden ? Math.min(frames - 1, Math.max(0, timing.start)) : 0;
  const end = entrance && invisible(entrance.track, -1) ? Math.min(frames, timing.end + 1) : frames;
  return { start, end };
}

function editableEntrance(
  rule: CSSKeyframesRule | undefined,
  read: Parameters<typeof readEntrance>[1],
  old: Tracks | undefined,
  fps: number,
) {
  const draft = rule && readEntrance(rule, read, fps);
  if (draft && ![...draft.track.keys()].some((lane) => old?.[lane].length)) return draft;
}

// Property CSS holds before and after the keys. Other fill modes keep their original CSS.
function canConvert(mode: string, timing: ReturnType<typeof getTiming>, frames: number) {
  return mode === 'both' && (timing?.end ?? Infinity) <= frames;
}

function includeKeys(
  { start, end }: { start: number; end: number },
  keys: ReturnType<typeof keySpan>,
  frames: number,
) {
  if (!keys) return { start, end };
  return { start: Math.min(start, keys.start), end: Math.min(frames, Math.max(end, keys.end + 1)) };
}

function convertLayer(
  html: string,
  el: Element,
  style: Map<string, string> | undefined,
  named: Map<string, CSSKeyframesRule>,
  frames: number,
  fps: number,
) {
  const { id } = el;
  const uid = el.getAttribute('data-layer-id')!;
  const read = (name: string) => style?.get(name) ?? '';
  const name = read('animation-name');
  const timing = authoredTiming(read, fps);
  if (isTyping(id, name, read('animation-timing-function')))
    return convertTyping(html, el, timing, frames, fps, read);
  const rule = named.get(name);
  const mode = read('animation-fill-mode');
  const old = propertyTracks(html).get(uid);
  const entrance = canConvert(mode, timing, frames)
    ? editableEntrance(rule, read, old, fps)
    : undefined;
  const { start, end } = includeKeys(
    clipWindow(el, frames, timing, rule, mode, entrance),
    keySpan(old, fps),
    frames,
  );
  const clipped = withClip(html, id, start, end, fps, name !== 'none' && !entrance, read);
  return entrance ? writeEntrance(clipped, uid, entrance, frames, fps) : clipped;
}

/** Give legacy layers visibility clips and move supported CSS motion onto editable lanes. */
export function convertEntrances(
  html: string,
  doc: Element,
  sample: () => ReturnType<typeof sampleSceneStyles>,
) {
  const scene = doc.querySelector('.scene');
  if (!scene) return html;
  const fps = rateFps(sceneRate(scene.getAttribute('data-fps')));
  const frames = Math.max(1, toFrames(Number(scene.getAttribute('data-duration')) || 10, fps));
  const layers = [...scene.querySelectorAll('[data-layer-id][id]')].filter(
    (el) => !clipOf(html, el.id, fps),
  );
  if (!layers.length) return html;
  if (!doc.querySelector('style')) {
    doc.prepend(doc.ownerDocument.createElement('style'));
    html = serialize(doc);
  }
  const rules = animationRules(doc);
  const named = new Map(
    rules.filter((rule) => rule instanceof CSSKeyframesRule).map((rule) => [rule.name, rule]),
  );
  const styles = sample();
  return layers.reduce(
    (source, el) => convertLayer(source, el, styles.get(el.id), named, frames, fps),
    html,
  );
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
  const doc = sourceRoot(html);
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
  return serialize(doc);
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
  const doc = sourceRoot(html);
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
  return serialize(doc);
}

/** Apply character bounds without retiming keys. A new range copies its source's timing once. */
export function setTypingRanges(
  html: string,
  uid: string,
  ranges: TypingRange[],
  source: TypingLane = 'type',
) {
  const doc = sourceRoot(html);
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
  return serialize(doc);
}
