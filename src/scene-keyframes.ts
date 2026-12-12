import { curveAt, ZOOM_CURVES, type ZoomCurve } from './timeline-model';

export const PROPERTIES = ['position', 'scale', 'opacity'] as const;
type Property = (typeof PROPERTIES)[number];
type Key = { time: number; values: number[] };
type Tracks = Record<Property, Key[]> & { curves: Record<Property, ZoomCurve> };

// Position keeps the attribute, wrapper and CSS delimiters of previously saved slides.
const attr = {
  position: 'data-points',
  scale: 'data-scale-points',
  opacity: 'data-opacity-points',
};
const wrapperAttr = 'data-position-wrapper';
const ordered = (a: Key, b: Key) => a.time - b.time;

function readKeys(track: Element, property: Property): Key[] {
  const count = property === 'position' ? 2 : 1;
  return (track.getAttribute(attr[property]) ?? '')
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

const readTracks = (el: Element): Tracks => ({
  position: readKeys(el, 'position'),
  scale: readKeys(el, 'scale'),
  opacity: readKeys(el, 'opacity'),
  curves: {
    position: readCurve(el, 'position'),
    scale: readCurve(el, 'scale'),
    opacity: readCurve(el, 'opacity'),
  },
});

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
      property === 'position' ? `left: ${v}px; top: ${y}px;` : `${property}: ${v! / 100};`;
    return `${at} { ${declarations} }`;
  });
  return [
    {
      rule: `@keyframes ${name} {\n${stops.join('\n')}\n}`,
      animation: `${name} ${span || 1}s cubic-bezier(${tracks.curves[property].join(',')}) ${first.time}s both`,
      inherit:
        property === 'position'
          ? 'left: inherit !important; top: inherit !important;'
          : `${property}: inherit !important;`,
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
  const rules = [
    start,
    ...lanes.map((l) => l.rule),
    `${selector} { display: contents; animation: ${lanes.map((l) => l.animation).join(', ')}; }`,
    `${selector} > [data-layer-id] { ${lanes.map((l) => l.inherit).join(' ')} }`,
    end,
  ];
  style.textContent = kept + (lanes.length ? rules.join('\n') : '');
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
    attr[property],
    keys
      .sort(ordered)
      .map((k) => [k.time, ...k.values].join(','))
      .join(';'),
  );
}

export function editProperty(html: string, uid: string, property: Property, change: Change) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const layer = doc.querySelector(`.scene [data-layer-id="${CSS.escape(uid)}"]`);
  const style = doc.querySelector('style');
  if (!layer || !style) return html;
  let wrapper = layer.parentElement;
  if (wrapper?.getAttribute(wrapperAttr) !== uid) {
    wrapper = doc.createElement('span');
    wrapper.setAttribute(wrapperAttr, uid);
    layer.replaceWith(wrapper);
    wrapper.append(layer);
  }
  changeLane(wrapper, property, change);
  const tracks = readTracks(wrapper);
  writeCss(style, uid, tracks);
  if (!PROPERTIES.some((p) => tracks[p].length)) wrapper.replaceWith(...wrapper.childNodes);
  return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
}
