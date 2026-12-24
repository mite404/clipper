// An infographic scene is one HTML file: a `.scene` element, a <style>, and nothing else. The file's
// text is the only copy of the scene, so every inspector edit and model reply is a text edit here.

import { tokenize, TokenType, type CSSToken } from '@csstools/css-tokenizer';
import {
  isSimpleBlockNode,
  isTokenNode,
  parseListOfComponentValues,
  type ComponentValue,
} from '@csstools/css-parser-algorithms';
import { SCENE_FONTS, type SceneFont } from './scene-fonts';
import VOCABULARY from './scene-vocabulary.json';
import { FPS } from './timeline-model';

/** The fixed prototype frame, on the editor's own frame grid. */
export const SCENE = { width: 1920, height: 1080 } as const;

/** Frame-rate labels stored in the scene and offered in composition settings. */
export const SCENE_RATES = ['24', '23.976', '30'] as const;
export type SceneRate = (typeof SCENE_RATES)[number];

/** Existing slides and fresh installations use the original 30 fps until a rate is chosen. */
export const sceneRate = (value: unknown): SceneRate =>
  SCENE_RATES.find((rate) => rate === value) ?? '30';

/** 23.976 is the display label for NTSC film cadence. */
export const rateFps = (rate: SceneRate) => (rate === '23.976' ? 24000 / 1001 : Number(rate));

/** A CSS time in seconds → the whole scene frame it lands on. */
export const toFrames = (seconds: number, fps: number) => Math.round(seconds * fps);

/** Whole frames → the CSS time that lands on them: 21 → "0.7s". */
// Rounded down, never up: a clip that began a hair after its frame would miss its own first frame.
export const frameTime = (frames: number, fps: number) =>
  `${Math.floor((frames / fps) * 1e4 + 1e-6) / 1e4}s`;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// CSS comments blanked to spaces: a search in the mask never lands in a comment, and its offsets
// are offsets in the text.
const masked = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, (comment) => ' '.repeat(comment.length));

// Where the body of `selector`'s own rule sits in the scene text: a flat `selector { ... }` that
// names nothing else, and the last one, as the cascade picks it. `#a, #b { }` is not `#b`'s own.
// ponytail: found by text, so a rule nested in @media or holding a `}` in a string is missed. Move
// to a CSS parser if scenes start nesting layer rules.
function ruleBody(scene: string, selector: string) {
  // The lead is looked behind, not consumed: one rule's closing brace is the next rule's lead.
  const own = new RegExp(`(?<=[}>]\\s*)${escape(selector)}\\s*\\{([^{}]*)\\}`, 'g');
  const found = [...masked(scene).matchAll(own)].at(-1);
  if (!found) return undefined;
  const end = found.index + found[0].length - 1; // → the closing brace
  return { start: end - (found[1]?.length ?? 0), end };
}

// A declaration of `property` in a rule body; the lead keeps `left` out of `padding-left`.
const declaration = (property: string, includeAnimation = false) =>
  new RegExp(
    `(^|[;\\s])((?:${escape(property)}${includeAnimation ? '|animation' : ''})\\s*:\\s*)([^;]+)`,
    'g',
  );

/** The value `selector`'s own rule declares for `property` in the scene text, if any. */
export function getDecl(scene: string, selector: string, property: string): string | undefined {
  const at = ruleBody(scene, selector);
  if (!at) return undefined;
  const body = masked(scene.slice(at.start, at.end));
  if (property.startsWith('animation-') && declaration('animation').test(body)) {
    // Let the browser expand the shorthand and resolve later longhand overrides in source order.
    const style = document.createElement('span').style;
    style.cssText = body;
    return style.getPropertyValue(property) || undefined;
  }
  return [...body.matchAll(declaration(property))].at(-1)?.[3]?.trim();
}

/** `selector`'s own rule as it stands in the scene text, for showing beside its controls. */
export function getRule(scene: string, selector: string): string | undefined {
  const at = ruleBody(scene, selector);
  if (!at) return undefined;
  const body = scene.slice(at.start, at.end);
  const pad = /\n([ \t]*)$/.exec(body)?.[1] ?? ''; // → the rule's indent in the file
  return `${selector} {${body}}`.replaceAll(`\n${pad}`, '\n');
}

/** The scene text without any flat rule of `selector`'s own. */
export function removeRule(scene: string, selector: string): string {
  const at = ruleBody(scene, selector);
  if (!at) return scene;
  const from = scene.lastIndexOf(selector, at.start);
  return removeRule(scene.slice(0, from) + scene.slice(at.end + 1), selector);
}

// Scene styles describe geometry, paint and timing. They have no resource references, environment
// lookups or user-defined functions. Token names are decoded by the CSS Syntax tokenizer.
const sceneFunctions = new Set(
  (
    'calc min max clamp round mod rem sin cos tan asin acos atan atan2 pow sqrt hypot log exp abs sign ' +
    'rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark ' +
    'linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient ' +
    'cubic-bezier steps linear translate translateX translateY translateZ translate3d scale scaleX scaleY scaleZ scale3d ' +
    'rotate rotateX rotateY rotateZ rotate3d skew skewX skewY matrix matrix3d perspective ' +
    'inset rect xywh circle ellipse polygon path shape minmax repeat fit-content ' +
    'is not where nth-child url blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia'
  )
    .toLowerCase()
    .split(' '),
);

/** The CSS properties a scene may use. */
export const sceneProperties = new Set(
  (
    'position inset top left right bottom width height min-width max-width min-height max-height ' +
    'display box-sizing margin padding overflow visibility z-index gap place-items align-items justify-content ' +
    'flex flex-direction flex-wrap grid-template-columns grid-template-rows ' +
    'background background-color background-image background-size background-repeat background-blend-mode ' +
    'color border border-color border-width border-style border-radius box-shadow ' +
    'content isolation mix-blend-mode pointer-events ' +
    'font font-family font-size font-weight font-style line-height letter-spacing white-space text-align text-transform ' +
    'backdrop-filter filter opacity transform transform-origin translate rotate scale clip-path ' +
    'fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset ' +
    'animation animation-name animation-delay animation-duration animation-fill-mode animation-timing-function ' +
    'animation-direction animation-iteration-count animation-play-state --clipper-typed --return-head ' +
    'inset-inline inset-block aspect-ratio overflow-x overflow-y object-fit object-position box-decoration-break ' +
    'align-content align-self justify-items justify-self place-content place-self order row-gap column-gap flex-grow flex-shrink flex-basis ' +
    'grid grid-template grid-template-areas grid-area grid-row grid-column grid-row-start grid-row-end grid-column-start grid-column-end ' +
    'grid-auto-flow grid-auto-columns grid-auto-rows background-position background-origin background-clip background-attachment ' +
    'outline outline-color outline-style outline-width outline-offset border-image border-image-source border-image-slice ' +
    'border-image-width border-image-outset border-image-repeat text-shadow text-decoration text-decoration-color ' +
    'text-decoration-line text-decoration-style text-decoration-thickness text-underline-offset text-indent ' +
    'text-overflow text-wrap text-wrap-style overflow-wrap word-break word-spacing font-variant font-variation-settings font-feature-settings ' +
    'perspective perspective-origin transform-box transform-style backface-visibility offset offset-path offset-distance offset-anchor offset-position offset-rotate ' +
    'mask mask-image mask-mode mask-position mask-size mask-repeat mask-origin mask-clip mask-composite mask-type ' +
    'clip-rule fill-rule fill-opacity stroke-opacity stroke-miterlimit paint-order vector-effect shape-rendering ' +
    'stop-color stop-opacity flood-color flood-opacity lighting-color color-interpolation color-interpolation-filters marker marker-start marker-mid marker-end ' +
    'border-top border-right border-bottom border-left padding-top padding-right padding-bottom padding-left ' +
    'margin-top margin-right margin-bottom margin-left border-top-left-radius border-top-right-radius ' +
    'border-bottom-left-radius border-bottom-right-radius ' +
    '-webkit-backdrop-filter -webkit-font-smoothing -moz-osx-font-smoothing'
  ).split(' '),
);

const fragmentProperties =
  /^(?:fill|stroke|(?:backdrop-)?filter|clip-path|mask(?:-image)?|offset(?:-path)?|marker(?:-start|-mid|-end)?)$/;

const refusedTokens = new Set([TokenType.BadURL, TokenType.BadString]);
// A picture travels inside the scene text, never as an address to fetch.
const still = 'data:image/(?:jpeg|png|webp);base64,[a-z\\d+/=]+';
const embedded = (value: unknown) =>
  typeof value === 'string' && new RegExp(`^${still}$`, 'i').test(value);
// A drawn texture, such as grain. Words in it would escape the text layers, so it holds none.
const svgImage = (value: string) =>
  value.length <= 32_768 &&
  /^data:image\/svg\+xml,%3csvg\b[^<>\\\r\n]*$/i.test(value) &&
  !/%3c(?:[\w-]+(?::|%3a))?(?:text|foreignobject)\b/i.test(value);

/**
 * The text with every embedded payload, whatever its type, swapped for a short name, so a prompt
 * never carries media; `restore` puts the payloads back into the model's reply.
 * @throws when media remains that cannot be swapped out, so nothing is sent
 */
export function withoutStills(text: string) {
  const refuse = () => {
    throw new Error(
      'This slide holds media that cannot be left out of the prompt. Nothing was sent.',
    );
  };
  const stills: string[] = [];
  text = text.replace(/(["'])(data:image\/svg\+xml,[^\r\n]*?)\1/gi, (match, quote, url) =>
    svgImage(url) ? `${quote}clipper-still-${stills.push(url)}${quote}` : match,
  );
  // Other plain-text media has no payload that a short name can stand for.
  const media = text.match(/data:[\w.+-]+\/[\w.+-]+[;,][^\s"')]*/gi) ?? [];
  if (media.some((url) => !/;base64,/i.test(url))) refuse();
  // A data: URL, or any long encoded run, which also catches a payload behind an escaped prefix.
  const short = text.replace(/data:[^\s"'()\\<>]+|[a-z\d+/=%]{64,}/gi, (found, at: number) => {
    // A data: URL must end at its closing quote, bracket or tag; one wrapped over lines would
    // leave its continuation in the prompt.
    if (/^data:/i.test(found) && !/^["')>]?$/.test(text.charAt(at + found.length))) refuse();
    return `clipper-still-${stills.push(found)}`;
  });
  if (/;base64,/i.test(short)) refuse();
  const restore = (reply: string) =>
    reply.replace(/clipper-still-(\d+)/g, (name, n: string) => stills[Number(n) - 1] ?? name);
  return { short, restore };
}

function allowedImageUrl(value: string, property: string) {
  return embedded(value) || (fragmentProperties.test(property) && /^#[\w-]+$/.test(value));
}

function allowedQuotedUrl(value: string, property: string) {
  return (
    allowedImageUrl(value, property) ||
    (/^(?:background|mask)(?:-image)?$/.test(property) && svgImage(value))
  );
}

// A value token: a scene function, or an embedded picture, which arrives as one URL token
// unquoted or as url( then a string when quoted.
function allowedValue(token: CSSToken, next: CSSToken | undefined, property: string) {
  if (token[0] === TokenType.URL) return allowedImageUrl(token[4].value, property);
  // Words a pseudo-element writes are in no text layer, so it may only draw.
  if (property === 'content' && token[0] === TokenType.String) return !token[4].value.trim();
  if (token[0] !== TokenType.Function) return !refusedTokens.has(token[0]);
  const name = token[4].value.toLowerCase();
  if (name !== 'url') return sceneFunctions.has(name);
  // CSS backgrounds load SVG in image mode. It cannot run scripts or fetch external resources.
  return next?.[0] === TokenType.String && allowedQuotedUrl(next[4].value, property);
}

const allowedPseudo = (token?: CSSToken) =>
  token?.[0] === TokenType.Colon ||
  (token?.[0] === TokenType.Ident &&
    /^(before|after|first-child|last-child)$/i.test(token[4].value));

function allowed(tokens: CSSToken[], selector = false) {
  const significant = tokens.filter(
    ([type]) => type !== TokenType.Comment && type !== TokenType.Whitespace,
  );
  let declaration = '';
  return significant.every((token, index) => {
    if (token[1].includes('<')) return false;
    if ([';', '{', '}'].includes(token[1])) declaration = '';
    if (token[0] === TokenType.Colon) {
      if (selector) return allowedPseudo(significant[index + 1]);
      const property = significant[index - 1];
      declaration = property?.[0] === TokenType.Ident ? property[4].value.toLowerCase() : '';
      return sceneProperties.has(declaration);
    }
    if (token[0] === TokenType.AtKeyword) return token[4].value.toLowerCase() === 'keyframes';
    return allowedValue(token, significant[index + 1], declaration);
  });
}

// Component values keep quoted semicolons, functions and nested blocks together. A disallowed
// at-rule consumes its block; its declarations never escape into the surrounding rule list.
function localParts(nodes: ComponentValue[]): string {
  const kept: string[] = [];
  let part: ComponentValue[] = [];
  const flush = (suffix: string) => {
    if (
      allowed(
        part.flatMap((node) => node.tokens()),
        suffix.startsWith('{'),
      )
    )
      kept.push(part.join('') + suffix);
    part = [];
  };
  for (const node of nodes) {
    if (isSimpleBlockNode(node) && node.startToken[0] === TokenType.OpenCurly) {
      const body = localParts(node.value);
      if (body.trim()) flush(`{${body}}`);
      else part = [];
    } else if (isTokenNode(node) && node.value[0] === TokenType.Semicolon) flush(';');
    else part.push(node);
  }
  flush('');
  return kept.join('');
}

/** Keep local declarations without emitting literal `<` into a serialized style element. */
export function localCss(css: string): string {
  const tokens = tokenize({ css });
  if (!css.includes('<') && allowed(tokens)) return css;
  for (const token of tokens) {
    if (token[0] === TokenType.Comment && token[1].includes('<')) token[1] = '/**/';
  }
  return localParts(parseListOfComponentValues(tokens));
}

// The rule body with a declaration's value swapped: only the value changes.
function withValue(body: string, found: RegExpExecArray, value: string) {
  const from = found.index + (found[1] ?? '').length + (found[2] ?? '').length;
  const to = from + (found[3] ?? '').trimEnd().length;
  return body.slice(0, from) + value + body.slice(to);
}

// The rule body with one more declaration, in the rule's own indent.
function withDecl(body: string, property: string, value: string) {
  const indent = /\n[ \t]*(?=\S)/.exec(body)?.[0] ?? ' ';
  const kept = body.trim() ? body.replace(/;?\s*$/, ';') : '';
  const tail = /\n[ \t]*$/.exec(body)?.[0] ?? ' ';
  return `${kept}${indent}${property}: ${value};${tail}`;
}

/**
 * Writes one declaration into `selector`'s own rule and returns the new scene text: the value is
 * replaced where the rule already declares the property, added where it does not, and a new rule
 * is appended to the last <style> when the selector has no rule of its own.
 */
export function setDecl(scene: string, selector: string, property: string, value: string): string {
  const at = ruleBody(scene, selector);
  if (!at)
    return scene.replace(
      /<\/style>(?![\s\S]*<\/style>)/,
      () => `${selector} { ${property}: ${value}; }\n</style>`,
    );
  const body = scene.slice(at.start, at.end);
  const candidates = declaration(property, property.startsWith('animation-'));
  // The winner is the last !important match, else the last match; the edit keeps its priority.
  const important = (found: RegExpExecArray) => /!\s*important\s*$/i.test(found[3] ?? '');
  const matches = [...masked(body).matchAll(candidates)];
  const winner = matches.filter(important).at(-1) ?? matches.at(-1);
  const priority = winner && important(winner) ? ' !important' : '';
  // If the shorthand wins, keep its other timing values and append a longhand override.
  const edited = winner?.[2]?.startsWith(property)
    ? withValue(body, winner, value + priority)
    : withDecl(body, property, value + priority);
  return scene.slice(0, at.start) + edited + scene.slice(at.end);
}

/** "0.6s" | "600ms" | "280px" | "0.72" → number, in seconds for times; `fallback` for anything else. */
export function toNumber(value: string | undefined, fallback: number): number {
  const text = value?.split(',')[0]?.trim() ?? '';
  const parsed = parseFloat(text);
  if (Number.isNaN(parsed)) return fallback;
  return text.endsWith('ms') ? parsed / 1000 : parsed;
}

/** The number `selector`'s own rule declares for `property`, or `fallback`. */
export function getNumber(scene: string, selector: string, property: string, fallback: number) {
  return toNumber(getDecl(scene, selector, property), fallback);
}

/** The frames layer `id`'s animation runs over; undefined for a layer its rule does not animate. */
export function getTiming(
  scene: string,
  id: string,
  fps: number = FPS,
): { start: number; end: number } | undefined {
  const selector = `#${id}`;
  if (!getDecl(scene, selector, 'animation-name')) return undefined;
  const start = toFrames(getNumber(scene, selector, 'animation-delay', 0), fps);
  return { start, end: start + toFrames(getNumber(scene, selector, 'animation-duration', 0), fps) };
}

/** Writes layer `id`'s animation window, in frames, as its delay and duration. */
export function setTiming(
  scene: string,
  id: string,
  start: number,
  end: number,
  fps: number = FPS,
): string {
  const selector = `#${id}`;
  const delays = getDecl(scene, selector, 'animation-delay')?.split(',') ?? [];
  const durations = getDecl(scene, selector, 'animation-duration')?.split(',') ?? [];
  const shift =
    end - start === toFrames(toNumber(durations[0], 0), fps)
      ? start - toFrames(toNumber(delays[0], 0), fps)
      : 0;
  const later = delays.slice(1).map((t) => frameTime(toFrames(toNumber(t, 0), fps) + shift, fps));
  const delayed = setDecl(
    scene,
    selector,
    'animation-delay',
    [frameTime(start, fps), ...later].join(', '),
  );
  return setDecl(
    delayed,
    selector,
    'animation-duration',
    [frameTime(end - start, fps), ...durations.slice(1).map((t) => t.trim())].join(', '),
  );
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };

// A layer that holds only text: its open tag, then the text up to its close tag.
// ponytail: found by text, so a `>` inside one of the tag's attribute values hides the layer's text.
const textOf = (id: string) =>
  new RegExp(`(<[\\w-]+\\b[^>]*\\sid\\s*=\\s*(["'])${escape(id)}\\2[^>]*>)([^<]*)(?=</)`);

/** Layer `id`'s text; undefined for a layer that holds other elements, such as an SVG line. */
export function getText(scene: string, id: string): string | undefined {
  return textOf(id)
    .exec(scene)?.[3]
    ?.replace(/^\s*\n\s*|\s*\n\s*$/g, '') // → the file's own line breaks around the text
    .replace(/&(amp|lt|gt|quot|#39);/g, (entity, name: string) => ENTITIES[name] ?? entity);
}

/** Writes layer `id`'s text and returns the new scene text; markup in `text` is written as text. */
export function setText(scene: string, id: string, text: string): string {
  const safe = text.replace(/[&<>]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt' }[c]};`);
  return scene.replace(textOf(id), (_, open: string) => open + safe);
}

// Whether `html` is a scene file: it has a `scene` class, as a whole token, and a <style>.
function isScene(html: string): boolean {
  const scene = /class\s*=\s*(["'])(?:(?!\1)[\s\S])*?(?<![\w-])scene(?![\w-])/; // not `scene-title`
  return scene.test(html) && /<style[\s>]/.test(html);
}

/**
 * The scene file in a model reply: the fenced html block when there is one, else the reply itself.
 * @throws when the reply is not a scene file, so a refusal or chat never replaces the scene
 */
export function sceneFromReply(reply: string): string {
  const html = (/```(?:html)?\s*\n([\s\S]*?)```/.exec(reply)?.[1] ?? reply).trim();
  if (!isScene(html)) throw new Error('The model did not return a scene file.');
  return html;
}

// A family as CSS may write it, bare: `'Lora'` → `Lora`.
const unquoted = (family: string) => family.trim().replace(/^(['"])(.*)\1$/, '$2');

/** The family a `font-family` value asks for first: `'Lora', serif` → `Lora`. */
export const firstFamily = (value: string | undefined) =>
  value === undefined ? undefined : unquoted(value.split(',')[0] ?? '');

/** The Clipper fonts a scene's CSS names in a `font-family`, which a packed slide must carry. */
export function fontsIn(scene: string): SceneFont[] {
  const named = new Set(
    [...masked(scene).matchAll(/font-family\s*:([^;}]*)/gi)]
      .flatMap((found) => (found[1] ?? '').split(','))
      .map((family) => unquoted(family).toLowerCase()),
  );
  return SCENE_FONTS.filter(({ family }) => named.has(family.toLowerCase()));
}

// The vocabulary's layer ids as patterns: "shape-box-N" → shape-box-1, shape-box-2, …
const LAYER_IDS = VOCABULARY.layers.map(({ id }) => new RegExp(`^${id.replace('-N', '-\\d+')}$`));
const MOTIONS = new Set(VOCABULARY.motions.map(({ name }) => name));

// Every layer in a scene file and the kind it is: an <svg> is a line, an element that holds words
// is text, anything else is a shape.
// ponytail: read as text up to the element's first close tag, so a layer nested inside a layer of
// the same tag is cut short. Read the DOM instead if scenes start nesting layers.
function layersIn(scene: string) {
  const open = /<([\w-]+)\b[^>]*?\sid\s*=\s*["']([^"']+)["'][^>]*>/g;
  return [...scene.matchAll(open)].map((found) => {
    const [tag, id] = [found[1] ?? '', found[2] ?? ''];
    const inner = scene.slice(found.index + found[0].length).split(`</${tag}>`)[0] ?? '';
    const words = inner.replace(/<[^>]*>/g, '').trim(); // → what a viewer reads in the layer
    return { id, kind: tag === 'svg' ? 'line' : words ? 'text' : 'shape' };
  });
}

/** Whether the shared vocabulary lists this layer id. */
export const inVocabulary = (id: string) => LAYER_IDS.some((pattern) => pattern.test(id));

/**
 * The layers in a scene file whose id starts with another kind than the layer is, such as a text
 * layer named `shape-…`. A layer's id starts with its kind: `text-`, `shape-` or `line-`.
 */
export const misnamed = (scene: string): string[] =>
  layersIn(scene)
    .filter(({ id, kind }) => !id.startsWith(`${kind}-`))
    .map(({ id }) => id);

/** The layer ids and keyframe names in a scene file that the shared vocabulary does not list. */
export function offVocabulary(scene: string): string[] {
  const motions = [...masked(scene).matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1] ?? '');
  return [
    ...layersIn(scene)
      .map(({ id }) => id)
      .filter((id) => !inVocabulary(id)),
    ...motions.filter((name) => !MOTIONS.has(name)),
  ];
}

/**
 * What the model is told when a prompt session opens: the file's conventions, which the inspector
 * and export rely on, then the shared vocabulary. A request and the scene file follow as the turn.
 */
export const SCENE_PROMPT = `You write motion graphics for Clipper as one self-contained HTML file.
Reply with the whole file in a single \`\`\`html block and nothing else.
Rules: HTML and CSS only, no script, no SVG animation elements, no external URLs, no @font-face.
For grain or another static texture, use a quoted, percent-encoded SVG data URL in background-image,
under 32 KB, with no words, scripts or external references.
Clipper supplies these font families, so name only them, each with a generic fallback:
${SCENE_FONTS.map((font) => font.family).join(', ')}.
One <main class="scene" data-duration="SECONDS" data-fps="RATE"> of ${SCENE.width}x${SCENE.height}px holds every layer
and owns the background, text colour and fonts: rules on html and body only frame the plain page,
and the editor and the video export ignore them. Each animated layer has an id and its own flat
"#id { ... }" rule, never grouped with another selector, that declares left, top, opacity, color,
animation-name, animation-duration, animation-delay and animation-timing-function as longhands,
with colours in 6-digit hex. Preserve the current composition's data-fps (23.976 means 24000/1001).
Write durations and delays in seconds that land on whole frames at that rate, and
keep every animation inside the duration. Give new layers one named animation and
animation-fill-mode: both. Use from/to or percentage stops with editable properties: left/top or
translate in pixels, uniform scale, opacity, and clip-path: inset(0 N% 0 0) for a mask reveal.
Set the resting values in the layer rule. Use named ease or cubic-bezier easing, not steps except
for typing. To draw a line, use an inline SVG path with pathLength="1" and animate stroke-dashoffset;
use a separate layer if you also need other motion. Give drawn lines stroke-linecap: round and
stroke-linejoin: round, with overflow: visible on the SVG so its box does not cut the ends. Use flat
ends only where pieces must meet flush, such as donut chart slices. Keep everything else in
the file as it is unless asked to change it. A request for a new slide replaces the layers and
removes the rules they no longer use.

For typed-on text use animation-name: typewriter on a text layer with a duration and delay.
Write the complete plain text once. Clipper creates the character rendering and editable keys.
Keep existing clipper-clip visibility windows and keyed wrappers intact on unrelated edits.

Match the user's layer name to data-layer-name (or the HTML id if unnamed). Use the selected
data-layer-id to distinguish identical names. Preserve each retained layer's data-layer-id and HTML id;
rename a layer by changing only data-layer-name, not its visible text. Omit data-layer-id on new layers:
Clipper assigns it. When replacing a layer with a new one at the same HTML id, write data-layer-id="".
Leave user-chosen display names as written; the vocabulary governs HTML ids.

Vocabulary, as JSON. Name every layer and animation you add from it, and read each request against
it: a word under an entry's "alsoCalled", in any form, means that entry when the request uses it
for a layer, an animation or a timing.
- kinds: every layer is one kind, and its id starts with that kind. A layer that holds words is
  always text-…, never a shape or a line. A box with a word in it is two layers: the shape, then
  the text over it, with the same position, size and animation.
- layers: a layer's id is the entry's "id". N counts from 1 in the order a viewer reads the slide,
  and a layer that belongs to a box takes that box's number. Write a new layer's element and rule
  in that same order. When a new layer fits no entry's purpose, name it its kind, then one new
  lowercase word for its purpose, then its number if there are several, such as text-price-2.
- motions: use the entry's name and express its motion with editable properties wherever possible.
- timing: a timing word in a request means that many frames, used as the entry's "meaning" says.
${JSON.stringify(VOCABULARY)}`;
