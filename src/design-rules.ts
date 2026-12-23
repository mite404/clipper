// The style guide every new composition is checked against, and the check itself: measured frames
// in, findings out. Nothing here reads a composition or a browser; design-measure.ts does that.
import { z } from 'zod';
import guideSource from './style-guide.json';

// Literals, not free strings: a guide that asks for a rule the checker lacks fails to load instead
// of silently passing every composition.
const severity = z.enum(['error', 'warning']);
const typography = z.strictObject({
  fontFamily: z.array(z.string().min(1)).min(1),
  fontWeight: z.strictObject({ min: z.number().min(1).max(1000) }).optional(),
  severity: severity.default('error'),
});
const relationship = z.strictObject({
  source: z.literal('headline'),
  target: z.literal('supportingText'),
  property: z.literal('effectiveFontSize'),
  operator: z.literal('greaterThan'),
  when: z.literal('simultaneouslyVisible'),
  quantifier: z.literal('every'),
  severity,
});

/** A style guide: which layers are the headline, and the rules. All other text is supporting. */
export const StyleGuide = z.strictObject({
  roles: z.strictObject({ headline: z.array(z.string().min(1)).min(1) }),
  typography: z.strictObject({ headline: typography }),
  relationships: z.array(relationship),
});
export type StyleGuide = z.infer<typeof StyleGuide>;

/** The house guide. It is app source, so no composition, reply or script can write to it. */
export const HOUSE_GUIDE = StyleGuide.parse(guideSource);

/** The face the browser paints a layer's text with; `unverified` says why that is not certain. */
type PaintedFont = { family: string; weight: number; unverified?: string };
/** One text layer on one frame, present only while some of its text can be seen. */
export type TextSample = {
  layer: string;
  headline: boolean;
  // The layer's smallest and largest text after inheritance and every transform, in stage pixels.
  min: number;
  max: number;
  fonts: PaintedFont[];
  unverified: string[];
};

/** A rule that failed or could not be checked, over the frames it applies to. */
export type Finding = {
  rule: 'headlineFont' | 'headlineLargest' | 'headlinePresent';
  kind: 'violation' | 'unverified';
  severity: z.infer<typeof severity>;
  layers: string[];
  // Inclusive frame ranges.
  frames: [number, number][];
  expected: string;
  // The worst frame's measurement.
  measured: string;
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
  const approved =
    named(font.family, rule.fontFamily) && font.weight >= (rule.fontWeight?.min ?? 0);
  if (!approved)
    return { kind: 'violation' as const, measured: `${font.family} at weight ${font.weight}` };
  return font.unverified
    ? { kind: 'unverified' as const, measured: `${font.family}: ${font.unverified}` }
    : undefined;
}

type Failure = { worst: number; finding: Omit<Finding, 'frames'> };

function fontFailures(guide: StyleGuide, headlines: TextSample[]): Failure[] {
  const rule = guide.typography.headline;
  const weight = rule.fontWeight ? ` at weight ${rule.fontWeight.min} or more` : '';
  return headlines.flatMap(({ layer, fonts }) =>
    fonts.flatMap((font) => {
      const failure = fontFailure(font, rule);
      if (!failure) return [];
      const expected = rule.fontFamily.join(' or ') + weight;
      const { severity } = rule;
      return [
        {
          worst: 0,
          finding: { rule: 'headlineFont', severity, layers: [layer], expected, ...failure },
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
  return guide.relationships.flatMap(({ severity }) =>
    pairs.flatMap(([head, other]) => {
      const failure = sizeFailure(head, other, frame);
      if (!failure) return [];
      const { worst, ...rest } = failure;
      const layers = [head.layer, other.layer];
      const expected = `${head.layer} larger than ${other.layer}`;
      return [{ worst, finding: { rule: 'headlineLargest', severity, layers, expected, ...rest } }];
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
  const headlineSeen = frames.some((samples) => samples.some((s) => s.headline));
  for (const [frame, samples] of frames.entries()) {
    const headlines = samples.filter((s) => s.headline);
    const supporting = samples.filter((s) => !s.headline);
    // Rules nobody can apply are not a pass: without a headline there is nothing to compare.
    if (!headlineSeen && supporting.length)
      add(frame, 0, {
        rule: 'headlinePresent',
        kind: 'unverified',
        severity: 'error',
        layers: [],
        expected: `a visible headline layer: ${guide.roles.headline.join(' or ')}`,
        measured: 'text, but no headline',
      });
    for (const { worst, finding } of [
      ...fontFailures(guide, headlines),
      ...sizeFailures(guide, headlines, supporting, frame),
    ])
      add(frame, worst, finding);
  }
  return findings();
}

/** Whether a composition may be kept: warnings are reported but do not block. */
export const passes = (findings: Finding[]) => findings.every((f) => f.severity !== 'error');

/** One line per finding, for a person or for the model that has to repair the draft. */
export const describeFindings = (findings: Finding[]) =>
  findings
    .map(({ kind, severity, rule, frames, expected, measured }) => {
      const at = frames.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
      return `${severity} ${rule} (${kind}), frames ${at}: expected ${expected}; measured ${measured}.`;
    })
    .join('\n');
