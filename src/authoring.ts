// Three ways for a model to author a composition, behind one gate. Whatever the route, the result
// is an ordinary scene file, measured on every export frame before it may replace the slide.
import { z } from 'zod';
import { complete, errorMessage } from './agent';
import {
  HOUSE_GUIDE,
  baselineFindings,
  describeFindings,
  passes,
  refusal,
  type Finding,
  type StyleGuide,
} from './design-rules';
import { measureScene } from './design-measure';
import { edgeShifts } from './optical-edge';
import {
  SCENE,
  SCENE_PROMPT,
  setDecl,
  inVocabulary,
  localCss,
  sceneFromReply,
  sceneProperties,
  withoutStills,
} from './scene';
import { OPERATIONS, applyOperation, listLayers } from './scene-operations';
import { sourceRoot } from './scene-source';
import {
  cleanScene,
  geometry,
  parseScene,
  requireEditableScene,
  sceneHtml,
  sceneSvg,
  svgDefinitions,
  type Layer,
} from './scene-stage';
import VOCABULARY from './scene-vocabulary.json';
import AuthoringWorker from './authoring.worker?worker';

const ROUTES = ['html', 'operations', 'script'] as const;
export type Route = (typeof ROUTES)[number];
type Provider = Parameters<typeof complete>[0];
type Message = Parameters<typeof complete>[1][number];
type Draft = { html: string; layers: Layer[] };

/** The first draft and this many repairs. A draft that still fails leaves the slide as it was. */
const MAX_REPAIRS = 2;
/** Bounds on one script: its time, waits for `measure` included, its calls and the scene it builds. */
// fallow-ignore-next-line unused-export -- tests/motion-authoring.spec.ts loads it in the page
export const SCRIPT_LIMITS = { wallMs: 15_000, calls: 600, sceneBytes: 2_000_000 };

/** The route this page's `?authoring=` asks for, or JSON operations. */
export const authoringRoute = (search: string): Route => {
  const asked = new URLSearchParams(search).get('authoring');
  return ROUTES.find((route) => route === asked) ?? 'operations';
};

const Reply = z.strictObject({
  operations: z
    .array(z.looseObject({ op: z.string() }))
    .min(1)
    .max(SCRIPT_LIMITS.calls),
});

// The body of a reply's one fenced block, or the whole reply when it has none.
const fenced = (reply: string) => (/```\w*\s*\n([\s\S]*?)```/.exec(reply)?.[1] ?? reply).trim();

// The text around the place a JSON error names. Told only a position, a model repeats its mistake.
function whereJsonStops(text: string, message: string) {
  const at = Number(/position (\d+)/.exec(message)?.[1] ?? NaN);
  if (Number.isNaN(at)) return ''; // the browser quotes the text itself
  return ` It goes wrong at [HERE]: ${text.slice(Math.max(0, at - 80), at)}[HERE]${text.slice(at, at + 40)}`;
}

// The operations in a JSON reply.
function parseOperations(reply: string) {
  const hint =
    'Reply with one JSON object, {"operations": [{"op": "text", …}, …]}, and nothing before or after it.';
  const text = fenced(reply);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    const message = errorMessage(error);
    const surplus = message.includes('after JSON');
    throw refusal(
      `The reply is not valid JSON: ${message}.${whereJsonStops(text, message)}`,
      surplus ? `The object is complete before [HERE]. Delete everything after it. ${hint}` : hint,
      error,
    );
  }
  const parsed = Reply.safeParse(json);
  if (parsed.success) return parsed.data.operations;
  throw refusal(`The reply is not a list of operations: ${z.prettifyError(parsed.error)}`, hint);
}

/**
 * Apply a list of operations as one edit.
 * @throws when any operation is refused, naming which, so none of them is kept
 */
// fallow-ignore-next-line unused-export -- tests/motion-authoring.spec.ts loads it in the page
export function runOperations(html: string, reply: string): string {
  return parseOperations(reply).reduce((source, { op, ...args }, i) => {
    try {
      return applyOperation(source, op, args);
    } catch (error) {
      throw new Error(`Operation ${i + 1}: ${errorMessage(error)}`, { cause: error });
    }
  }, html);
}

const scriptRefusal = (message: string) =>
  refusal(
    `The script failed: ${message || 'no reason was given'}`,
    'Reply with one complete program. It has plain JavaScript, the listed operations, layers and measure, and nothing else: no DOM, network, storage or timers. Every loop must end.',
  );

/**
 * Run an authoring script against a draft of the scene. The script runs in its own worker, which
 * is ended when it finishes, fails, breaks a limit or `signal` aborts.
 * @throws when the script does not finish cleanly, so its partial draft is dropped
 */
// fallow-ignore-next-line unused-export -- tests/motion-authoring.spec.ts loads it in the page
export function runScript(
  html: string,
  code: string,
  measure: (draft: string) => Promise<unknown>,
  signal: AbortSignal,
  limits = SCRIPT_LIMITS,
): Promise<string> {
  let draft = html;
  let calls = 0;
  const run = async (name: string, args: unknown) => {
    if (name === 'layers') return listLayers(draft);
    if (name === 'measure') return measure(draft);
    const next = applyOperation(draft, name, args);
    if (next.length > html.length + limits.sceneBytes)
      throw refusal('The scene grew too large.', 'Add fewer layers and keys, with shorter styles.');
    draft = next;
    return undefined;
  };
  return new Promise<string>((done, fail) => {
    const worker = new AuthoringWorker();
    const end = (finish: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      worker.terminate();
      finish();
    };
    const abort = () => end(() => fail(signal.reason));
    const timer = setTimeout(
      () =>
        end(() =>
          fail(
            refusal(
              'The script ran out of time.',
              'Use loops that end, simpler patterns and fewer calls to measure.',
            ),
          ),
        ),
      limits.wallMs,
    );
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) return abort();
    worker.onerror = (event) => end(() => fail(scriptRefusal(event.message)));
    worker.onmessage = ({
      data,
    }: MessageEvent<
      { call: { id: number; name: string; args: unknown } } | { end: { error?: string } }
    >) => {
      if ('end' in data) {
        const { error } = data.end;
        return end(() => (error === undefined ? done(draft) : fail(scriptRefusal(error))));
      }
      const { id, name, args } = data.call;
      // Past the limit the script is stopped, not just told, so it cannot catch the error and go on.
      if (++calls > limits.calls)
        return end(() =>
          fail(
            refusal(
              `A script may make ${limits.calls} calls.`,
              'Add fewer layers, and call layers and measure once rather than in a loop.',
            ),
          ),
        );
      // A refused operation ends the script here. Psychoscript only warns about a failed call the
      // script did not await, which would keep the edits around it.
      run(name, args).then(
        (value) => worker.postMessage({ reply: { id, value } }),
        (error: unknown) =>
          end(() => fail(new Error(`Call ${calls}, ${name}: ${errorMessage(error)}`))),
      );
    };
    const names = [...Object.keys(OPERATIONS), 'layers', 'measure'];
    worker.postMessage({ start: { code: fenced(code), names } });
  });
}

// Shapes and grain in one opaque drawing. Translucent layers, or a blur in SVG's default linearRGB,
// round dark colours to visible bands. The grain bends itself, which hides its lattice.
const BACKDROP = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1920' height='1080'%3E%3ClinearGradient id='g' x2='1' y2='1'%3E%3Cstop stop-color='%237f8a1c'/%3E%3Cstop offset='1' stop-color='%2355500f'/%3E%3C/linearGradient%3E%3Cfilter id='f' filterUnits='userSpaceOnUse' x='-200' y='-200' width='2320' height='1480' color-interpolation-filters='sRGB'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.0012 .003' numOctaves='2' seed='4' result='w'/%3E%3CfeDisplacementMap in='SourceGraphic' in2='w' scale='260' xChannelSelector='R' yChannelSelector='G'/%3E%3CfeGaussianBlur stdDeviation='38' result='c'/%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.63 .71' numOctaves='2' seed='17' result='n'/%3E%3CfeDisplacementMap in='n' in2='n' scale='9' xChannelSelector='R' yChannelSelector='G'/%3E%3CfeColorMatrix values='0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 0 0 1' result='n'/%3E%3CfeComposite in='c' in2='n' operator='arithmetic' k2='1' k3='.2' k4='-.1'/%3E%3C/filter%3E%3Cg filter='url(%23f)'%3E%3Cpath fill='url(%23g)' d='M-500-500h2920v2080h-2920z'/%3E%3Cpath fill='%23dba02a' d='M-300 1300C60 1080 260 700 180-300L520-300C560 500 420 1000 300 1300z'/%3E%3Cpath fill='%23414a10' d='M1420 300C1560 180 1740 200 1800 330C1700 430 1520 420 1420 300z'/%3E%3C/g%3E%3C/svg%3E")`;

const RULES = `House style guide, as JSON. Clipper checks it on every exported frame, from a layer's first
visible frame through its exit, including while layers move and scale. The headline is the layer
whose id the guide names; all other text is supporting. A chat message is one text layer that
paints its own bubble, not a shape with text over it, and a slide with messages needs no headline.
A box has the same border on every side or none at all: no accent stripe on one side unless the
request asks for it. No layer may cover another layer's words, or run a line through them.
Composition: build one focal group that is read first, make what reads next obvious, and let the space
between groups and at the edges support that order. Balance the whole frame: do not stack every line
down the left with the rest empty. Say each thing once. Add no kicker, numbered label, tagline or
caption the request does not ask for, and never repeat the headline in other words. Separate groups
with space, not divider lines. Keep text at 28px or larger. When two ideas contrast, give each its own
group and make the one that matters the headline, at least twice the size of the other.
A slide with few words must not look unfinished: set its headline at 120px or larger, place the group
on the frame's optical centre, and give it strong contrast through a coloured ground, a field of
colour that runs off the frame's edges, or one drawing that carries the meaning. Never use a card or
panel where the request rules out cards. Use text-wrap: balance on text that wraps, so that no line
holds a single short word.
When an edit makes a layer bigger or its words longer, work out how wide and tall it becomes, and keep
its gap to every neighbour and to the frame's edges. Move the layer that grew, with its position keys;
move a neighbour only if there is no room. Do this even when asked to leave everything else as it is.
A number and the unit or short label beside it stand on one baseline, whatever their sizes. In Inter
the first baseline is top + font-size x (line-height / 2 + 0.364). When you resize or move the number,
set its top so that its baseline meets the label's again, even if an earlier edit had parted them.
Line text up by the font's baseline, never by the bottom of a box or of letters such as y, g and p.
On a slide with a headline, a large stat and a line graph, give the headline and the graph line the
stat's colour, unless the request names another. An edit to the colour of one changes only that one.
Cards side by side share one look: never a dark card beside a light one. Put a label directly above
what it names, not in a column beside it. Start the first entrance about 6 frames in and give it time
to be seen. Never hide motion behind a patch painted like the background: it shows.
Give light translucent text over colour or a picture mix-blend-mode: plus-lighter, which keeps it bright.
Never give text overlay or soft-light, which sink it into what is behind. Leave dark text unblended.
For an abstract backdrop, soft fields of colour, grain, mottling or paper texture, set one drawing as the
background of the composition itself, or of a card with background-size: cover: blurred shapes with fine
grain over them. Never build it from radial-gradients, translucent layers or a separate grain layer, which
show bands of colour. The drawing below shows how. Keep its filter as it is, except for the first seed,
which you pick from 1 to 99, and write every colour's # as %23. Its two shapes and its colours only show the
syntax: never reuse them. Draw 5 to 8 of your own over two ground colours of the request. First choose one
sweep for this slide, such as steep, level, falling, fanning from a corner or curling round the text, then
make most shapes long and tapered along it, unequal in width, overlapping and running off the frame, with
dark ones beside light ones and one or two small ones apart. Put the text over the calmest fields, and keep
every field behind it clearly darker or lighter than the text. For a plain ground with grain, leave the
shapes out.
${BACKDROP}
Give left-aligned lines that share an edge exactly the same left. Clipper then moves the larger line out
a few pixels so that their first letters look aligned; do not correct for that yourself.
How you meet the guide is your choice.
${JSON.stringify(HOUSE_GUIDE)}
Clipper also refuses a new layer whose id does not start with what the layer is: text- holds words,
line- is an inline SVG, shape- is anything else and holds no words of its own. All words belong to a
text- layer. An id outside the vocabulary is reported to the user, so use a listed one when one fits.
Layers already in the composition keep their ids.`;

const operationPrompt = `You make motion graphics for Clipper by calling its operations on a composition of
${SCENE.width}x${SCENE.height}px. Clipper writes the CSS, layer identities and keyframes.
Unless the request says otherwise, an edit leaves every other layer, word, colour and key as it is.
A request for a new composition starts with stage and clear: true. Layers draw in the order added.
A layer is on screen for the whole composition unless animate or clip says otherwise; to hide text
before it enters, key its opacity, scale or reveal from 0, or start its clip later.
Clipper supplies Inter among its fonts; name others only as "'Family', sans-serif".
Layer ids and motion words come from this vocabulary: ${JSON.stringify({ layers: VOCABULARY.layers, timing: VOCABULARY.timing })}
Operations and their arguments, as JSON Schema:
${JSON.stringify(Object.fromEntries(Object.entries(OPERATIONS).map(([name, schema]) => [name, z.toJSONSchema(schema)])))}`;

/** What each route's model is told. The guide is the same text in all three. */
const PROMPTS: Record<Route, string> = {
  html: `${SCENE_PROMPT}

${RULES}
If you write data-layer-name on a new layer, it must be the layer's id. Change the data-layer-name of
a layer already in the composition only when the request asks for it.`,
  operations: `${operationPrompt}

Reply with one JSON object and nothing else: {"operations": [{"op": "text", "id": "text-heading", …}, …]}.
Each entry is an operation's arguments plus "op". They run in order as one edit.

${RULES}`,
  script: `${operationPrompt}

Reply with one JavaScript program in a single \`\`\`js block and nothing else. Each operation is a global
function that takes its arguments as one object: text({id: "text-heading", …}). Two more read back
and must be awaited: await layers() returns the layers with their text, clip and keys, and
await measure() returns {findings, layers}, where each text layer reads {layer: "text-heading",
box: {left, top, right, bottom}, size: [smallest, largest], visibleFrames, overlaps, leavesStage,
wordsPerSecond}. Operations run in the order called. Use loops, functions and arithmetic for patterns
and data. There is no DOM, network, storage or timer. The program is one edit: if it throws, or any
operation is refused, nothing is kept.

${RULES}`,
};

type NameProblem = Pick<Finding, 'severity' | 'expected' | 'measured' | 'hint'>;
// What each kind of layer is, and how to fix one whose id names another kind.
const KINDS = {
  line: { is: 'an SVG drawing', fix: 'Rename it to say what it is, such as line-arrow-1.' },
  text: {
    is: 'a layer with words',
    fix: 'Rename it to say what it is, such as text-label-1, or move its words to a text- layer of their own.',
  },
  shape: {
    is: 'a layer without words',
    fix: 'Rename it to say what it is, such as shape-box-1, or put words in it if it should be a text- layer.',
  },
};

// Each run of words in a scene, with the layer it belongs to: the nearest element with an id.
function wordsIn(scene: Element) {
  const words: { text: string; layer: Element | null }[] = [];
  const walker = document.createTreeWalker(scene, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue?.trim();
    if (text) words.push({ text, layer: node.parentElement!.closest('.scene [id]') });
  }
  return words;
}

function nameProblem({ id, localName }: Element, hasWords: boolean): NameProblem | undefined {
  const written = hasWords ? 'text' : 'shape';
  const kind = localName === 'svg' ? 'line' : written;
  if (!id.startsWith(`${kind}-`))
    return {
      severity: 'error',
      expected: `an id that starts with ${kind}-`,
      measured: `"${id}" on ${KINDS[kind].is}`,
      hint: KINDS[kind].fix,
    };
  if (inVocabulary(id)) return undefined;
  const listed = VOCABULARY.layers.map((l) => l.id).filter((name) => name.startsWith(kind));
  return {
    severity: 'warning',
    expected: 'an id from the vocabulary',
    measured: `"${id}"`,
    hint: `Use one of these if it fits: ${listed.join(', ')}.`,
  };
}

// What is wrong with each layer's name, by layer id; words outside any layer are under ''.
function nameProblems(html: string) {
  const problems = new Map<string, NameProblem>();
  const scene = sourceRoot(html).querySelector('.scene');
  if (!scene) return problems;
  const words = wordsIn(scene);
  const loose = words.find(({ layer }) => !layer);
  if (loose)
    problems.set('', {
      severity: 'error',
      expected: 'all words inside a text- layer',
      measured: `"${loose.text.slice(0, 40)}" outside any layer`,
      hint: 'Put those words in an element with a text- id, such as text-label-1.',
    });
  const wordy = new Set(words.map(({ layer }) => layer));
  for (const el of scene.querySelectorAll('[id]')) {
    if (el.closest(svgDefinitions)) continue;
    const problem = nameProblem(el, wordy.has(el));
    if (problem) problems.set(el.id, problem);
  }
  return problems;
}

// "Text heading 1" → text-heading-1
const asId = (label: string) =>
  label
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');

// The timeline labels this draft writes that do not say the layer's id. The user may rename a layer
// to anything, by hand or by asking, so a new label on a layer they already had is only reported.
function labelFindings(draft: string, original: string, frames: number): Finding[] {
  const before = new Map(parseScene(original).layers.map(({ uid, name }) => [uid, name]));
  return parseScene(draft)
    .layers.filter(({ uid, id, name }) => name && asId(name) !== id && before.get(uid) !== name)
    .map(({ uid, id, name }) => ({
      rule: 'layerName',
      kind: 'violation',
      severity: before.has(uid) ? 'warning' : 'error',
      layers: [id],
      frames: [[0, frames - 1]],
      expected: `a timeline label that matches the id ${id}`,
      measured: `the label "${name}"`,
      hint: `Leave out data-layer-name, or write "${id}" in it.`,
    }));
}

// The names this draft gets wrong. One the original already had is not the draft's doing.
function nameFindings(draft: string, original: string, frames: number): Finding[] {
  const before = nameProblems(original);
  return [...nameProblems(draft)]
    .filter(([id, { measured }]) => before.get(id)?.measured !== measured)
    .map(([id, problem]) => ({
      rule: 'layerName',
      kind: 'violation',
      layers: id ? [id] : [],
      frames: [[0, frames - 1]],
      ...problem,
    }));
}

// The findings, with those the original already had as warnings: an edit must not have to redesign a
// slide that never met the guide. New layers get no such pass, so neither does a new composition.
// ponytail: an old fault on the same layers may get worse; compare the measurements if that shows up.
function excuseOld(findings: Finding[], draft: string, original: string, old: Finding[]) {
  const uids = new Map(parseScene(original).layers.map(({ id, uid }) => [id, uid]));
  const kept = new Set(
    parseScene(draft).layers.flatMap(({ id, uid }) => (uids.get(id) === uid ? [id] : [])),
  );
  const fault = ({ rule, kind, layers }: Finding) => JSON.stringify([rule, kind, layers]);
  const had = new Set(old.map(fault));
  return findings.map((finding): Finding => {
    const same = kept.size > 0 && finding.layers.every((id) => kept.has(id));
    return same && had.has(fault(finding)) ? { ...finding, severity: 'warning' } : finding;
  });
}

/**
 * Check a draft's layer names and timeline labels, then its look against the guide, keeping the
 * original's headline as the headline and its lines of text on the baselines they shared. A fault
 * the original already had is only a warning.
 */
export const checkDraft = async (
  draft: string,
  original: string,
  guide: StyleGuide = HOUSE_GUIDE,
  signal?: AbortSignal,
) => {
  const measured = await measureScene(
    draft,
    guide,
    parseScene(original)
      .layers.filter((layer) => guide.roles.headline.includes(layer.id))
      .map((layer) => layer.uid),
    signal,
  );
  const before = await measureScene(original, guide, [], signal);
  const names = nameFindings(draft, original, measured.frames);
  const labels = labelFindings(draft, original, measured.frames);
  const look = passes(measured.findings)
    ? measured.findings
    : excuseOld(measured.findings, draft, original, before.findings);
  const level = baselineFindings(guide, before.layers, measured.layers);
  // Colours that already differed were somebody's choice.
  const chosen = new Set(before.findings.map(({ rule, measured }) => `${rule} ${measured}`));
  const kept = look.filter(
    ({ rule, measured }) => rule !== 'statColor' || !chosen.has(`${rule} ${measured}`),
  );
  return { ...measured, findings: [...names, ...labels, ...level, ...kept] };
};

// The declarations and selectors the scene format refuses. The editor's own message says only that
// some CSS is unsupported; the other routes' refusals name the value, so this one must too.
function refusedCss(html: string) {
  const root = sourceRoot(html);
  const css = [
    ...[...root.querySelectorAll('style')].map((style) => style.textContent),
    ...[...root.querySelectorAll('.scene, .scene *')].map(
      (el) => `a{${el.getAttribute('style') ?? ''}}`,
    ),
  ]
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const parts = [
    ...[...css.matchAll(/[\w-]+\s*:[^;{}]+(?=[;}])/g)].map(
      ([part]) => [part, `a{${part}}`] as const,
    ),
    ...[...css.matchAll(/[^{};]+(?=\{)/g)].map(([part]) => [part, `${part}{color:red}`] as const),
  ];
  const refused = parts.filter(
    ([part, rule]) => !part.includes('data:') && localCss(rule) !== rule,
  );
  return [...new Set(refused.map(([part]) => part.trim().replace(/\s+/g, ' ').slice(0, 120)))];
}

const list = (names: Set<string>) => [...names].join(', ');
// What to do about each refusal of an HTML reply, by the words of the editor's own message.
const HTML_HINTS: [RegExp, string][] = [
  [
    /did not return a scene/,
    'Reply with the whole file in one ```html block, with every layer inside <main class="scene">.',
  ],
  [
    /scene CSS/,
    `Remove or rewrite what is listed. These properties work: ${list(sceneProperties)}. @keyframes is the only at-rule. Selectors may use ::before, ::after, :first-child and :last-child, with no words in content. url() takes only a picture already in the scene, an SVG texture as a data URL, or #id of a definition in the same drawing.`,
  ],
  [
    /attribute /,
    `Remove it. An element takes class, id, style and data- attributes. SVG also takes paint attributes such as fill, stroke, stroke-width, opacity, filter and transform, and ${list(geometry)}.`,
  ],
  [
    /outside the artwork|\.scene root|page (?:styles|text)/,
    'Put every layer inside one <main class="scene">, and its colours, fonts and background on .scene. Outside it, keep only <head>, <title>, <style>, <body> and <meta charset>, with no attributes.',
  ],
  [/element </, `Build it from these. HTML: ${list(sceneHtml)}. Inside <svg>: ${list(sceneSvg)}.`],
  [
    /Conflicting layer identity/,
    'Use each id once, keep data-layer-id only on the layer that had it, and leave it out on new layers.',
  ],
];

function sceneRefusal(error: unknown, scene: string) {
  const message = errorMessage(error);
  const refused = message.includes('scene CSS') ? refusedCss(scene) : [];
  const named = refused.length ? ` Not supported: ${refused.slice(0, 20).join('; ')}.` : '';
  const hint = HTML_HINTS.find(([pattern]) => pattern.test(message))?.[1];
  return refusal(message + named, hint ?? 'Remove what this names and reply again.', error);
}

// An HTML reply → the scene as the editor would store it.
function acceptHtml(reply: string, html: string) {
  try {
    const next = sceneFromReply(reply);
    requireEditableScene(next);
    const { layers, rate } = parseScene(html);
    return cleanScene(next, layers, rate);
  } catch (error) {
    throw sceneRefusal(error, reply);
  }
}

/**
 * Line up the left edges of a draft's text as the eye sees them. Only new or reworded layers move,
 * by a margin, so their left stays the number that was asked for.
 * ponytail: read on each layer's last visible frame, so text that slides away is judged there.
 */
// fallow-ignore-next-line unused-export -- tests/motion-authoring.spec.ts loads it in the page
export async function alignEdges(draft: string, original: string, signal?: AbortSignal) {
  const { layers } = await measureScene(draft, HOUSE_GUIDE, [], signal);
  const [root, before] = [sourceRoot(draft), sourceRoot(original)];
  const wordsOf = (el: Element | null) => el?.textContent.trim();
  const edges = layers.flatMap(({ layer, size, box, flush }) => {
    const el = root.querySelector(`.scene #${CSS.escape(layer)}[data-layer-id]`);
    if (!el || !flush) return [];
    const uid = CSS.escape(el.getAttribute('data-layer-id')!);
    const fixed = wordsOf(before.querySelector(`[data-layer-id="${uid}"]`)) === wordsOf(el);
    return [{ layer, size: size[1], left: box.left, optical: flush.optical, fixed }];
  });
  return [...edgeShifts(edges)].reduce((html, [id, shift]) => {
    const { margin } = layers.find(({ layer }) => layer === id)!.flush!;
    return setDecl(html, `#${id}`, 'margin-left', `${(margin + shift).toFixed(1)}px`);
  }, draft);
}

// A route's reply → the scene it makes, as the editor would store it.
async function applyReply(
  route: Route,
  reply: string,
  html: string,
  signal: AbortSignal,
): Promise<Draft> {
  if (route === 'html') {
    const aligned = await alignEdges(acceptHtml(reply, html), html, signal);
    return { html: aligned, layers: parseScene(aligned).layers };
  }
  const next =
    route === 'operations'
      ? runOperations(html, reply)
      : await runScript(
          html,
          reply,
          (draft) => checkDraft(draft, html, HOUSE_GUIDE, signal),
          signal,
        );
  try {
    requireEditableScene(next);
  } catch (error) {
    throw sceneRefusal(error, next);
  }
  const aligned = await alignEdges(next, html, signal);
  return { html: aligned, layers: parseScene(aligned).layers };
}

/**
 * Ask a model for a composition by one route and return the first draft that passes the guide.
 * `html` is never changed: a refused reply or a failed check goes back to the model, at most
 * MAX_REPAIRS times.
 * @param onAttempt told each attempt's outcome, an empty string when it passed
 * @throws when no attempt passes, with the last reason
 */
export async function draftComposition(
  route: Route,
  provider: Provider,
  request: string,
  html: string,
  signal: AbortSignal,
  onAttempt: (problem: string) => void = () => {},
): Promise<Draft & { warnings: Finding[] }> {
  const { short, restore } = withoutStills(html); // pictures stay on this device
  const { frames, fps } = parseScene(html);
  // The operations' list has words and timing; the CSS has the sizes, places and colours.
  const current =
    route === 'html'
      ? `Current scene file:\n\`\`\`html\n${short}\n\`\`\``
      : `Current composition, ${frames} frames at ${fps} fps:\n${JSON.stringify(listLayers(short))}\nIts CSS, to read only:\n${parseScene(short).css}`;
  const messages: Message[] = [
    { role: 'system', content: PROMPTS[route] },
    { role: 'user', content: `${request}\n\n${current}` },
  ];
  let problem = '';
  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt++) {
    const reply = await complete(provider, messages, [], signal);
    signal.throwIfAborted();
    try {
      const draft = await applyReply(route, restore(reply.content ?? ''), html, signal);
      const { findings } = await checkDraft(draft.html, html, HOUSE_GUIDE, signal);
      problem = passes(findings)
        ? ''
        : describeFindings(findings.filter((f) => f.severity === 'error'));
      onAttempt(problem);
      if (!problem) return { ...draft, warnings: findings };
    } catch (error) {
      signal.throwIfAborted();
      onAttempt((problem = errorMessage(error)));
    }
    messages.push(reply, {
      role: 'user',
      content: `Nothing was changed. Clipper refused that reply:\n${problem}\nReply again in the same format, starting from the original composition.`,
    });
  }
  throw new Error(`The slide was not changed. ${problem}`);
}
