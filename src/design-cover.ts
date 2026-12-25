// Finds words that another layer hides or strikes through, by asking the browser what is painted at
// points across each line of text. The host is moved under the viewport for that and put back before
// the browser can draw it.
import type { Obstruction } from './design-rules';

/** One run of text on the held frame: the element that paints it, its layer, and its range. */
type Words = { el: Element; range: Range; layer: string };

// Where the letters' bodies are, as shares of the line box: below it an underline may sit.
const BODY = { from: 0.35, to: 0.7 };
// A line this thin beside the text strikes it through; anything taller is a background.
const THIN = 0.2;
const COVERED_SHARE = 0.05;
const CROSSED_SHARE = 0.5;

const layerOf = (el: Element) => el.closest('[id]')?.id ?? el.localName;

// A line fainter than this against what it crosses is a gridline the words read over.
const VISIBLE_CONTRAST = 1.5;

// An element's paint stays the same while a frame is held, and a style that embeds a photo is slow to
// read, so each is read once a frame. `obstructions` empties these when it is done.
const reads: Map<Element, unknown>[] = [];
function oncePerFrame<T>(read: (el: Element) => T) {
  const seen = new Map<Element, T>();
  reads.push(seen);
  return (el: Element): T => {
    if (!seen.has(el)) seen.set(el, read(el));
    return seen.get(el)!;
  };
}

type Rgba = [number, number, number, number];
const rgba = (colour: string): Rgba | undefined => {
  const parts = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(colour);
  return parts
    ? [Number(parts[1]), Number(parts[2]), Number(parts[3]), Number(parts[4] ?? 1)]
    : undefined;
};

const luminance = (rgb: number[]) => {
  const [r = 0, g = 0, b = 0] = rgb.map((v) =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const flatColour = oncePerFrame((el) => {
  const style = getComputedStyle(el);
  if (el instanceof SVGElement) return rgba(style.stroke === 'none' ? style.fill : style.stroke);
  return style.backgroundImage === 'none' ? rgba(style.backgroundColor) : undefined;
});

// Whether a line stands out from what is behind it. Over a picture or gradient it is taken to.
function standsOut(line: Element, behind: Element | undefined) {
  const [ink, ground] = [flatColour(line), behind && flatColour(behind)];
  if (!ink || !ground) return true;
  const alpha = ink[3] * opacityOf(line);
  const mixed = [0, 1, 2].map((i) => ink[i]! * alpha + ground[i]! * (1 - alpha));
  const [low = 0, high = 0] = [luminance(mixed), luminance(ground.slice(0, 3))].sort(
    (a, b) => a - b,
  );
  return (high + 0.05) / (low + 0.05) >= VISIBLE_CONTRAST;
}

const alphasIn = (paint: string) =>
  [...paint.matchAll(/rgba?\(([^)]*)\)/g)].map(([, parts]) => Number(parts!.split(/[,/]/)[3] ?? 1));

const opacityOf = (el: Element | null): number =>
  el ? Number(getComputedStyle(el).opacity) * opacityOf(el.parentElement) : 1;

// How solidly an element paints the point it was found at, from 0 to 1.
const solidity = oncePerFrame((el) => {
  const style = getComputedStyle(el);
  // The browser reports a drawing's shape only where its stroke or fill is.
  if (el instanceof SVGElement) return el.localName === 'svg' ? 0 : opacityOf(el);
  // A blended or vector texture tints what is under it.
  if (style.mixBlendMode !== 'normal' || style.backgroundImage.includes('image/svg')) return 0;
  const image = style.backgroundImage.startsWith('url(') ? 1 : 0;
  // A gradient is as solid as its clearest colour.
  const gradient = alphasIn(style.backgroundImage);
  const layers = [...alphasIn(style.backgroundColor), gradient.length ? Math.min(...gradient) : 0];
  return Math.max(image, ...layers) * opacityOf(el);
});

type Box = { x: number; y: number; width: number; height: number };
type Painter = { el: Element; box: Box };
type Line = Painter & { layer: string };

const apart = (a: Box, b: Box) =>
  a.x >= b.x + b.width || a.x + a.width <= b.x || a.y >= b.y + b.height || a.y + a.height <= b.y;
const holds = (a: Box, b: Box) =>
  a.x <= b.x && a.x + a.width >= b.x + b.width && a.y <= b.y && a.y + a.height >= b.y + b.height;
const related = (a: Element, b: Element) => a.contains(b) || b.contains(a);

// Whether something could cut through or partly cover this line. What holds all of it is either
// wholly over or wholly under it, so one column tells; a drawing's box says little about its stroke.
const mayCut = ({ el, box }: Line, painters: Painter[]) =>
  painters.some(
    (other) =>
      !related(other.el, el) &&
      !apart(other.box, box) &&
      (!holds(other.box, box) || other.el instanceof SVGElement),
  );

// The layers painted over the text at one point, and those showing through from under it.
function around(el: Element, stack: Element[]) {
  const own = stack.indexOf(el);
  if (own < 0) return undefined; // masked away here
  const other = (e: Element) => !related(e, el);
  const grounds = stack.slice(own).filter((e) => solidity(e) > 0);
  const hidden = grounds.findIndex((e) => solidity(e) > 0.95);
  const under = grounds
    .slice(0, hidden < 0 ? undefined : hidden + 1)
    .filter((e, i) => other(e) && standsOut(e, grounds[i + 1]));
  return { over: stack.slice(0, own).filter((e) => other(e) && solidity(e) >= 0.5), under };
}

type Column = {
  points: number;
  covered: [Element, number[]] | undefined;
  crossed: Element | undefined;
};

// What one vertical slice through a line of text meets, one point per pixel of its height.
function column(el: Element, height: number, stackAt: (y: number) => Element[]): Column {
  const over = new Map<Element, number[]>(); // element → the rows it paints
  const under = new Map<Element, number[]>();
  const note = (rows: typeof over, e: Element, y: number) =>
    rows.set(e, [...(rows.get(e) ?? []), y]);
  let points = 0;
  for (let y = 0; y < height; y++) {
    const met = around(el, stackAt(y));
    if (!met) continue;
    points++;
    for (const e of met.over) note(over, e, y);
    for (const e of met.under) note(under, e, y);
  }
  const thin = (ys: number[]) => ys.length <= Math.max(2, height * THIN);
  const crossed = [...over, ...under].find(
    ([, ys]) => thin(ys) && ys.some((y) => y >= height * BODY.from && y <= height * BODY.to),
  );
  // A thin line over the words but clear of the letters' bodies is an underline.
  const covered = [...over]
    .filter(([, ys]) => !thin(ys))
    .sort(([, a], [, b]) => b.length - a.length);
  return { points, covered: covered[0], crossed: crossed?.[0] };
}

function lineObstruction(layer: string, columns: Column[]): Obstruction | undefined {
  const crossed = columns.flatMap((c) => c.crossed ?? []);
  if (crossed.length >= columns.length * CROSSED_SHARE)
    return {
      layer,
      by: layerOf(crossed[0]!),
      how: 'crossed',
      share: crossed.length / columns.length,
    };
  const points = columns.reduce((n, c) => n + c.points, 0);
  const covered = columns.flatMap((c) => (c.covered ? [c.covered] : []));
  const share = covered.reduce((n, [, ys]) => n + ys.length, 0) / points;
  return covered[0] && share > COVERED_SHARE
    ? { layer, by: layerOf(covered[0][0]), how: 'covered', share }
    : undefined;
}

// Every solid element and every line of text, placed on the stage. Read before the host moves.
function survey(host: HTMLElement, runs: Words[]) {
  const origin = host.getBoundingClientRect();
  const place = ({ x, y, width, height }: DOMRect): Box => ({
    x: x - origin.x,
    y: y - origin.y,
    width,
    height,
  });
  const painters: Painter[] = Array.from(host.shadowRoot!.querySelectorAll('.scene *'))
    .filter((el) => solidity(el) > 0)
    .map((el) => ({ el, box: place(el.getBoundingClientRect()) }));
  const lines: Line[] = runs.flatMap(({ el, range, layer }) => {
    // A pill's edge counts as well as its words: cut off, it reads as broken.
    const pill = solidity(el) > 0 ? [el.getBoundingClientRect()] : [];
    return [...range.getClientRects(), ...pill].map((r) => ({ el, layer, box: place(r) }));
  });
  return { painters, lines };
}

function columnsOf(host: HTMLElement, line: Line, painters: Painter[]) {
  const { el, box } = line;
  const wide = Math.max(1, Math.round((2 * box.width) / box.height));
  const count = mayCut(line, painters) ? Math.min(24, wide) : 1;
  return Array.from({ length: count }, (_, i) => {
    host.style.left = `${1 - box.x - ((i + 0.5) / count) * box.width}px`;
    host.style.top = `${-box.y}px`;
    // The page's own controls, such as the export dialog, can be over the host. They are not layers.
    return column(el, Math.min(box.height, innerHeight), (y) =>
      host
        .shadowRoot!.elementsFromPoint(1, y + 0.5)
        .filter((e) => e.getRootNode() === host.shadowRoot),
    );
  });
}

/**
 * The text that another layer covers or strikes through on the frame `host` is held on.
 * @returns at most one obstruction for each layer
 */
export function obstructions(host: HTMLElement, runs: Words[]): Obstruction[] {
  const found = new Map<string, Obstruction>();
  const { left, top, pointerEvents } = host.style;
  const { painters, lines } = survey(host, runs);
  host.inert = false;
  host.style.pointerEvents = 'auto';
  try {
    for (const line of lines) {
      if (found.has(line.layer)) continue;
      const obstruction = lineObstruction(line.layer, columnsOf(host, line, painters));
      if (obstruction) found.set(line.layer, obstruction);
    }
  } finally {
    for (const seen of reads) seen.clear();
    host.inert = true;
    Object.assign(host.style, { left, top, pointerEvents });
  }
  return [...found.values()];
}
