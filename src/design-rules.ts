// The style guide every new composition is checked against, and the check itself: measured frames
// in, findings out. Nothing here reads a composition or a browser; design-measure.ts does that.
import { z } from 'zod';
import guideSource from './style-guide.json';

// Literals, not free strings: a guide that asks for a rule the checker lacks fails to load instead
// of silently passing every composition.
const severity = z.enum(['error', 'warning']);
const typography = z.strictObject({
  fontFamily: z.array(z.string().min(1)).min(1),
  severity,
});
const headlineSize = z.strictObject({
  source: z.literal('headline'),
  target: z.literal('supportingText'),
  property: z.literal('effectiveFontSize'),
  operator: z.literal('greaterThan'),
  when: z.literal('simultaneouslyVisible'),
  quantifier: z.literal('every'),
  severity,
});
// Chat bubbles hold different words, so they are compared as if each held the same ones.
const bubbleSize = z.strictObject({
  source: z.literal('message'),
  target: z.literal('message'),
  property: z.literal('bubbleSize'),
  operator: z.literal('equalTo'),
  given: z.literal('sameText'),
  when: z.literal('simultaneouslyVisible'),
  quantifier: z.literal('every'),
  severity,
});

/**
 * A style guide: which layers are the headline, chat messages, stats and graph lines, and the
 * rules. All text but the headline is supporting. A trailing N in an id stands for any number.
 */
export const StyleGuide = z.strictObject({
  roles: z.strictObject({
    headline: z.array(z.string().min(1)).min(1),
    message: z.array(z.string().min(1)),
    stat: z.array(z.string().min(1)),
    graph: z.array(z.string().min(1)),
  }),
  typography: z.strictObject({ headline: typography }),
  text: z.strictObject({
    unobstructed: z.strictObject({ severity }),
    sharedBaseline: z.strictObject({ severity }),
  }),
  shapes: z.strictObject({ oneSidedBorder: z.strictObject({ severity }) }),
  color: z.strictObject({ matchesStat: z.strictObject({ severity }) }),
  relationships: z.array(z.union([headlineSize, bubbleSize])),
});
export type StyleGuide = z.infer<typeof StyleGuide>;

/** The house guide. It is app source, so no composition, reply or script can write to it. */
export const HOUSE_GUIDE = StyleGuide.parse(guideSource);

/** The face the browser paints a layer's text with; `unverified` says why that is not certain. */
type PaintedFont = { family: string; unverified?: string };
/** A message's bubble and the text in it, in stage pixels, while it holds `text`. */
export type BubbleProbe = { text: string; bubble: [number, number]; words: [number, number] };
/** One text layer on one frame, present only while some of its text can be seen. */
export type TextSample = {
  layer: string;
  headline: boolean;
  // The layer's smallest and largest text after inheritance and every transform, in stage pixels.
  min: number;
  max: number;
  fonts: PaintedFont[];
  unverified: string[];
  // Only on chat messages: the same texts tried in each. Empty when the layer paints no bubble.
  bubbles?: BubbleProbe[];
};

/** Text that layer `by` covers or strikes through, over `share` of one of its lines. */
export type Obstruction = {
  layer: string;
  by: string;
  how: 'covered' | 'crossed';
  share: number;
};

type Box = { left: number; top: number; right: number; bottom: number };
/** Where one line of upright text rests, in stage pixels. `baseline` is the font's, not the ink's. */
export type Resting = { baseline: number; size: number; box: Box };
type RestingLayer = { layer: string; visibleFrames: [number, number]; rest?: Resting };

/** A rule that failed or could not be checked, over the frames it applies to. */
export type Finding = {
  rule:
    | 'headlineFont'
    | 'headlineLargest'
    | 'headlinePresent'
    | 'messageBubbles'
    | 'oneSidedBorder'
    | 'sharedBaseline'
    | 'statColor'
    | 'textUnobstructed'
    | 'layerName';
  kind: 'violation' | 'unverified';
  severity: z.infer<typeof severity>;
  layers: string[];
  // Inclusive frame ranges.
  frames: [number, number][];
  expected: string;
  // The worst frame's measurement.
  measured: string;
  // What to change so that it passes.
  hint: string;
};

// Chromium serializes an animated scale to six significant digits. Sizes this close are equal.
const EQUAL_PX = 0.01;

const px = (size: number) => `${Number(size.toFixed(2))}px`;

// Adds one frame to a sorted list of inclusive ranges.
function extend(ranges: [number, number][], frame: number) {
  const last = ranges.at(-1);
  if (last && last[1] >= frame - 1) last[1] = frame;
  else ranges.push([frame, frame]);
}

// Gathers per-frame failures into one finding for each rule, layer set and kind.
function collector() {
  const found = new Map<string, { finding: Finding; worst: number }>();
  return {
    add: (frame: number, worst: number, finding: Omit<Finding, 'frames'>) => {
      const key = [finding.rule, finding.kind, ...finding.layers].join('\n');
      const kept = found.get(key) ?? { finding: { ...finding, frames: [] }, worst };
      if (worst > kept.worst) {
        kept.worst = worst;
        kept.finding.measured = finding.measured;
      }
      extend(kept.finding.frames, frame);
      found.set(key, kept);
    },
    findings: () => [...found.values()].map(({ finding }) => finding),
  };
}

const named = (family: string, approved: string[]) =>
  approved.some((name) => name.toLowerCase() === family.toLowerCase());

// Why this face breaks the guide's typography, or undefined when it is certain that it does not.
function fontFailure(font: PaintedFont, rule: StyleGuide['typography']['headline']) {
  if (!named(font.family, rule.fontFamily))
    return { kind: 'violation' as const, measured: font.family };
  return font.unverified
    ? { kind: 'unverified' as const, measured: `${font.family}: ${font.unverified}` }
    : undefined;
}

type Failure = { worst: number; finding: Omit<Finding, 'frames'> };

function fontFailures(guide: StyleGuide, headlines: TextSample[]): Failure[] {
  const rule = guide.typography.headline;
  return headlines.flatMap(({ layer, fonts }) =>
    fonts.flatMap((font) => {
      const failure = fontFailure(font, rule);
      if (!failure) return [];
      const expected = rule.fontFamily.join(' or ');
      const { severity } = rule;
      const hint = `Set font-family on ${layer} to '${rule.fontFamily[0]}', sans-serif, and use only characters that font has.`;
      return [
        {
          worst: 0,
          finding: { rule: 'headlineFont', severity, layers: [layer], expected, hint, ...failure },
        },
      ];
    }),
  );
}

// One headline against one visible supporting layer on one frame.
function sizeFailure(head: TextSample, other: TextSample, frame: number) {
  const unknown = [...head.unverified, ...other.unverified];
  if (unknown.length)
    return { worst: 0, kind: 'unverified' as const, measured: unknown.join(', ') };
  if (head.min > other.max + EQUAL_PX) return undefined;
  const measured = `${px(head.min)} against ${px(other.max)} on frame ${frame}`;
  return { worst: other.max - head.min, kind: 'violation' as const, measured };
}

function sizeFailures(
  guide: StyleGuide,
  headlines: TextSample[],
  supporting: TextSample[],
  frame: number,
): Failure[] {
  const pairs = headlines.flatMap((head) => supporting.map((other) => [head, other] as const));
  return guide.relationships.flatMap(({ property, severity }) =>
    pairs.flatMap(([head, other]) => {
      if (property !== 'effectiveFontSize') return [];
      const failure = sizeFailure(head, other, frame);
      if (!failure) return [];
      const { worst, ...rest } = failure;
      const layers = [head.layer, other.layer];
      const expected = `${head.layer} larger than ${other.layer}`;
      const hint =
        rest.kind === 'unverified'
          ? 'Use HTML text and 2D transforms in both layers, so their sizes can be measured.'
          : `On those frames, make ${head.layer} larger, make ${other.layer} smaller, or keep ${other.layer} hidden. Animated scale counts towards size.`;
      return [
        { worst, finding: { rule: 'headlineLargest', severity, layers, expected, hint, ...rest } },
      ];
    }),
  );
}

const EQUAL_BUBBLE_PX = 0.05;

// One message's bubble against another's, when both hold the same text.
function bubbleFailure(first: BubbleProbe[], other: BubbleProbe[]) {
  if (!first.length || !other.length)
    return { worst: 0, kind: 'unverified' as const, measured: 'a message that paints no bubble' };
  const across = (a: BubbleProbe, b: BubbleProbe) =>
    Math.max(
      ...[...a.bubble, ...a.words].map((v, i) => Math.abs(v - [...b.bubble, ...b.words][i]!)),
    );
  const pairs = first.map((a, i) => ({ a, b: other[i]!, gap: across(a, other[i]!) }));
  const { a, b, gap } = pairs.reduce((worst, pair) => (pair.gap > worst.gap ? pair : worst));
  if (gap <= EQUAL_BUBBLE_PX) return undefined;
  const show = (probe: BubbleProbe) =>
    `${probe.bubble.map(px).join(' x ')} around text of ${probe.words.map(px).join(' x ')}`;
  const text = a.text.length > 40 ? `${a.text.slice(0, 40)}…` : a.text;
  return {
    worst: gap,
    kind: 'violation' as const,
    measured: `${show(a)} against ${show(b)} when both hold "${text}"`,
  };
}

// Every visible message against the first: equal to it, they are equal to each other.
// ponytail: all messages on a frame are one conversation; two chats of different widths side by
// side need a thread name to compare within.
function bubbleFailures(guide: StyleGuide, samples: TextSample[]): Failure[] {
  const [first, ...others] = samples.filter((s) => s.bubbles);
  if (!first) return [];
  return guide.relationships.flatMap(({ property, severity }) =>
    others.flatMap((other) => {
      const failure =
        property === 'bubbleSize' ? bubbleFailure(first.bubbles!, other.bubbles!) : undefined;
      if (!failure) return [];
      const { worst, ...rest } = failure;
      const layers = [first.layer, other.layer];
      const expected = `the same bubble for the same text in ${layers.join(' and ')}`;
      const hint =
        rest.kind === 'unverified'
          ? 'Give each message layer its own background, so it paints its bubble.'
          : 'Give both messages the same font, line height, letter spacing, padding, border width, width, max-width and scale. Only colours and corners may differ.';
      return [
        { worst, finding: { rule: 'messageBubbles', severity, layers, expected, hint, ...rest } },
      ];
    }),
  );
}

/**
 * Checks every frame against the guide. A frame is judged from its first visible pixel to its last:
 * there is no settling period.
 * @param frames each frame's visible text layers, in frame order
 */
export function checkDesign(guide: StyleGuide, frames: TextSample[][]): Finding[] {
  const { add, findings } = collector();
  // A conversation has no headline of its own.
  const exempt = frames.some((samples) => samples.some((s) => s.headline || s.bubbles));
  for (const [frame, samples] of frames.entries()) {
    const headlines = samples.filter((s) => s.headline);
    const supporting = samples.filter((s) => !s.headline);
    // Rules nobody can apply are not a pass: without a headline there is nothing to compare.
    if (!exempt && supporting.length)
      add(frame, 0, {
        rule: 'headlinePresent',
        kind: 'unverified',
        severity: 'error',
        layers: [],
        expected: `a visible headline layer: ${guide.roles.headline.join(' or ')}`,
        measured: 'text, but no headline',
        hint: `Give the main text the id ${guide.roles.headline[0]}, or add a layer with that id.`,
      });
    for (const { worst, finding } of [
      ...fontFailures(guide, headlines),
      ...sizeFailures(guide, headlines, supporting, frame),
      ...bubbleFailures(guide, samples),
    ])
      add(frame, worst, finding);
  }
  return findings();
}

/**
 * Reports each box whose border stands out on one side.
 * @param sides the side that stands out, by layer id
 */
export const borderFindings = (
  guide: StyleGuide,
  sides: Map<string, string>,
  frames: number,
): Finding[] =>
  [...sides].map(([layer, side]) => ({
    rule: 'oneSidedBorder',
    kind: 'violation',
    severity: guide.shapes.oneSidedBorder.severity,
    layers: [layer],
    frames: [[0, frames - 1]],
    expected: `the same border on every side of ${layer}, or none`,
    measured: `a border on the ${side} unlike the other three sides`,
    hint: `Remove border-${side} from ${layer}, or give all four sides the same border.`,
  }));

/** The `r, g, b` of the headline, stats and graph lines, by layer id. */
export type StatColors = Record<'headline' | 'stat' | 'graph', Map<string, string>>;

/**
 * Reports a headline or graph line in another colour than the large stat. Only for a slide with all
 * three, whose stats agree on one colour.
 */
export function statColorFindings(
  guide: StyleGuide,
  { headline, stat, graph }: StatColors,
  frames: number,
): Finding[] {
  const [color, ...others] = new Set(stat.values());
  if (!color || others.length || !headline.size || !graph.size) return [];
  const [name] = stat.keys();
  return [...headline, ...graph]
    .filter(([, own]) => own !== color)
    .map(([layer, own]) => ({
      rule: 'statColor',
      kind: 'violation',
      severity: guide.color.matchesStat.severity,
      layers: [layer, name!],
      frames: [[0, frames - 1]],
      expected: `${layer} in the colour of ${name}, rgb(${color})`,
      measured: `rgb(${own})`,
      hint: `Set color: rgb(${color}) on ${layer}, unless the request asked for another colour.`,
    }));
}

/** Reports each layer whose words another layer hides or strikes through on a frame. */
export const obstructionFindings = (
  guide: StyleGuide,
  found: (Obstruction & { frame: number })[],
): Finding[] =>
  found.map(({ layer, by, how, share, frame }) => ({
    rule: 'textUnobstructed',
    kind: 'violation',
    severity: guide.text.unobstructed.severity,
    layers: [layer, by],
    frames: [[frame, frame]],
    expected: `nothing over or through the words of ${layer}`,
    measured:
      how === 'covered'
        ? `${by} covers ${Math.round(share * 100)}% of a line`
        : `${by} runs through a line like a strikethrough`,
    hint:
      how === 'covered'
        ? `Move ${layer} or ${by} so they do not overlap, or draw ${layer} after ${by}.`
        : `Move ${by} above or below the words, or end it before them. For words meant to be struck out, set text-decoration: line-through on ${layer}.`,
  }));

// Two baselines look level within this share of the smaller line's type size.
const LEVEL_EM = 1 / 30;

// One layer's line before and after an edit.
type EditedLine = {
  layer: string;
  was: Resting;
  is: Resting;
  shownBefore: [number, number];
  shown: [number, number];
};

const shared = (a: [number, number], b: [number, number]): [number, number] => [
  Math.max(a[0], b[0]),
  Math.min(a[1], b[1]),
];
const meet = (frames: [number, number]) => frames[0] <= frames[1];

// Two lines read as one: beside each other, no further apart than the larger one's type size.
const beside = (a: Resting, b: Resting) =>
  Math.max(a.box.left, b.box.left) - Math.min(a.box.right, b.box.right) <=
    Math.max(a.size, b.size) &&
  Math.min(a.box.bottom, b.box.bottom) > Math.max(a.box.top, b.box.top);
const level = (a: Resting, b: Resting) =>
  Math.abs(a.baseline - b.baseline) <= LEVEL_EM * Math.min(a.size, b.size);
const resized = ({ was, is }: EditedLine) => Math.abs(was.size - is.size) > EQUAL_PX;

const wereLevel = (a: EditedLine, b: EditedLine) =>
  meet(shared(a.shownBefore, b.shownBefore)) && beside(a.was, b.was) && level(a.was, b.was);
const neighbours = (a: EditedLine, b: EditedLine) =>
  meet(shared(a.shown, b.shown)) && beside(a.is, b.is);

function editedLines(before: RestingLayer[], after: RestingLayer[]): EditedLine[] {
  const now = new Map(after.map((reading) => [reading.layer, reading]));
  return before.flatMap(({ layer, visibleFrames: shownBefore, rest: was }) => {
    const next = now.get(layer);
    return was && next?.rest
      ? [{ layer, was, is: next.rest, shownBefore, shown: next.visibleFrames }]
      : [];
  });
}

/**
 * Reports text that this edit resized and left off the baseline of the text beside it, even if an
 * earlier edit had parted them. Moving a line without resizing it passes. A line beside several
 * others, such as a number beside two stacked labels, need only keep a baseline it already shared.
 */
export function baselineFindings(
  guide: StyleGuide,
  before: RestingLayer[],
  after: RestingLayer[],
): Finding[] {
  const lines = editedLines(before, after);
  const pairs = lines
    .flatMap((a, i) => lines.slice(i + 1).map((b) => [a, b] as const))
    .filter(([a, b]) => neighbours(a, b));
  const alone = (line: EditedLine) => pairs.filter((pair) => pair.includes(line)).length === 1;
  return pairs
    .filter(([a, b]) => (resized(a) || resized(b)) && !level(a.is, b.is))
    .filter(([a, b]) => wereLevel(a, b) || (alone(a) && alone(b)))
    .map(([a, b]) => {
      const [line, other] = resized(a) ? [a, b] : [b, a];
      const shift = Number((other.is.baseline - line.is.baseline).toFixed(1));
      return {
        rule: 'sharedBaseline',
        kind: 'violation',
        severity: guide.text.sharedBaseline.severity,
        layers: [line.layer, other.layer],
        frames: [shared(a.shown, b.shown)],
        expected: `${line.layer} on the same baseline as ${other.layer}`,
        measured: `baselines at ${px(line.is.baseline)} and ${px(other.is.baseline)}`,
        hint: `Add ${shift} to the top of ${line.layer}, and to the top in each of its position keys. Compare baselines, not the bottoms of boxes or of letters such as y, g and p.`,
      };
    });
}

/** Whether a composition may be kept: warnings are reported but do not block. */
export const passes = (findings: Finding[]) => findings.every((f) => f.severity !== 'error');

const withHint = (problem: string, hint: string) => `${problem}\nHint: ${hint}`;

/** An error a model can act on: what went wrong, then what to do instead. */
export const refusal = (problem: string, hint: string, cause?: unknown) =>
  new Error(withHint(problem, hint), { cause });

/** Each finding and its hint, for a person or for the model that has to repair the draft. */
export const describeFindings = (findings: Finding[]) =>
  findings
    .map(({ kind, severity, rule, frames, expected, measured, hint }) => {
      const at = frames.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
      return withHint(
        `${severity} ${rule} (${kind}), frames ${at}: expected ${expected}; measured ${measured}.`,
        hint,
      );
    })
    .join('\n');
