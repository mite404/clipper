import { SCENE, toFrames, toNumber } from './scene';
import { type ZoomCurve } from './timeline-model';

type Lane = 'position' | 'opacity' | 'scale' | 'reveal';
type Point = { frame: number; values: number[] };
type Read = (name: string) => string;

const curves: Record<string, ZoomCurve> = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
};
const lanes = new Map<string, Lane>([
  ['opacity', 'opacity'],
  ['scale', 'scale'],
  ['clip-path', 'reveal'],
  ['left', 'position'],
  ['top', 'position'],
  ['translate', 'position'],
]);
const number = (value: string) => (/^-?(?:\d+\.?\d*|\.\d+)$/.test(value) ? Number(value) : NaN);
const pixels = (value: string) =>
  value === '0' ? 0 : value.endsWith('px') ? number(value.slice(0, -2)) : NaN;
const translation = (value: string) =>
  !value || value === 'none' ? [0, 0] : value.split(/\s+/).map(pixels);

function readCurve(easing: string): ZoomCurve | undefined {
  if (Object.hasOwn(curves, easing)) return curves[easing];
  const raw = /^cubic-bezier\((.*)\)$/
    .exec(easing)?.[1]
    ?.split(',')
    .map((part) => number(part.trim()));
  if (raw?.length !== 4 || !raw.every(Number.isFinite)) return;
  const [x1, y1, x2, y2] = raw;
  return [x1!, y1!, x2!, y2!];
}

const scale = (value: string) => {
  if (!value || value === 'none') return 1;
  const [x, y = x, z = 1] = value.split(/\s+/).map(number);
  return x === y && z === 1 ? x! : NaN;
};

function reveal(value: string) {
  if (!value || value === 'none') return 100;
  const inset = /^inset\(0(?:px|%)? ([\d.]+)% 0(?:px|%)? 0(?:px|%)?\)$/.exec(value);
  return inset ? 100 - Number(inset[1]) : NaN;
}

function position(read: Read, rest: Read) {
  const moved = translation(read('translate'));
  const [x = 0, y = 0] = translation(rest('translate'));
  return moved.length <= 2
    ? [pixels(read('left')) + (moved[0] ?? 0) - x, pixels(read('top')) + (moved[1] ?? 0) - y]
    : [NaN, NaN];
}

const readers: Record<Lane, (read: Read, rest: Read) => number[]> = {
  position,
  opacity: (read) => [100 * number(read('opacity') || '1')],
  scale: (read) => [100 * scale(read('scale'))],
  reveal: (read) => [reveal(read('clip-path'))],
};

/** CSS parser only. This sheet is never attached, so artwork and animations never run. */
export function animationRules(doc: Element) {
  const rules: CSSRule[] = [];
  for (const style of doc.querySelectorAll('style')) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent ?? '');
    rules.push(...sheet.cssRules);
  }
  return rules;
}

function animationStops(rule: CSSKeyframesRule) {
  const stops = new Map<number, Map<string, string>>([
    [0, new Map()],
    [1, new Map()],
  ]);
  for (const key of rule.cssRules) {
    if (!(key instanceof CSSKeyframeRule)) continue;
    for (const offset of key.keyText.split(',').map((part) => parseFloat(part) / 100)) {
      const declarations = stops.get(offset) ?? new Map();
      for (const property of key.style)
        declarations.set(property, key.style.getPropertyValue(property).trim());
      stops.set(offset, declarations);
    }
  }
  return [...stops].sort(([a], [b]) => a - b);
}

// CSS interpolates each axis separately; a position lane has one set of stops for all axes.
function hasSparsePosition(stops: ReturnType<typeof animationStops>) {
  const properties = stops.map(([, values]) =>
    [...values.keys()].filter((property) => lanes.get(property) === 'position'),
  );
  const total = new Set(properties.flat()).size;
  return properties.some((keys) => keys.length > 0 && keys.length < total);
}

function lanePoints(
  lane: Lane,
  stops: ReturnType<typeof animationStops>,
  read: Read,
  atFrame: (offset: number) => number,
) {
  const points = new Map<number, Point>();
  for (const [at, values] of stops) {
    if (at !== 0 && at !== 1 && ![...values.keys()].some((p) => lanes.get(p) === lane)) continue;
    const frame = atFrame(at);
    const next = readers[lane]((property) => values.get(property) ?? read(property), read);
    if (frame < 0 || !next.every(Number.isFinite)) return;
    points.set(frame, { frame, values: next });
  }
  return [...points.values()];
}

const animationFields = [
  'name',
  'duration',
  'delay',
  'fill-mode',
  'timing-function',
  'iteration-count',
  'direction',
] as const;

/** Resolve the cascade on sanitized artwork, without painting it or sampling a running animation. */
export function sampleSceneStyles(doc: Document) {
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;pointer-events:none;contain:layout paint style;
    width:${SCENE.width}px;height:${SCENE.height}px`;
  host.inert = true;
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.append(...doc.head.querySelectorAll('style'), ...doc.body.children);
  document.body.append(host);
  try {
    const samples = [...shadow.querySelectorAll('[data-layer-id][id]')];
    const read = (el: Element, names: readonly string[]) => {
      const computed = getComputedStyle(el);
      return names.map((name) => [name, computed.getPropertyValue(name)] as const);
    };
    const animations = samples.map((el) =>
      read(
        el,
        animationFields.map((name) => `animation-${name}`),
      ),
    );
    const stop = document.createElement('style');
    stop.textContent = '* { animation-name: none !important }';
    shadow.append(stop);
    return new Map(
      samples.map((el, i) => [
        el.id,
        new Map([
          ...animations[i]!,
          ...read(el, ['left', 'top', 'translate', 'scale', 'opacity', 'clip-path', 'visibility']),
        ]),
      ]),
    );
  } finally {
    host.remove();
  }
}

/** A supported single CSS animation as editable lane points, or undefined to retain its CSS. */
export function readEntrance(rule: CSSKeyframesRule, read: Read, fps: number) {
  const curve = readCurve(read('animation-timing-function') || 'ease');
  const iterations = read('animation-iteration-count');
  const direction = read('animation-direction');
  if (!curve || (iterations && iterations !== '1') || (direction && direction !== 'normal')) return;
  const track = new Map<Lane, Point[]>();
  const delay = toNumber(read('animation-delay'), 0);
  const duration = toNumber(read('animation-duration'), 0);
  if (duration <= 0) return;
  const stops = animationStops(rule);
  if (hasSparsePosition(stops)) return;
  const kinds = new Set(stops.flatMap(([, values]) => [...values.keys()].map((p) => lanes.get(p))));
  for (const lane of kinds) {
    if (!lane) return;
    const points = lanePoints(lane, stops, read, (at) => toFrames(delay + at * duration, fps));
    if (!points) return;
    track.set(lane, points);
  }
  return track.size ? { curve, track } : undefined;
}
