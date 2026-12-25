// The authoring operations: small validated edits to a scene file, shared by the JSON route and the
// script route. Each takes the scene text and returns new text, or throws and changes nothing.
import { z } from 'zod';
import { refusal } from './design-rules';
import {
  frameTime,
  getDecl,
  getText,
  localCss,
  removeRule,
  setDecl,
  setText,
  toFrames,
  toNumber,
} from './scene';
import {
  clipOf,
  editProperty,
  propertiesFor,
  propertyTracks,
  setClip,
  type Property,
} from './scene-keyframes';
import { serialize, sourceRoot } from './scene-source';
import { cleanScene, parseScene } from './scene-stage';

const frame = z.number().int().min(0).max(3600);
const pixels = z.number().min(-4000).max(4000);
const colour = z.string().regex(/^#[\da-f]{6}$/i, 'must be a 6-digit hex colour, such as #3f6247');
// A picture already in the scene: the model writes its short name and `restore` fills in the data.
const PICTURE = /^url\((["']?)data:image\/(?:jpeg|png|webp);base64,[a-z\d+/=]+\1\)$/i;
const css = z.union([z.string().min(1).max(32_768), z.string().regex(PICTURE)], {
  error: 'must be CSS text of 1 to 32768 characters, or one picture already in the scene',
});
const layer = z
  .string()
  .regex(/^[a-z][\w-]{0,60}$/i, 'must be the id of a layer, such as text-heading');
// A layer's kind leads its id; the scene vocabulary lists the names.
const newId = (kind: string) =>
  z
    .string()
    .regex(
      new RegExp(`^${kind}-[a-z\\d-]{1,50}$`),
      `must start with ${kind}-, then lowercase letters, digits or hyphens`,
    );
const STYLES = [
  ...['left', 'top', 'width', 'height', 'padding', 'z-index', 'transform-origin', 'rotate'],
  ...['opacity', 'color', 'background', 'border', 'border-radius', 'box-shadow'],
  ...['filter', 'backdrop-filter', 'font-family', 'font-size', 'font-weight', 'font-style'],
  ...['line-height', 'letter-spacing', 'text-align', 'text-transform', 'white-space'],
  ...['border-top', 'border-right', 'border-bottom', 'border-left', 'text-shadow'],
  ...['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'mix-blend-mode'],
  ...['background-size', 'background-position', 'background-repeat', 'mask-image'],
  ...['stroke-width', 'stroke-linecap', 'stroke-linejoin', 'text-decoration'],
] as const;
const styles = z.partialRecord(z.enum(STYLES), css, {
  // Zod's types leave out this code, which is what a record of listed keys reports.
  error: (issue: { code?: string; keys?: string[] }) =>
    issue.code === 'unrecognized_keys'
      ? `cannot set ${issue.keys?.join(', ')}. Styles: ${STYLES.join(', ')}. Use animate for motion`
      : undefined,
});
const box = { left: pixels, top: pixels, width: pixels.min(1), height: pixels.min(1) };
const EASINGS = {
  linear: [0, 0, 1, 1],
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
} as const;
const easing = z.union(
  [
    z.enum(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']),
    z.tuple([z.number().min(0).max(1), z.number(), z.number().min(0).max(1), z.number()]),
  ],
  { error: 'must be linear, ease, ease-in, ease-out, ease-in-out or four cubic-bezier numbers' },
);

// How much of the message history a bubble may fill before its text wraps.
const BUBBLE_SHARE = 0.75;

/** Every operation's arguments. The model reads these as JSON Schema; the app parses with them. */
export const OPERATIONS = {
  stage: z
    .strictObject({
      clear: z.boolean().optional(),
      seconds: z.number().min(0.5).max(60).optional(),
      background: css.optional(),
    })
    .describe('Set the length or background. clear removes every layer, for a new composition.'),
  text: z
    .strictObject({
      id: newId('text'),
      text: z.string().min(1).max(500),
      left: pixels,
      top: pixels,
      style: styles.optional(),
    })
    .describe('Add a text layer. width and other CSS go in style.'),
  message: z
    .strictObject({
      id: z.string().regex(/^text-message-\d{1,3}$/, 'must be text-message- and a number'),
      text: z.string().min(1).max(500),
      from: z.enum(['left', 'right']),
      left: pixels,
      top: pixels,
      width: pixels.min(1),
      style: styles.optional(),
    })
    .describe(
      `Add a chat message in its own bubble, one text layer. left and width are the message history column; from is the side of it the bubble sits on. The bubble is as wide as its text up to ${BUBBLE_SHARE * 100}% of the column, then the text wraps. Give every message the same type and padding; background, color and border-radius may differ by sender. The position keys of a bubble from the right are its top right corner.`,
    ),
  shape: z
    .strictObject({ id: newId('shape'), ...box, style: styles.optional() })
    .describe('Add a box. Its fill is style.background.'),
  line: z
    .strictObject({
      id: newId('line'),
      ...box,
      path: z
        .string()
        .regex(
          /^[MLHVCSQTAZmlhvcsqtaz\d\s,.+-]{1,2000}$/,
          'must be SVG path commands and numbers, up to 2000 characters',
        ),
      color: colour,
      thickness: z.number().min(1).max(400),
      ends: z.enum(['round', 'flat']).optional(),
      fill: colour.optional(),
    })
    .describe(
      'Add a stroked SVG path. path uses pixels within the width x height box. fill paints the area it encloses, such as under a chart line. Ends and corners are round, and a round end reaches half the thickness past the path. Set ends to flat only where pieces must meet flush.',
    ),
  arc: z
    .strictObject({
      id: newId('line'),
      left: pixels,
      top: pixels,
      size: pixels.min(1),
      from: z.number().min(0).max(100),
      to: z.number().min(0).max(100),
      color: colour,
      thickness: z.number().min(1).max(400),
      ends: z.enum(['round', 'flat']).optional(),
    })
    .describe(
      'Add part of a ring, such as a donut chart slice. size is the outer diameter of the whole ring, and every slice of one ring takes the same left, top, size and thickness. from and to are percentages of the way round, clockwise from the top: slices of 50, 30 and 20 run 0 to 50, 50 to 80 and 80 to 100. Use this, never a path of your own, for rings. Ends are flat unless you ask for round. It takes draw like a line.',
    ),
  write: z
    .strictObject({ layer, text: z.string().min(1).max(500) })
    .describe("Replace a text layer's words."),
  style: z
    .strictObject({ layer, style: styles })
    .describe(
      "Change a layer's resting CSS. A line keeps its shape and takes color and stroke-width.",
    ),
  animate: z
    .strictObject({
      layer,
      property: z.enum(['position', 'scale', 'opacity', 'reveal', 'type', 'grow', 'draw', 'rise']),
      keys: z
        .array(z.strictObject({ frame, value: z.union([z.number(), z.tuple([pixels, pixels])]) }))
        .min(1)
        .max(40),
      easing: easing.optional(),
    })
    .describe(
      "Replace one property's keys, keeping its easing unless you give one. Frames count from the start of the composition. position is [left, top] in pixels; the rest are percentages: scale, opacity, reveal (mask from the left edge), type (typed characters), grow (a shape's height from its bottom edge), draw (a line's length), rise (text moving up into place from behind a fixed edge just below it). grow, draw and rise take exactly two keys, from 0 to 100. For a headline that reveals upward use rise alone, never a patch over the text.",
    ),
  clip: z
    .strictObject({ layer, start: frame, end: frame })
    .describe('Set when a layer is on screen: from start up to, not including, end.'),
  speedUp: z
    .strictObject({ layer, percent: z.number().min(1).max(400) })
    .describe(
      "Play a layer's entrance faster. 20 percent faster divides its duration by 1.2; it still starts on the same frame. Later keys stay where they are.",
    ),
  remove: z.strictObject({ layer }).describe('Delete a layer.'),
};
type OperationName = keyof typeof OPERATIONS;
type Args<K extends OperationName> = z.infer<(typeof OPERATIONS)[K]>;

const isOperation = (name: string): name is OperationName => Object.hasOwn(OPERATIONS, name);

const BLANK = `<!doctype html>
<html><head><style>
.scene { position: relative; width: 1920px; height: 1080px; overflow: hidden; background: #101010; color: #ffffff; font-family: 'Inter', sans-serif; }
</style></head><body><main class="scene" data-duration="6"></main></body></html>`;

const refuse = (problem: string, hint: string): never => {
  throw refusal(problem, hint);
};
const START = 'Start with stage and clear: true, which makes an empty composition.';

// Runs an edit on the parsed file and writes it back.
function onSource(html: string, change: (root: Element, scene: Element) => void) {
  const root = sourceRoot(html);
  change(root, root.querySelector('.scene') ?? refuse('The composition has no scene.', START));
  return serialize(root);
}

function fpsOf(html: string) {
  return parseScene(html).fps;
}

// The layer an operation names, by its HTML id.
function find(html: string, id: string) {
  const el = sourceRoot(html).querySelector(`.scene #${CSS.escape(id)}[data-layer-id]`);
  if (el) return { el, uid: el.getAttribute('data-layer-id')! };
  const known = parseScene(html).layers.map((l) => l.id);
  return refuse(
    `No layer "${id}". Layers: ${known.join(', ') || 'none'}.`,
    'Name one of those layers, or add this one in an earlier operation.',
  );
}

// One value only: nothing that could close the declaration and open another.
function supports(property: string, value: string) {
  const rule = `a{${property}:${value}}`;
  return (
    (PICTURE.test(value) || !/[;{}<!]/.test(value)) &&
    CSS.supports(property, value) &&
    localCss(rule) === rule
  );
}

function requireStyle(property: string, value: string) {
  if (!supports(property, value))
    refuse(
      `"${value.slice(0, 120)}" is not a supported ${property}.`,
      `Give one valid CSS value for ${property}, without ; { } or !important. url() works only for a picture already in the composition, because Clipper loads nothing from the web.`,
    );
}

function setStyles(html: string, id: string, values: Record<string, string>) {
  return Object.entries(values).reduce((source, [property, value]) => {
    requireStyle(property, value);
    return setDecl(source, `#${id}`, property, value);
  }, html);
}

// Adds an element and its rule, then gives it an identity and an on-screen clip as any accepted
// scene gets. Existing layers keep theirs.
function addLayer(
  html: string,
  id: string,
  style: Record<string, string>,
  build: (doc: Document) => Element,
) {
  const added = onSource(html, (root, scene) => {
    if (scene.querySelector(`#${CSS.escape(id)}`))
      refuse(
        `Layer "${id}" already exists.`,
        'Change it with write, style or animate, remove it first, or give the new layer another id.',
      );
    const el = build(root.ownerDocument);
    el.id = id;
    scene.append(el);
    const sheet =
      [...root.querySelectorAll('style')].at(-1) ?? refuse('The scene has no style.', START);
    sheet.append(`\n#${id} { position: absolute; margin: 0; }\n`);
  });
  const { layers, rate } = parseScene(html);
  return cleanScene(setStyles(added, id, style), layers, rate);
}

const placed = ({ left, top }: { left: number; top: number }) => ({
  left: `${left}px`,
  top: `${top}px`,
});
const ENDS = {
  round: { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  flat: {},
};
const sized = (at: { left: number; top: number; width: number; height: number }) => ({
  ...placed(at),
  width: `${at.width}px`,
  height: `${at.height}px`,
});

// Motion the keyframe lanes cannot hold: it stays CSS, after the layer's clip animation.
const CSS_MOTION = {
  grow: { kind: 'shape-', from: 'scale: 1 0', rest: ['transform-origin', 'bottom'] },
  // The box moves down by as much as the mask cuts from its bottom, so the edge stays still.
  rise: {
    kind: 'text-',
    from: 'translate: 0 110%; clip-path: inset(-10% -100% 100% -100%)',
    rest: ['clip-path', 'inset(-10% -100% -10% -100%)'],
  },
  draw: { kind: 'line-', from: 'stroke-dashoffset: 1.001', rest: ['stroke-dasharray', '1.001'] },
} as const;

const listOf = (html: string, id: string, field: string) =>
  (getDecl(html, `#${id}`, `animation-${field}`) ?? '').split(/,(?![^(]*\))/).map((v) => v.trim());

// The start and end frames of a motion that only runs from nothing to whole.
function wholeRun({ layer: id, keys }: Args<'animate'>, motion: keyof typeof CSS_MOTION) {
  const [first, last] = keys;
  if (!id.startsWith(CSS_MOTION[motion].kind))
    refuse(
      `${motion} works only on ${CSS_MOTION[motion].kind} layers, and "${id}" is not one.`,
      'Animate its reveal, scale or opacity instead.',
    );
  if (keys.length !== 2 || first?.value !== 0 || last?.value !== 100 || last.frame <= first.frame)
    return refuse(
      `${motion} takes two keys, from 0 to 100.`,
      `Write keys: [{"frame": 0, "value": 0}, {"frame": 18, "value": 100}] with your own frames, the second later than the first. To take the layer off screen, animate its opacity or use clip.`,
    );
  return { start: first.frame, end: last.frame };
}

function animateCss(html: string, args: Args<'animate'>, motion: keyof typeof CSS_MOTION) {
  const id = args.layer;
  const { from, rest } = CSS_MOTION[motion];
  const { start, end } = wholeRun(args, motion);
  find(html, id);
  const fps = fpsOf(html);
  const curve = args.easing ?? listOf(html, id, 'timing-function')[1] ?? 'ease-out';
  const fields = {
    name: motion,
    duration: frameTime(end - start, fps),
    delay: frameTime(start, fps),
    'fill-mode': 'both',
    'timing-function': typeof curve === 'string' ? curve : `cubic-bezier(${curve.join(', ')})`,
    'iteration-count': '1',
    direction: 'normal',
  };
  const timed = Object.entries(fields).reduce(
    // The clip that shows the layer comes first and stays.
    (source, [field, value]) =>
      setDecl(source, `#${id}`, `animation-${field}`, `${listOf(html, id, field)[0]}, ${value}`),
    setDecl(html, `#${id}`, rest[0], rest[1]),
  );
  if (new RegExp(`@keyframes ${motion}\\s*\\{`).test(timed)) return timed;
  return timed.replace('</style>', () => `@keyframes ${motion} { from { ${from}; } }\n</style>`);
}

const keysOf = (html: string, uid: string, property: Property, fps: number) =>
  (propertyTracks(html).get(uid)?.[property] ?? []).map(({ time, values }) => ({
    frame: toFrames(time, fps),
    values,
  }));

// The easing of a lane that has keys.
function curveOf(html: string, uid: string, property: Property) {
  const tracks = propertyTracks(html).get(uid);
  return tracks?.[property]?.length ? tracks.curves[property] : undefined;
}

function animate(html: string, args: Args<'animate'>) {
  const { property } = args;
  if (property === 'grow' || property === 'draw' || property === 'rise')
    return animateCss(html, args, property);
  const { uid } = find(html, args.layer);
  if (!propertiesFor(args.layer).includes(property))
    refuse(
      `"${args.layer}" cannot animate ${property}.`,
      `It can animate ${propertiesFor(args.layer).join(', ')}.`,
    );
  const { fps, frames } = parseScene(html);
  const lane = args.keys.map(({ frame: at, value }) => {
    if (Array.isArray(value) !== (property === 'position'))
      refuse(
        `Each ${property} key takes ${property === 'position' ? '[left, top]' : 'one number'}.`,
        property === 'position'
          ? 'Write both pixels, such as "value": [160, 90].'
          : 'Write a percentage, such as "value": 100.',
      );
    if (at >= frames)
      refuse(
        `Frame ${at} is past the last frame, ${frames - 1}.`,
        `Use frames 0 to ${frames - 1}, or make the composition longer first with stage and seconds.`,
      );
    return { frame: at, values: Array.isArray(value) ? value : [value] };
  });
  // The layer must be on screen for all its keys; the clip only ever grows here.
  const clip = clipOf(html, args.layer, fps);
  const at = lane.map((key) => key.frame);
  const open = clip
    ? setClip(
        html,
        args.layer,
        uid,
        Math.min(clip.start, ...at),
        Math.max(clip.end, ...at.map((f) => f + 1)),
        fps,
      )
    : html;
  const emptied = keysOf(open, uid, property, fps).reduce(
    (source, key) => editProperty(source, uid, property, { frame: key.frame, values: null, fps }),
    open,
  );
  const keyed = lane.reduce(
    (source, key) => editProperty(source, uid, property, { ...key, fps }),
    emptied,
  );
  // New timing keeps the easing the lane already had.
  const curve = args.easing ?? curveOf(html, uid, property) ?? 'ease-out';
  const [x1, y1, x2, y2] = typeof curve === 'string' ? EASINGS[curve] : curve;
  return editProperty(keyed, uid, property, { curve: [x1, y1, x2, y2] });
}

type Lane = { property: Property; keys: ReturnType<typeof keysOf> };

// The keys that bring a lane to its first held value: 0, 100, 100, 0 enters on the first two.
function entranceKeys(id: string, { property, keys }: Lane) {
  if (keys.length < 2) return [];
  const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
  const held = keys.findIndex(
    (key, i) => i > 0 && keys[i + 1] && same(key.values, keys[i + 1]!.values),
  );
  if (held > 0) return keys.slice(0, held + 1);
  // Nothing holds, so a lane that ends hidden has no visible border between entering and leaving.
  if (property !== 'position' && keys.at(-1)!.values[0] === 0)
    refuse(
      `The ${property} of "${id}" never holds, so its entrance cannot be told from its exit.`,
      'Set its keys with animate, repeating the value it rests at on two keys in a row.',
    );
  return keys;
}

function lanesOf(html: string, id: string, uid: string, fps: number): Lane[] {
  return propertiesFor(id, propertyTracks(html).get(uid)).map((property) => ({
    property,
    keys: keysOf(html, uid, property, fps),
  }));
}

function speedUp(html: string, { layer: id, percent }: Args<'speedUp'>) {
  const { uid } = find(html, id);
  const fps = fpsOf(html);
  const speed = 1 + percent / 100;
  const entering = lanesOf(html, id, uid, fps)
    .map((lane) => ({ ...lane, keys: entranceKeys(id, lane) }))
    .filter((lane) => lane.keys.length);
  const start = Math.min(...entering.flatMap((lane) => lane.keys.map((key) => key.frame)));
  const keyed = entering.reduce((source, { property, keys }) => {
    let last = -1;
    return keys.reduce((text, key) => {
      const to = Math.max(last + 1, Math.round(start + (key.frame - start) / speed));
      last = to;
      return to === key.frame
        ? text
        : editProperty(text, uid, property, {
            frame: to,
            from: key.frame,
            values: key.values,
            fps,
          });
    }, source);
  }, html);
  // Motion kept as CSS follows the clip in the animation lists.
  const durations = listOf(html, id, 'duration');
  const counts = listOf(html, id, 'iteration-count');
  const shorter = durations.map((value, i) =>
    i && counts[i] === '1'
      ? frameTime(Math.max(1, Math.round((toNumber(value, 0) * fps) / speed)), fps)
      : value,
  );
  if (!entering.length && shorter.length < 2)
    refuse(
      `"${id}" has no entrance to speed up.`,
      'Leave this layer out, or give it an entrance with animate.',
    );
  return shorter.length < 2
    ? keyed
    : setDecl(keyed, `#${id}`, 'animation-duration', shorter.join(', '));
}

function remove(html: string, { layer: id }: Args<'remove'>) {
  const { uid } = find(html, id);
  const fps = fpsOf(html);
  // Removing its keys first also removes the CSS Clipper generated for them.
  const still = lanesOf(html, id, uid, fps).reduce(
    (source, { property, keys }) =>
      keys.reduce(
        (text, key) => editProperty(text, uid, property, { frame: key.frame, values: null, fps }),
        source,
      ),
    html,
  );
  const gone = onSource(still, (_, scene) => {
    const el = scene.querySelector(`#${CSS.escape(id)}`)!;
    (el.closest('[data-position-wrapper]') ?? el).remove();
  });
  return removeRule(gone, `#${id}`);
}

function stage(html: string, { clear, seconds, background }: Args<'stage'>) {
  const { rate } = parseScene(html);
  const base = onSource(clear ? BLANK : html, (_, scene) => {
    scene.setAttribute('data-fps', rate);
    if (seconds !== undefined) scene.setAttribute('data-duration', String(seconds));
  });
  if (background === undefined) return base;
  requireStyle('background', background);
  return setDecl(base, '.scene', 'background', background);
}

// Two halves, because one arc command cannot close a whole circle.
function arc(html: string, { size, from, to, ends = 'flat', ...rest }: Args<'arc'>) {
  if (to <= from)
    refuse(`An arc from ${from} to ${to} has no length.`, 'Make to larger than from.');
  if (rest.thickness > size / 2)
    refuse(
      `A ${rest.thickness}px ring does not fit a ${size}px circle.`,
      `Use a thickness of at most ${size / 2}.`,
    );
  const radius = (size - rest.thickness) / 2;
  const at = (percent: number) => {
    const turn = (percent / 100) * 2 * Math.PI;
    return [size / 2 + radius * Math.sin(turn), size / 2 - radius * Math.cos(turn)]
      .map((v) => v.toFixed(3))
      .join(' ');
  };
  const half = (percent: number) => `A${radius} ${radius} 0 0 1 ${at(percent)}`;
  const path = `M${at(from)} ${half((from + to) / 2)} ${half(to)}`;
  return RUN.line(html, { ...rest, ends, width: size, height: size, path });
}

const RUN: { [K in OperationName]: (html: string, args: Args<K>) => string } = {
  stage,
  // Balanced lines, so no line holds one stray word.
  text: (html, { id, text, style = {}, ...at }) =>
    addLayer(html, id, { 'text-wrap-style': 'balance', ...style, ...placed(at) }, (doc) => {
      const el = doc.createElement('p');
      el.textContent = text;
      return el;
    }),
  message: (html, { id, text, from, left, top, width, style = {} }) =>
    addLayer(
      html,
      id,
      {
        padding: '0.8em 1.4em',
        'border-radius': '1em',
        background: '#e9ece0',
        color: '#2f3a30',
        'line-height': '1.2',
        ...style,
        ...placed({ left: from === 'left' ? left : left + width, top }),
        // Its right edge stays on the column however long the text is.
        ...(from === 'right' && { translate: '-100% 0' }),
        width: 'max-content',
        'max-width': `${width * BUBBLE_SHARE}px`,
        'box-sizing': 'border-box',
        'white-space': 'normal',
      },
      (doc) => {
        const el = doc.createElement('p');
        el.textContent = text;
        return el;
      },
    ),
  shape: (html, { id, style = {}, ...at }) =>
    addLayer(html, id, { ...style, ...sized(at) }, (doc) => doc.createElement('div')),
  line: (html, { id, path, color, thickness, ends = 'round', fill = 'none', ...at }) =>
    // Visible overflow keeps the box from cutting an end that reaches past it.
    // The thickness is the layer's own, so style can change it later.
    addLayer(
      html,
      id,
      { ...sized(at), color, 'stroke-width': `${thickness}px`, overflow: 'visible', ...ENDS[ends] },
      (doc) => {
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', `0 0 ${at.width} ${at.height}`);
        const drawn = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        for (const [name, value] of Object.entries({
          d: path,
          pathLength: '1',
          fill,
          stroke: 'currentColor',
        }))
          drawn.setAttribute(name, value);
        svg.append(drawn);
        return svg;
      },
    ),
  arc,
  write: (html, { layer: id, text }) => {
    find(html, id);
    return getText(html, id) === undefined
      ? refuse(
          `"${id}" holds no plain text to replace.`,
          'write works on a text- layer with only words in it. Remove this layer and add a text layer.',
        )
      : setText(html, id, text);
  },
  style: (html, { layer: id, style }) => {
    find(html, id);
    return setStyles(html, id, style);
  },
  animate,
  clip: (html, { layer: id, start, end }) => {
    const { uid } = find(html, id);
    const { fps, frames } = parseScene(html);
    if (end <= start || end > frames)
      refuse(
        `A clip from ${start} to ${end} does not fit: it must end after it starts, by frame ${frames}.`,
        `end is the first frame the layer is gone. Use at most ${frames}, or make the composition longer first with stage and seconds.`,
      );
    return setClip(html, id, uid, start, end, fps);
  },
  speedUp,
  remove,
};

function run<K extends OperationName>(html: string, name: K, input: unknown) {
  const parsed = OPERATIONS[name].safeParse(input);
  if (!parsed.success)
    return refuse(
      `${name}: ${z.prettifyError(parsed.error)}`,
      `${name} takes only ${Object.keys(OPERATIONS[name].shape).join(', ')}. ${OPERATIONS[name].description}`,
    );
  // `parsed` came from this operation's own schema.
  return RUN[name](html, parsed.data as Args<K>);
}

/**
 * Apply one operation to a scene.
 * @returns the new scene text; `html` is never changed
 * @throws when the name is unknown, an argument is refused, or the layer cannot take the edit
 */
export function applyOperation(html: string, name: string, input: unknown): string {
  return isOperation(name)
    ? run(html, name, input)
    : refuse(
        `No operation "${name}". Operations: ${Object.keys(OPERATIONS).join(', ')}.`,
        'Build the result from those operations.',
      );
}

/** The scene's layers as an author sees them, with every key in frames. */
export function listLayers(html: string) {
  const { layers, fps } = parseScene(html);
  return layers.map(({ id, uid, name }) => ({
    id,
    uid,
    name,
    text: getText(html, id),
    clip: clipOf(html, id, fps),
    keys: Object.fromEntries(
      lanesOf(html, id, uid, fps)
        .filter((lane) => lane.keys.length)
        .map(({ property, keys }) => [property, keys]),
    ),
    easing: Object.fromEntries(
      lanesOf(html, id, uid, fps)
        .filter((lane) => lane.keys.length)
        .map(({ property }) => [property, curveOf(html, uid, property)]),
    ),
    // Motion that stays CSS, such as a line drawing itself.
    cssMotion: listOf(html, id, 'name').slice(1),
  }));
}
