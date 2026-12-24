// The Infographics stage: a scene file mounted in a shadow root, drawn into a canvas with
// Chromium's HTML-in-Canvas API, held on one clock, and rendered frame by frame to ProRes.
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { serialize, sourceRoot } from './scene-source';
import { BufferTarget, CanvasSource, MovOutputFormat, Output } from 'mediabunny';
import {
  SCENE,
  SCENE_RATES,
  fontsIn,
  localCss,
  sceneRate,
  rateFps,
  toFrames,
  type SceneRate,
} from './scene';
import { SCENE_FONTS, type SceneFace } from './scene-fonts';
import { convertEntrances } from './scene-keyframes';
import { sampleSceneStyles } from './scene-animation';
import { registerTypeProperty, renderTypedText } from './typed-text';

// HTML-in-Canvas (Chrome 157+) is not in TypeScript's DOM types yet.
type DrawableCanvas = HTMLCanvasElement & { requestPaint: () => void };
type DrawableContext = CanvasRenderingContext2D & {
  drawElementImage: (element: Element, x: number, y: number, w: number, h: number) => void;
};
type Stage = { canvas: DrawableCanvas; host: HTMLDivElement };

export type Layer = { uid: string; id: string; name: string; preview: string; clipColor: string };
export type Parsed = {
  css: string;
  body: string;
  frames: number;
  rate: SceneRate;
  fps: number;
  layers: Layer[];
};

// Only inert text, geometry and grouping elements can enter the editor or the standalone slide.
export const sceneHtml = new Set(
  'main section article header footer div p span b strong i em small br h1 h2 h3 h4 h5 h6 ul ol li'.split(
    ' ',
  ),
);
export const sceneSvg = new Set(
  (
    'svg g path line polyline polygon circle ellipse rect text tspan defs ' +
    'linearGradient radialGradient stop pattern clipPath mask marker filter ' +
    'feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting ' +
    'feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR ' +
    'feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting ' +
    'feSpotLight feTile feTurbulence'
  ).split(' '),
);
export const geometry = new Set(
  (
    'viewBox preserveAspectRatio pathLength d points x y x1 x2 y1 y2 cx cy r rx ry width height ' +
    'fx fy fr dx dy rotate textLength lengthAdjust startOffset method spacing offset gradientUnits ' +
    'spreadMethod patternUnits patternContentUnits clipPathUnits maskUnits maskContentUnits ' +
    'markerUnits markerWidth markerHeight refX refY orient filterUnits primitiveUnits ' +
    'in in2 result mode type operator values tableValues slope intercept amplitude exponent stdDeviation ' +
    'order kernelMatrix divisor bias targetX targetY edgeMode kernelUnitLength preserveAlpha ' +
    'k1 k2 k3 k4 scale xChannelSelector yChannelSelector radius baseFrequency numOctaves seed stitchTiles ' +
    'surfaceScale diffuseConstant specularConstant specularExponent azimuth elevation z pointsAtX pointsAtY pointsAtZ limitingConeAngle'
  ).split(' '),
);
const svgPaint =
  /^(?:fill|stroke|opacity|(?:fill|clip)-rule|(?:fill|stroke|stop|flood)-opacity|stroke-(?:width|linecap|linejoin|miterlimit|dasharray|dashoffset)|(?:stop|flood|lighting)-color|color-interpolation(?:-filters)?|filter|clip-path|mask|mask-type|marker(?:-start|-mid|-end)?|vector-effect|paint-order|shape-rendering|transform)$/;
// Parts a drawing refers to. They are not layers, and words in them would be in none.
export const svgDefinitions =
  'defs, linearGradient, radialGradient, pattern, clipPath, mask, marker, filter';
const PRORES = {
  alpha: {
    fullCodecString: 'ap4h',
    bitrate: 330e6,
    alpha: 'keep',
    name: 'ProRes 4444 with alpha',
  },
  opaque: {
    fullCodecString: 'apcn',
    bitrate: 147e6,
    alpha: 'discard',
    name: 'ProRes 422',
  },
} as const;

const scenePolicy =
  "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'";

const fontUrl = (face: SceneFace) => `${import.meta.env.BASE_URL}fonts/scene/${face.file}`;

// Clipper's scene fonts, known to the page: each file loads the first time a scene uses its family.
// A @font-face inside the stage's shadow root would not apply, so they are registered here.
let fontsRegistered = false;
/** Make Clipper's scene fonts known to the page. Safe to call again. */
export function registerFonts() {
  if (fontsRegistered) return;
  fontsRegistered = true;
  for (const { family, faces } of SCENE_FONTS)
    for (const face of faces)
      document.fonts.add(new FontFace(family, `url(${fontUrl(face)})`, { weight: face.weight }));
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    const failed = () => fail(reader.error ?? new Error('Could not read a font file.'));
    reader.onload = () => (typeof reader.result === 'string' ? done(reader.result) : failed());
    reader.onerror = failed;
    reader.readAsDataURL(blob);
  });

async function embedded(family: string, face: SceneFace) {
  const response = await fetch(fontUrl(face));
  if (!response.ok) throw new Error(`Could not load the font ${family}.`);
  const font = new Blob([await response.arrayBuffer()], { type: 'font/woff2' });
  return `@font-face { font-family: '${family}'; font-weight: ${face.weight}; src: url(${await dataUrl(font)}) format('woff2'); }`;
}

/**
 * The slide as one file to hand over: the scene with every Clipper font it names embedded, so it
 * plays the same in any browser with nothing beside it.
 * @throws when a font file cannot be loaded
 */
export async function packScene(html: string): Promise<string> {
  const doc = cleanDoc(html);
  renderTypedText(doc);
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = scenePolicy;
  const encoding = doc.createElement('meta');
  encoding.setAttribute('charset', 'utf-8');
  doc.head.prepend(policy, encoding);
  const fonts = fontsIn(serialize(doc.documentElement));
  if (fonts.length === 0) return serialize(doc.documentElement);
  const faces = await Promise.all(
    fonts.flatMap(({ family, faces }) => faces.map((face) => embedded(family, face))),
  );
  const credit = fonts.map(({ family, license }) => `${family} (${license})`).join(', ');
  const style = doc.createElement('style');
  style.textContent = `\n/* Fonts embedded by Clipper: ${credit}. */\n${faces.join('\n')}\n`;
  doc.head.append(style);
  return serialize(doc.documentElement);
}

/**
 * A downloaded slide as editable source for a new slide: Clipper reloads its own fonts by name.
 * The slide keeps its layers, so its keyframes still find them, and its own supported cadence.
 */
export function unpackScene(html: string) {
  const root = sourceRoot(html); // → inert <html>
  for (const el of root.querySelectorAll('meta[http-equiv], style'))
    if (
      el.matches('meta, style[data-type-render]') ||
      el.textContent.includes('Fonts embedded by Clipper')
    )
      el.remove();
  for (const layer of root.querySelectorAll(
    '.scene :is([data-type-points], [data-typing-ranges]) > [data-layer-id]:has([data-glyph])',
  ))
    layer.replaceChildren(layer.textContent);
  const fps = root.querySelector('.scene')?.getAttribute('data-fps');
  const source = serialize(root);
  return {
    html: source,
    rate: SCENE_RATES.find((rate) => rate === fps), // absent → the deck's cadence
    layers: parseScene(source).layers.filter(({ uid }) => uid), // → identities to keep
  };
}

/** The ProRes flavour an export writes: 4444 keeps the canvas's transparency, 422 drops it. */
export const flavour = (alpha: boolean) => PRORES[alpha ? 'alpha' : 'opaque'];

/** Whether this browser can draw HTML into a canvas at all. */
export function supportsHtmlInCanvas() {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('content', 'drawable');
  return (canvas as unknown as { content?: string }).content === 'drawable';
}

const SVG = 'http://www.w3.org/2000/svg';

function svgReference(value: string, owner: Element | null) {
  return (
    /^#[\w-]+$/.test(value) &&
    !!owner?.matches('linearGradient, radialGradient, pattern') &&
    !!owner.closest('svg')?.querySelector(`#${CSS.escape(value.slice(1))}`)
  );
}

function svgAttribute({ name, value, ownerElement }: Attr) {
  if (name === 'xmlns') return value === SVG;
  if (geometry.has(name)) return /^[\w.,+\s%-]+$/.test(value);
  if (name === 'href' || name === 'xlink:href') return svgReference(value, ownerElement);
  const property = name === 'gradientTransform' || name === 'patternTransform' ? 'transform' : name;
  if (!svgPaint.test(property) || /[;{}]/.test(value)) return false;
  const declaration = `${property}:${value}`;
  return localCss(declaration) === declaration;
}

function refuse(feature: string): never {
  throw new Error(`Unsupported ${feature}. The slide was not changed.`);
}

// Told about each feature the stage leaves out: a validator refuses, a drawer may list it.
type Drop = (feature: string) => void;

function checkedCss(css: string, drop: Drop) {
  const kept = localCss(css);
  if (kept !== css) drop('scene CSS');
  return kept;
}

function cleanElement(el: Element, drop: Drop) {
  const svg = el.namespaceURI === SVG;
  const hidden = el.matches('text, tspan') && el.closest(svgDefinitions);
  if (el.hasAttribute('is') || hidden || !(svg ? sceneSvg : sceneHtml).has(el.localName)) {
    drop(`element <${el.localName}>`);
    el.remove();
    return;
  }
  cleanAttributes(el, svg, drop);
}

function cleanAttributes(el: Element, svg: boolean, drop: Drop) {
  for (const attr of [...el.attributes]) {
    const { name, value } = attr;
    if (name === 'style') attr.value = checkedCss(value, drop);
    else if (
      !/^(?:class|id|data-[\w-]+)$/.test(name) &&
      !(name === 'aria-hidden' && /^(?:true|false)$/.test(value)) &&
      !(svg && svgAttribute(attr))
    ) {
      drop(`attribute ${name}`);
      el.removeAttributeNode(attr);
    }
  }
}

function requireSceneEnvelope(fragment: Element, root: Element | null) {
  if (!root) refuse('slide without a .scene root');
  for (const el of fragment.querySelectorAll('*')) {
    if (root.contains(el)) continue;
    if (el.matches('head, body, style:not([data-type-render]), title') && !el.attributes.length)
      continue;
    if (el.matches('body[style]')) refuse('page styles; set color on .scene instead');
    if (el.matches('meta[charset]') && el.attributes.length === 1) continue;
    refuse(`element <${el.localName}> outside the artwork`);
  }
}

// The canvas mounts .scene without the standalone page around it. Reject page text colors that
// would depend on those missing ancestors instead of silently showing a different slide.
function requireSceneColors(css: string, doc: Document) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSStyleRule) || !rule.style.color) continue;
    if (doc.body.matches(rule.selectorText) || doc.documentElement.matches(rule.selectorText))
      refuse('page text color; set color on .scene instead');
  }
}

function copyLocalStyles(fragment: Element, doc: Document, strict: boolean, drop: Drop) {
  for (const input of fragment.querySelectorAll('style:not([data-type-render])')) {
    const style = doc.createElement('style');
    style.textContent = checkedCss(input.textContent, drop);
    if (strict) requireSceneColors(style.textContent, doc);
    doc.head.append(style);
  }
}

function cleanDoc(html: string, strict = false, drop: Drop = strict ? refuse : () => {}): Document {
  // A template's contents cannot fetch. Transfer only sanitized artwork into a fresh document.
  const fragment = sourceRoot(html);
  const doc = document.implementation.createHTMLDocument(
    fragment.querySelector('title')?.textContent ?? 'Slide',
  );
  copyLocalStyles(fragment, doc, strict, drop);
  const root = fragment.querySelector('.scene');
  if (strict) requireSceneEnvelope(fragment, root);
  if (root) {
    for (const el of [root, ...root.querySelectorAll('*')]) cleanElement(el, drop);
    if (fragment.contains(root)) doc.body.append(root);
  }
  for (const layer of doc.querySelectorAll(
    '[data-type-points] > [data-layer-id]:has([data-glyph])',
  ))
    layer.replaceChildren(layer.textContent);
  return doc;
}

/** Validate the proposal without changing its source. @throws if the stage would omit artwork. */
export function requireEditableScene(html: string) {
  cleanDoc(html, true);
}

/** What the stage leaves out when it draws this slide, such as `scene CSS`; empty when nothing. */
export function omitted(html: string): string[] {
  const dropped = new Set<string>();
  cleanDoc(html, false, (feature) => dropped.add(feature));
  return [...dropped];
}

function identifyLayer(
  el: Element,
  { uid, name, clipColor }: Pick<Layer, 'uid' | 'name' | 'clipColor'> = {
    uid: crypto.randomUUID(),
    name: '',
    clipColor: '',
  },
) {
  const claimed = el.getAttribute('data-layer-id');
  if (claimed && claimed !== uid)
    throw new Error(`Conflicting layer identity for ${el.id}. The slide was not changed.`);
  el.setAttribute('data-layer-id', uid);
  el.setAttribute('data-layer-name', el.getAttribute('data-layer-name') ?? name);
  if (clipColor && !el.hasAttribute('data-clip-color'))
    el.setAttribute('data-clip-color', clipColor);
}

/** Assign identities when accepting a scene, retaining them across edits to existing layers.
 * @throws if a reply repeats a selector or claims another layer's identity.
 */
export function cleanScene(html: string, previous: Layer[], rate: SceneRate) {
  const doc = sourceRoot(html);
  doc.querySelector('.scene')?.setAttribute('data-fps', rate);
  const prior = new Map(previous.map((layer) => [layer.id, layer]));
  const seen = new Set<string>();
  const uids = new Set<string>();
  for (const el of doc.querySelectorAll('.scene [id]')) {
    if (seen.has(el.id))
      throw new Error(`Conflicting layer identity for ${el.id}. The slide was not changed.`);
    seen.add(el.id);
    if (el.closest(svgDefinitions)) continue;
    // An explicitly empty identity starts a new layer even if it reuses a CSS selector.
    identifyLayer(el, el.getAttribute('data-layer-id') === '' ? undefined : prior.get(el.id));
    const uid = el.getAttribute('data-layer-id')!;
    if (uids.has(uid))
      throw new Error(`Conflicting layer identity for ${el.id}. The slide was not changed.`);
    uids.add(uid);
  }
  return migrateSceneClips(serialize(doc), doc);
}

/** Migrate clips using the same sanitized artwork and styles the preview draws. */
export function migrateSceneClips(html: string, doc = sourceRoot(html)) {
  return convertEntrances(html, doc, () => sampleSceneStyles(cleanDoc(html)));
}

/** Change the scene cadence without retiming its CSS animations. */
export function setSceneRate(html: string, rate: SceneRate) {
  const doc = sourceRoot(html);
  doc.querySelector('.scene')?.setAttribute('data-fps', rate);
  return serialize(doc);
}

/** Edit a timeline label without changing the layer's selector or artwork. */
export function setLayerLabel(
  html: string,
  uid: string,
  attribute: 'data-layer-name' | 'data-clip-color',
  value: string,
) {
  const doc = sourceRoot(html);
  const el = doc.querySelector(`[data-layer-id="${CSS.escape(uid)}"]`);
  if (!el) return html;
  if (value) el.setAttribute(attribute, value);
  else el.removeAttribute(attribute);
  return serialize(doc);
}

function clipColor(el: Element) {
  const custom = el.getAttribute('data-clip-color');
  if (custom && /^#[\da-f]{6}$/i.test(custom)) return custom;
  if (el.id.startsWith('shape-')) return '#76b9c0';
  if (el.id.startsWith('text-')) return '#b29bdc';
  if (el.id.startsWith('line-') || el.matches('line, polyline')) return '#e8ad73';
  return el.textContent.trim() ? '#b29bdc' : '#76b9c0';
}

/** Read the identity and display text of a mounted or parsed scene layer. */
export const layerOf = (element: Element): Layer => ({
  uid: element.getAttribute('data-layer-id')!,
  id: element.id,
  name: element.getAttribute('data-layer-name') ?? '',
  clipColor: clipColor(element),
  preview: String(element.textContent).trim().slice(0, 28) || element.localName,
});

/** Scene text → what the stage mounts and the timeline lists. */
export function parseScene(html: string): Parsed {
  const doc = cleanDoc(html);
  renderTypedText(doc);
  const root = doc.querySelector<HTMLElement>('.scene') ?? doc.body;
  const body = root.outerHTML;
  const rate = sceneRate(root.dataset.fps);
  const fps = rateFps(rate);
  return {
    css: [...doc.querySelectorAll('style')].map((style) => style.textContent).join('\n'),
    body,
    rate,
    fps,
    frames: Math.max(1, toFrames(Math.min(86400, Number(root.dataset.duration) || 10), fps)),
    layers: [...root.querySelectorAll('[id]')]
      .filter((el) => !el.closest(svgDefinitions))
      .map(layerOf),
  };
}

const shadowOf = (host: HTMLElement) => host.shadowRoot ?? host.attachShadow({ mode: 'open' });

/** The media-pool iframe shares the stage's sanitized artwork and the portable slide's CSP. */
export const thumbnailHtml = ({ css, body }: Parsed) =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="${scenePolicy}"><style>${css}</style>${body}`;

// Filtered SVG pictures already drawn to pixels, by data URL. A canvas paint runs an SVG's filters
// again every frame, which takes seconds for a marbled backdrop. Holding the decoded image keeps it
// ready for the first exported frame.
// ponytail: kept until the page closes; revoke old ones if slides ever carry many backdrops.
const drawings = new Map<string, { image: HTMLImageElement; scale: number }>();
const FILTERED = /data:image\/svg\+xml,[^"\r\n]*?%3Cfilter[^"\r\n]*/gi;

// Draws one SVG picture at the largest size the mounted scene covers with it, because shrinking pixels
// would soften its grain. → whether it is new. One without a size of its own stays SVG.
async function drawPicture(host: HTMLElement, url: string): Promise<boolean> {
  if (!/^[^,]*,%3Csvg(?=(?:(?!%3E).)*\swidth=)(?=(?:(?!%3E).)*\sheight=)/i.test(url)) return false;
  const image = new Image();
  image.src = url;
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  const covers = [...shadowOf(host).querySelectorAll<HTMLElement>('*')].flatMap((el) => {
    const { backgroundImage, backgroundSize } = getComputedStyle(el);
    return backgroundSize === 'cover' &&
      backgroundImage.includes(drawings.get(url)?.image.src ?? url)
      ? [Math.max(el.offsetWidth / width, el.offsetHeight / height)]
      : [];
  });
  const scale = Math.max(...covers) > 0 ? Math.max(...covers) : 1;
  if (drawings.get(url)?.scale === scale) return false;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) return false;
  const flat = new Image();
  flat.src = URL.createObjectURL(blob);
  await flat.decode();
  drawings.set(url, { image: flat, scale });
  return true;
}

// Draws the filtered pictures of a mounted scene, for its next mount. → whether any is new. One that
// cannot be drawn stays SVG: slower, and the same picture.
async function drawPictures(host: HTMLElement, { css }: Parsed): Promise<boolean> {
  const urls = [...new Set(css.match(FILTERED))];
  const drawn = await Promise.all(urls.map((url) => drawPicture(host, url).catch(() => false)));
  return drawn.includes(true);
}

// Mounts the scene. Alpha drops only the scene's own background, so what is left is what was
// drawn: inline and important, which no rule in the scene outranks.
/** Draw a parsed scene into `host`'s shadow root. The design check mounts exactly what export does. */
export function mount(host: HTMLElement, scene: Parsed, alpha: boolean) {
  if (scene.body.includes('data-glyph')) registerTypeProperty();
  const template = document.createElement('template');
  template.innerHTML = `<style>:host { all: initial; display: block; }\n${scene.css.replace(FILTERED, (url) => drawings.get(url)?.image.src ?? url)}</style>${scene.body}`;
  if (alpha)
    template.content
      .querySelector<HTMLElement>('.scene')
      ?.style.setProperty('background', 'transparent', 'important');
  shadowOf(host).replaceChildren(template.content);
}

/** Hold every CSS animation in a mounted scene paused on `frame`. */
export function holdFrame(host: HTMLElement, frame: number, fps: number) {
  for (const animation of shadowOf(host).getAnimations()) {
    animation.pause();
    animation.currentTime = (frame * 1000) / fps;
  }
}

// Holds a frame and asks for a paint of it.
function seek({ canvas, host }: Stage, frame: number, fps: number) {
  holdFrame(host, frame, fps);
  canvas.requestPaint();
}

// The selection ring, drawn over the scene in canvas pixels.
// A layer's bounding box in its clip colour: solid for the selected layer, dashed for the others.
function ring(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  layer: Element,
  colour: string,
  selected: boolean,
) {
  const frame = canvas.getBoundingClientRect();
  const box = layer.getBoundingClientRect();
  const scale = SCENE.width / frame.width; // → canvas pixels per CSS pixel
  // Off its clip the element is not on screen, so it has no box.
  if (getComputedStyle(layer).visibility === 'hidden') return;
  context.setLineDash(selected ? [] : [8 * scale, 6 * scale]);
  context.strokeStyle = colour;
  context.lineWidth = (selected ? 2 : 1) * scale;
  context.strokeRect(
    (box.left - frame.left) * scale,
    (box.top - frame.top) * scale,
    box.width * scale,
    box.height * scale,
  );
}

/** HTML-in-Canvas keeps hit testing on the drawn elements, so a click names its layer. */
export function layerAt(event: Event, host: Element | null): string | null {
  const hit = event
    .composedPath()
    .find((target) => target instanceof Element && target.id && target !== host);
  return hit instanceof Element && hit.closest('.scene') ? hit.getAttribute('data-layer-id') : null;
}

/** Saves `blob` through the browser's own download. */
export function download(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// One paint of the canvas, or the abort that ends the wait when a hidden tab never paints.
const painted = (canvas: HTMLCanvasElement, signal: AbortSignal) =>
  new Promise<void>((done, fail) => {
    const stop = () => fail(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    const drawn = () => {
      signal.removeEventListener('abort', stop);
      done();
    };
    canvas.addEventListener('paint', drawn, { once: true, signal });
  });

let proResRegistered = false;
async function registerProRes() {
  const { registerProResEncoder } = await import('prores-wasm-encoder/mediabunny');
  if (!proResRegistered) registerProResEncoder();
  proResRegistered = true;
}

// Renders the mounted scene to a ProRes .mov, one seeked frame at a time.
async function renderMov(
  stage: Stage,
  { frames, fps }: Parsed,
  alpha: boolean,
  onProgress: (progress: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  if (frames > toFrames(120, fps))
    throw new Error('ProRes export supports compositions up to 2 minutes.');
  await registerProRes();
  signal.throwIfAborted();
  const { fullCodecString, bitrate, alpha: keep } = flavour(alpha);
  const output = new Output({ format: new MovOutputFormat(), target: new BufferTarget() });
  try {
    const source = new CanvasSource(stage.canvas, {
      codec: 'prores',
      fullCodecString,
      bitrate,
      alpha: keep,
    });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    for (let frame = 0; frame < frames; frame++) {
      signal.throwIfAborted();
      const drawn = painted(stage.canvas, signal); // → resolves once this frame has been drawn
      seek(stage, frame, fps);
      await drawn;
      signal.throwIfAborted();
      await source.add(frame / fps, 1 / fps);
      onProgress((frame + 1) / frames);
    }
    signal.throwIfAborted();
    await output.finalize();
    return new Blob([output.target.buffer as ArrayBuffer], { type: 'video/quicktime' });
  } finally {
    if (output.state !== 'finalized') await output.cancel();
  }
}

/**
 * The stage for one scene: the canvas and host to render, and the export. Every CSS animation is
 * held paused on frame `now`, so the preview and the export draw frames the same way. An export renders
 * the scene as it stood when it began: edits made meanwhile show once it ends.
 */
export function useStage(
  scene: Parsed,
  alpha: boolean,
  selected: string | null,
  now: number,
  boxes = true,
) {
  const canvasRef = useRef<DrawableCanvas>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  // The layers the paint handler boxes, and the selected one among them; none in export.
  const outline = useRef<{ layers: Layer[]; selected: string | null } | null>(null);
  const exporting = useRef(false);
  const [progress, setProgress] = useState<number | null>(null);
  const idle = progress === null;
  const stage = (): Stage | null =>
    canvasRef.current && hostRef.current
      ? { canvas: canvasRef.current, host: hostRef.current }
      : null;

  // The canvas repaints from the live DOM whenever asked: the scene, then the selection ring.
  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    const context = canvas.getContext('2d') as DrawableContext;
    const paint = () => {
      context.reset();
      context.drawElementImage(host, 0, 0, SCENE.width, SCENE.height);
      for (const { id, clipColor } of outline.current?.layers ?? []) {
        const layer = shadowOf(host).getElementById(id);
        if (layer) ring(context, canvas, layer, clipColor, id === outline.current?.selected);
      }
    };
    canvas.addEventListener('paint', paint);
    // A font that arrives after the first paint changes the layout: draw again.
    const repaint = () => canvas.requestPaint();
    registerFonts();
    document.fonts.addEventListener('loadingdone', repaint);
    return () => {
      canvas.removeEventListener('paint', paint);
      document.fonts.removeEventListener('loadingdone', repaint);
    };
  }, []);

  const remount = useEffectEvent(() => {
    const mounted = stage();
    if (!mounted || exporting.current) return;
    mount(mounted.host, scene, alpha);
    seek(mounted, now, scene.fps);
  });

  useEffect(() => {
    const mounted = stage();
    if (!mounted || exporting.current) return;
    mount(mounted.host, scene, alpha);
    let shown = true;
    void drawPictures(mounted.host, scene).then((drawn) => {
      if (drawn && shown) remount();
    });
    return () => {
      shown = false;
    };
  }, [scene, alpha, idle]);

  useEffect(() => {
    const mounted = stage();
    if (!mounted || exporting.current) return;
    outline.current = boxes ? { layers: scene.layers, selected } : null;
    seek(mounted, now, scene.fps);
  }, [now, scene, alpha, selected, boxes, idle]);

  const exportMov = async (withAlpha: boolean, signal: AbortSignal) => {
    const mounted = stage();
    if (!mounted || exporting.current) throw new Error('The scene is not ready to export.');
    exporting.current = true;
    outline.current = null;
    setProgress(0);
    try {
      mount(mounted.host, scene, withAlpha);
      if (await drawPictures(mounted.host, scene)) mount(mounted.host, scene, withAlpha);
      await document.fonts.ready;
      signal.throwIfAborted();
      return await renderMov(mounted, scene, withAlpha, setProgress, signal);
    } finally {
      exporting.current = false;
      mount(mounted.host, scene, alpha);
      outline.current = boxes ? { layers: scene.layers, selected } : null;
      seek(mounted, now, scene.fps);
      setProgress(null);
    }
  };

  return { canvasRef, hostRef, progress, exportMov };
}

/** Advances the scene clock within the marked range, optionally wrapping or reversing. */
export function usePlayback(
  playing: boolean,
  length: number,
  fps: number,
  now: number,
  setTime: (frame: number) => void,
  stop: () => void,
) {
  const [inMark, setIn] = useState(0);
  const [outMark, setOut] = useState(Infinity);
  const [loop, setLoop] = useState(false);
  const [pingPong, setPingPong] = useState(false);
  const end = Math.min(outMark, length - 1);
  const start = Math.min(inMark, Math.max(0, end - 1));
  const initialFrame = useEffectEvent(() => (now < start || now >= end ? start : now));
  const modes = useEffectEvent(() => ({ loop, pingPong, wrap: loop && !pingPong }));
  const finish = useEffectEvent(stop);
  useEffect(() => {
    if (!playing) return;
    let frame = initialFrame();
    let direction = 1;
    let last = performance.now();
    let raf = requestAnimationFrame(function tick(at) {
      const { loop, pingPong, wrap } = modes();
      if (!pingPong) direction = 1;
      frame += (((at - last) * fps) / 1000) * direction;
      last = at;
      if (wrap) {
        // Out is an included frame. Wrap at the start of the following frame.
        frame = start + ((frame - start) % (end - start + 1));
      } else {
        const boundary = direction === 1 ? end : start;
        if (direction * (frame - boundary) >= 0) {
          frame = boundary;
          if (start === end || (!loop && (direction === -1 || !pingPong))) {
            setTime(frame);
            finish();
            return;
          }
          direction *= -1;
        }
      }
      setTime(frame);
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, start, end, fps, setTime]);
  return { start, end, setIn, setOut, loop, setLoop, pingPong, setPingPong };
}
