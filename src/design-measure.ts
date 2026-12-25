// Measures a composition for the design check: the scene is mounted as the export mounts it, then
// held on every export frame while each text layer's painted font, size and visibility are read.
//
// What counts as visible: opacity above 0, `visibility: visible`, a colour that is not fully
// transparent, and some of the text's line box inside the stage and inside its overflow and
// `clip-path: inset()` masks. Where a mask cannot be resolved, the text counts as visible.
// Text covered by another layer, or drawn in its background's colour, also counts as visible.
import { SCENE, firstFamily, fontsIn } from './scene';
import { SCENE_FONTS, type SceneFont } from './scene-fonts';
import { holdFrame, mount, parseScene, registerFonts } from './scene-stage';
import { obstructions } from './design-cover';
import { opticalInset } from './optical-edge';
import {
  borderFindings,
  checkDesign,
  obstructionFindings,
  statColorFindings,
  type BubbleProbe,
  type Finding,
  type StyleGuide,
  type Resting,
  type StatColors,
  type TextSample,
} from './design-rules';

type Box = { left: number; top: number; right: number; bottom: number };
// Where the first letter of left-aligned text looks to start, and its layer's left margin.
type Flush = { optical: number; margin: number };
type Placed = TextSample & { box: Box; flush?: Flush; baseline?: number };
type Font = TextSample['fonts'][number];
/** What an author can read back about one text layer. */
type LayerReading = {
  layer: string;
  visibleFrames: [number, number];
  // Smallest and largest effective type size over those frames, in stage pixels.
  size: [number, number];
  // Where the text sits on the last visible frame, in stage pixels.
  box: Box;
  // Only for one upright line: where it stays longest, so an entrance is not its place.
  rest?: Resting;
  // Only for left-aligned text.
  flush?: Flush;
  leavesStage: boolean;
  wordsPerSecond: number;
  overlaps: string[];
};
type Measurement = { findings: Finding[]; layers: LayerReading[]; frames: number; fps: number };

const STAGE: Box = { left: 0, top: 0, right: SCENE.width, bottom: SCENE.height };

const intersect = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  top: Math.max(a.top, b.top),
  right: Math.min(a.right, b.right),
  bottom: Math.min(a.bottom, b.bottom),
});
const union = (a: Box, b: Box): Box => ({
  left: Math.min(a.left, b.left),
  top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
});
const hasArea = (box: Box) => box.right > box.left && box.bottom > box.top;

// The weight CSS font matching paints: the requested one when a face covers it, else the nearest
// face, looking heavier first above 500 and lighter first otherwise.
function paintedWeight(font: SceneFont, asked: number) {
  const ranges = font.faces.map(({ weight }) => weight.split(' ').map(Number));
  if (ranges.some(([from = 0, to = from]) => from <= asked && asked <= to)) return asked;
  const edges = ranges.flat().sort((a, b) => a - b);
  const above = edges.find((weight) => weight > asked);
  const below = edges.filter((weight) => weight < asked).at(-1);
  return (asked > 500 ? (above ?? below) : (below ?? above)) ?? asked;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const pen = document.createElement('canvas').getContext('2d')!;
const widthIn = (stack: string, weight: number, text: string) => {
  pen.font = `${weight} 100px ${stack}`;
  return pen.measureText(text).width;
};

// The characters `family` has no glyph for. A covered one measures the same whatever font follows;
// a missing one takes the width of the fallback.
function missingGlyphs(family: string, weight: number, text: string) {
  const glyphs = new Set(Array.from(segmenter.segment(text), (part) => part.segment));
  return [...glyphs].filter((glyph) => {
    if (!glyph.trim()) return false;
    const own = widthIn(`"${family}", serif`, weight, glyph);
    return (
      own !== widthIn(`"${family}", monospace`, weight, glyph) ||
      // An emoji falls back to one system font from any stack, so its width never differs.
      (own === widthIn('serif', weight, glyph) && own === widthIn('monospace', weight, glyph))
    );
  });
}

// The face that paints this text, from the browser's own font state rather than the CSS alone.
function paintedFont(style: CSSStyleDeclaration, text: string): Font {
  const family = firstFamily(style.fontFamily) ?? '';
  const asked = Number(style.fontWeight);
  const shipped = SCENE_FONTS.find((f) => f.family.toLowerCase() === family.toLowerCase());
  if (!shipped) return { family, unverified: 'Clipper does not ship it, so it may fall back' };
  const weight = paintedWeight(shipped, asked);
  const loaded = [...document.fonts].some((face) => {
    const [from = 0, to = from] = face.weight.split(' ').map(Number);
    return (
      firstFamily(face.family)?.toLowerCase() === family.toLowerCase() &&
      face.status === 'loaded' &&
      from <= weight &&
      weight <= to
    );
  });
  if (!loaded) return { family, unverified: 'its font file did not load' };
  const missing = missingGlyphs(shipped.family, weight, text);
  return missing.length
    ? { family, unverified: `no glyph for ${missing.join(' ')}, which falls back` }
    : { family };
}

// An element's own rotate, scale and transform as one matrix; translation does not change size.
function ownMatrix(style: CSSStyleDeclaration) {
  const parts = [
    style.rotate === 'none' ? '' : `rotate(${style.rotate})`,
    style.scale === 'none' ? '' : `scale(${style.scale.split(' ').slice(0, 2).join(',')})`,
    style.transform === 'none' ? '' : style.transform,
  ].filter(Boolean);
  // A rotation about another axis has no 2D form here, and is reported rather than guessed.
  if (/[xyz ]/.test(style.rotate) || style.scale.split(' ').length > 2) return undefined;
  const matrix = new DOMMatrix(parts.join(' '));
  return matrix.is2D ? matrix : undefined;
}

// How far a matrix shrinks and stretches text along its narrowest and widest directions.
function stretch({ a, b, c, d }: DOMMatrix) {
  const even = Math.hypot(a + d, b - c) / 2;
  const uneven = Math.hypot(a - d, b + c) / 2;
  return { min: Math.abs(even - uneven), max: even + uneven };
}

// What a `clip-path: inset()` leaves of an upright element's box, or the whole box when unknown.
function insetBox(el: Element, path: string, box: Box): Box {
  const sides = /^inset\(([^()]*?)(?: round [^()]*)?\)$/.exec(path)?.[1]?.split(' ');
  if (!sides || !(el instanceof HTMLElement)) return box;
  const [top = '0px', right = top, bottom = top, left = right] = sides;
  // A side as a fraction of the box, so a scaled element's pixels scale with it.
  const part = (side: string, length: number) =>
    side.endsWith('%') ? parseFloat(side) / 100 : parseFloat(side) / length;
  const [w, h] = [box.right - box.left, box.bottom - box.top];
  return {
    left: box.left + part(left, el.offsetWidth) * w,
    top: box.top + part(top, el.offsetHeight) * h,
    right: box.right - part(right, el.offsetWidth) * w,
    bottom: box.bottom - part(bottom, el.offsetHeight) * h,
  };
}

// The masks between the text and the stage. A turned or mirrored ancestor makes box arithmetic
// wrong, and a statically placed overflow box may not clip its descendants, so those clip nothing.
function clipped(box: Box, chain: [Element, CSSStyleDeclaration][], at: (r: DOMRect) => Box) {
  const upright = chain.every(([, style]) => {
    const m = ownMatrix(style);
    return m && !m.b && !m.c && m.a >= 0 && m.d >= 0;
  });
  if (!upright) return intersect(box, STAGE);
  const fixed = chain.some(([, style]) => style.position === 'fixed');
  return chain.reduce(
    (kept, [el, style]) => {
      if (style.clipPath === 'none' && style.overflow === 'visible') return kept;
      const own = at(el.getBoundingClientRect());
      const masked =
        style.clipPath === 'none' ? kept : intersect(kept, insetBox(el, style.clipPath, own));
      const clips = style.overflow !== 'visible' && style.position !== 'static' && !fixed;
      return clips ? intersect(masked, own) : masked;
    },
    intersect(box, STAGE),
  );
}

// The element and its ancestors up to the scene, inner first. A `display: contents` wrapper draws
// no box, so its opacity, transform and masks do nothing: Clipper's keyframe wrappers are these,
// and the layer inside inherits their values.
function boxesAbove(el: Element, root: Element) {
  const chain: [Element, CSSStyleDeclaration][] = [];
  for (let at: Element | null = el; at && root.contains(at); at = at.parentElement) {
    const style = getComputedStyle(at);
    if (style.display !== 'contents') chain.push([at, style]);
  }
  return chain;
}

// A computed colour with no alpha. `rgb(0, 0, 0)` ends in a zero too, and is black.
const transparent = (colour: string) => /^rgba\(.*, 0\)$|\/ 0\)$/.test(colour);

// Clear letters still show through a background clipped to them, or by their shadow.
const painted = (style: CSSStyleDeclaration, chain: [Element, CSSStyleDeclaration][]) =>
  !transparent(style.color) ||
  style.textShadow !== 'none' ||
  chain.some(([, s]) => s.backgroundClip.includes('text'));

// Text whose lines all start at its left, and which is neither turned nor mirrored.
const startsLeft = (style: CSSStyleDeclaration, m: DOMMatrix | undefined): m is DOMMatrix =>
  m !== undefined &&
  /^(start|left|justify)$/.test(style.textAlign) &&
  style.direction === 'ltr' &&
  !m.b &&
  !m.c &&
  m.a > 0;

// Where left-aligned text looks to start. A bubble's own side is its edge, not its words'.
function flushOf(
  { node, el }: Run,
  style: CSSStyleDeclaration,
  left: number,
  m: DOMMatrix | undefined,
): Flush | undefined {
  const own = el.closest('[id]') ?? el;
  // SVG text is placed by its drawing, which a margin would move whole.
  if (el instanceof SVGElement || !startsLeft(style, m) || bubbleOf(el, own)) return;
  const letter = segmenter.segment(node.data.trim()).containing(0)!.segment;
  const shown = style.textTransform === 'uppercase' ? letter.toUpperCase() : letter;
  const face = { family: style.fontFamily, weight: style.fontWeight, style: style.fontStyle };
  return {
    optical: left + opticalInset(face, shown) * parseFloat(style.fontSize) * m.a,
    margin: parseFloat(getComputedStyle(own).marginLeft),
  };
}

// The font's baseline under one upright line. The text's box runs from the font's ascent to its
// descent whichever letters it holds, so a y or g does not move this.
function baselineOf({ el, range }: Run, style: CSSStyleDeclaration, box: Box, m?: DOMMatrix) {
  const upright = m && !m.b && !m.c && m.a > 0 && m.d > 0;
  if (!upright || el instanceof SVGElement || range.getClientRects().length !== 1) return;
  pen.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const metrics = pen.measureText('x');
  // Layout rounds both to whole pixels.
  const ascent = Math.round(metrics.fontBoundingBoxAscent);
  const descent = Math.round(metrics.fontBoundingBoxDescent);
  return box.top + ((box.bottom - box.top) * ascent) / (ascent + descent);
}

type Run = { node: Text; el: Element; range: Range; layer: string; headline: boolean };

// One text node on the held frame, or undefined while none of it can be seen.
function sampleRun(
  run: Run,
  root: Element,
  at: (r: DOMRect) => Box,
  fontOf: (style: CSSStyleDeclaration, text: string) => Font,
): Placed | undefined {
  const { node, el, range, layer, headline } = run;
  const style = getComputedStyle(el);
  const chain = boxesAbove(el, root);
  if (style.visibility !== 'visible' || !painted(style, chain)) return;
  if (chain.some(([, s]) => Number(s.opacity) <= 0)) return;
  const box = at(range.getBoundingClientRect());
  // Transforms and masks do not apply to inline boxes.
  const blocks = chain.filter(([, s]) => s.display !== 'inline');
  if (!hasArea(clipped(box, blocks, at))) return;
  const matrices = blocks.map(([, s]) => ownMatrix(s));
  const total = matrices.reduce(
    (inner, own) => (inner && own ? own.multiply(inner) : undefined),
    new DOMMatrix(),
  );
  const { min, max } = total ? stretch(total) : { min: 1, max: 1 };
  const size = parseFloat(style.fontSize);
  return {
    layer,
    headline,
    min: size * min,
    max: size * max,
    box,
    flush: flushOf(run, style, box.left, total),
    baseline: baselineOf(run, style, box, total),
    // Only the headline's face is regulated.
    fonts: headline ? [fontOf(style, node.data)] : [],
    unverified: [
      ...(total ? [] : ['a 3D transform']),
      ...(el instanceof SVGElement ? ['SVG text, whose drawing scale is not measured'] : []),
    ],
  };
}

const merge = (a: Placed, b: Placed): Placed => ({
  ...a,
  min: Math.min(a.min, b.min),
  max: Math.max(a.max, b.max),
  box: union(a.box, b.box),
  // Pieces of one line share a baseline; pieces that do not are more than one line.
  baseline: Math.abs(a.baseline! - b.baseline!) < 1 ? a.baseline : undefined,
  fonts: [...new Set([...a.fonts, ...b.fonts])],
  unverified: [...new Set([...a.unverified, ...b.unverified])],
});

// Every non-blank text node in the scene, with the layer and role it belongs to. The headline is
// found by the guide's ids, or by an identity it had before the edit, so renaming it changes nothing.
function textRuns(root: Element, headline: string) {
  const runs: Run[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!(node instanceof Text) || !node.data.trim() || !el) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const layer = el.closest('[id]')?.id || `unnamed ${el.localName}`;
    runs.push({ node, el, range, layer, headline: el.closest(headline) !== null });
  }
  return runs;
}

// Tried in every bubble beside the messages' own words: one short line, and enough to wrap.
const PROBES = [
  'Hi',
  'Every bubble in a conversation wraps the same words in the same place. '.repeat(4),
];

const paintsBackground = (style: CSSStyleDeclaration) =>
  !transparent(style.backgroundColor) || style.backgroundImage !== 'none';

const SIDES = ['top', 'right', 'bottom', 'left'];

// The side whose border stands out from the other three: the only one, or the thick or coloured one.
function oddSide(style: CSSStyleDeclaration) {
  const painted = SIDES.map((side) => {
    const width = parseFloat(style.getPropertyValue(`border-${side}-width`));
    const color = style.getPropertyValue(`border-${side}-color`);
    return width > 0 && !transparent(color) ? `${width} ${color}` : '';
  });
  if (new Set(painted).size !== 2) return undefined;
  return SIDES.find((_, i) => painted[i] && painted.filter((p) => p === painted[i]).length === 1);
}

// Each layer with a box whose border stands out on one side, and that side. A line under plain words
// is not a box, and neither is a flat element drawn as a rule or a triangle.
// ponytail: read once before any motion, so a border that keyframes change is judged as it rests.
function oneSidedBorders(root: Element) {
  const found = new Map<string, string>(); // layer id → side
  for (const el of root.querySelectorAll('*')) {
    const layer = el.closest('[id]')?.id;
    if (!layer || !el.clientWidth || !el.clientHeight) continue;
    const style = getComputedStyle(el);
    const side = oddSide(style);
    if (side && (layer.startsWith('shape-') || paintsBackground(style))) found.set(layer, side);
  }
  return found;
}

// A role's id as a selector. A trailing N stands for any number.
const selectorOf = (id: string) =>
  id.endsWith('N') ? `[id^="${CSS.escape(id.slice(0, -1))}"]` : `#${CSS.escape(id)}`;

// The colour of each matching layer's words or stroke, without its alpha.
// ponytail: read once before any motion, and a drawing by its first stroke, so its other colours pass.
function colorsOf(root: Element, selector: string) {
  const found = new Map<string, string>(); // layer id → r, g, b
  for (const layer of selector ? root.querySelectorAll(selector) : []) {
    const drawn = [...layer.querySelectorAll('path, line, polyline')]
      .map((el) => getComputedStyle(el).stroke)
      .find((stroke) => stroke.startsWith('rgb'));
    const paint = layer instanceof SVGElement ? drawn : getComputedStyle(layer).color;
    const rgb = /^rgba?\((\d+, \d+, \d+)/.exec(paint ?? '')?.[1];
    if (rgb) found.set(layer.id, rgb);
  }
  return found;
}

// The element that paints a message's bubble: the layer, or a box inside it around the words.
function bubbleOf(el: Element, layer: Element) {
  for (let at: Element | null = el; at && layer.contains(at); at = at.parentElement) {
    const style = getComputedStyle(at);
    const bordered = parseFloat(style.borderTopWidth) > 0 && !transparent(style.borderTopColor);
    if (paintsBackground(style) || bordered) return at;
  }
  return undefined;
}

// The frame where a layer's type keeps one size longest, so a scaling entrance is not its size.
function stillFrame(id: string, frames: Placed[][]) {
  const at = new Map<number, number[]>(); // type size → the frames that show it
  for (const [frame, samples] of frames.entries()) {
    const max = samples.find(({ layer }) => layer === id)?.max;
    if (max !== undefined) at.set(max, [...(at.get(max) ?? []), frame]);
  }
  return [...at.values()].sort((a, b) => b.length - a.length)[0]?.[0];
}

// Leaves a layer one text node to try words in, and returns it.
function onlyWords(layer: Element) {
  // Typed text is one element per character; its words are measured whole.
  if (layer.querySelector('[data-glyph]')) layer.replaceChildren(layer.textContent);
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (node instanceof Text && node.data.trim()) nodes.push(node);
  const [words, ...rest] = nodes;
  for (const node of rest) node.data = '';
  return words;
}

const dimensions = ({ width, height }: DOMRect): [number, number] => [width, height];

function probeBubble(layer: Element, texts: string[]): BubbleProbe[] {
  const words = onlyWords(layer);
  const bubble = words && bubbleOf(words.parentElement!, layer);
  if (!bubble) return [];
  const range = document.createRange();
  return texts.map((text) => {
    words.data = text;
    range.selectNodeContents(words);
    return {
      text,
      bubble: dimensions(bubble.getBoundingClientRect()),
      words: dimensions(range.getBoundingClientRect()),
    };
  });
}

// What every message's bubble measures around the same texts. Changes the mounted words, so it
// comes after every other reading.
function probeBubbles(
  root: Element,
  frames: Placed[][],
  selector: string,
  hold: (frame: number) => void,
) {
  const layers = selector ? [...root.querySelectorAll(selector)] : [];
  const texts = [...new Set([...PROBES, ...layers.map((el) => el.textContent.trim())])];
  const probes = new Map<string, BubbleProbe[]>();
  for (const layer of layers) {
    const still = stillFrame(layer.id, frames);
    if (still === undefined) continue; // never on screen
    hold(still);
    probes.set(layer.id, probeBubble(layer, texts));
  }
  return probes;
}

// Text that something covers or strikes through halfway through its time on screen.
// ponytail: one frame for each layer, so cover that only passes over it at another time is missed.
function obstructed(
  host: HTMLElement,
  runs: Run[],
  frames: Placed[][],
  hold: (frame: number) => void,
) {
  const shown = new Map<string, number[]>(); // layer → the frames that show it
  for (const [frame, samples] of frames.entries())
    for (const { layer } of samples) shown.set(layer, [...(shown.get(layer) ?? []), frame]);
  const byFrame = new Map<number, string[]>(); // middle frame → its layers
  for (const [layer, seen] of shown) {
    const middle = seen[seen.length >> 1]!;
    byFrame.set(middle, [...(byFrame.get(middle) ?? []), layer]);
  }
  return [...byFrame].flatMap(([frame, layers]) => {
    hold(frame);
    const words = runs.filter(({ layer }) => layers.includes(layer));
    return obstructions(host, words).map((found) => ({ ...found, frame }));
  });
}

const leaves = (box: Box) =>
  box.left < 0 || box.top < 0 || box.right > STAGE.right || box.bottom > STAGE.bottom;

const overlapping = ({ layer, box }: Placed, samples: Placed[]) =>
  samples
    .filter((other) => other.layer !== layer && hasArea(intersect(box, other.box)))
    .map((other) => other.layer);

// Where a layer stays longest.
function restOf(samples: Placed[]): Resting | undefined {
  const places = new Map<number, Placed[]>(); // baseline → the samples there
  for (const sample of samples)
    if (sample.baseline !== undefined) {
      const at = Math.round(sample.baseline);
      places.set(at, [...(places.get(at) ?? []), sample]);
    }
  const still = [...places.values()].sort((a, b) => b.length - a.length)[0]?.at(-1);
  return still && { baseline: still.baseline!, size: still.max, box: still.box };
}

// What an author can read back, from each layer's visible frames.
function readings(frames: Placed[][], fps: number, words: Map<string, number>): LayerReading[] {
  const seen = new Map<string, { frame: number; sample: Placed; samples: Placed[] }[]>();
  for (const [frame, samples] of frames.entries())
    for (const sample of samples) {
      const shown = seen.get(sample.layer) ?? [];
      shown.push({ frame, sample, samples });
      seen.set(sample.layer, shown);
    }
  return [...seen].map(([layer, shown]) => {
    const { box, flush } = shown.at(-1)!.sample;
    return {
      layer,
      visibleFrames: [shown[0]!.frame, shown.at(-1)!.frame],
      size: [
        Math.min(...shown.map(({ sample }) => sample.min)),
        Math.max(...shown.map(({ sample }) => sample.max)),
      ],
      box,
      rest: restOf(shown.map(({ sample }) => sample)),
      flush,
      leavesStage: leaves(box),
      wordsPerSecond: (words.get(layer)! * fps) / shown.length,
      overlaps: [...new Set(shown.flatMap(({ sample, samples }) => overlapping(sample, samples)))],
    };
  });
}

/**
 * Checks a composition on every frame the export would write, and reads back what its author needs
 * to know. It proves those frames only, not the instants between them.
 * @param pinned data-layer-ids that are the headline whatever the draft now calls them
 * @throws when `signal` aborts
 */
export async function measureScene(
  html: string,
  guide: StyleGuide,
  pinned: string[] = [],
  signal?: AbortSignal,
): Promise<Measurement> {
  const scene = parseScene(html);
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;pointer-events:none;
    contain:layout paint style;width:${SCENE.width}px;height:${SCENE.height}px`;
  host.inert = true;
  registerFonts();
  document.body.append(host);
  try {
    mount(host, scene, false);
    const root = host.shadowRoot!.querySelector('.scene');
    if (!root) throw new Error('The composition has no scene to check.');
    await Promise.allSettled(
      [...document.fonts]
        .filter((face) => fontsIn(html).some(({ family }) => family === firstFamily(face.family)))
        .map((face) => face.load()),
    );
    const roles = [
      ...guide.roles.headline.map((id) => `#${CSS.escape(id)}`),
      ...pinned.map((uid) => `[data-layer-id="${CSS.escape(uid)}"]`),
    ].join(', ');
    const runs = textRuns(root, roles);
    const borders = oneSidedBorders(root);
    const colors: StatColors = {
      headline: colorsOf(root, roles),
      stat: colorsOf(root, guide.roles.stat.map(selectorOf).join(', ')),
      graph: colorsOf(root, guide.roles.graph.map(selectorOf).join(', ')),
    };
    const words = new Map<string, number>();
    for (const { layer, el } of runs)
      words.set(layer, (el.closest('[id]')?.textContent ?? '').trim().split(/\s+/).length);
    const fonts = new Map<string, Font>();
    const fontOf = (style: CSSStyleDeclaration, text: string) => {
      const key = [style.fontFamily, style.fontWeight, text].join('\n');
      const font = fonts.get(key) ?? paintedFont(style, text);
      fonts.set(key, font);
      return font;
    };
    const origin = host.getBoundingClientRect();
    const at = (r: DOMRect): Box => ({
      left: r.left - origin.left,
      top: r.top - origin.top,
      right: r.right - origin.left,
      bottom: r.bottom - origin.top,
    });
    const frames: Placed[][] = [];
    for (let frame = 0; frame < scene.frames; frame++) {
      signal?.throwIfAborted();
      holdFrame(host, frame, scene.fps);
      const layers = new Map<string, Placed>();
      for (const run of runs) {
        const sample = sampleRun(run, root, at, fontOf);
        const kept = layers.get(run.layer);
        if (sample) layers.set(run.layer, kept ? merge(kept, sample) : sample);
      }
      frames.push([...layers.values()]);
      // Long compositions keep the page responsive.
      if (frame % 60 === 59) await new Promise((next) => setTimeout(next));
    }
    const messages = guide.roles.message.map(selectorOf);
    const hold = (frame: number) => holdFrame(host, frame, scene.fps);
    const hidden = obstructed(host, runs, frames, hold);
    const bubbles = probeBubbles(root, frames, messages.join(', '), hold);
    const judged = frames.map((samples) =>
      samples.map((sample) => ({ ...sample, bubbles: bubbles.get(sample.layer) })),
    );
    return {
      findings: [
        ...checkDesign(guide, judged),
        ...borderFindings(guide, borders, scene.frames),
        ...statColorFindings(guide, colors, scene.frames),
        ...obstructionFindings(guide, hidden),
      ],
      layers: readings(frames, scene.fps, words),
      frames: scene.frames,
      fps: scene.fps,
    };
  } finally {
    host.remove();
  }
}
