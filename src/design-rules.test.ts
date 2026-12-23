// oxlint-disable vitest/no-standalone-expect -- the linter does not know Tear's propTest is a test.
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/bun';
import { expect, it } from 'vitest';
import { HOUSE_GUIDE, StyleGuide, checkDesign, passes, type TextSample } from './design-rules';

const text = (layer: string, size: number): TextSample => ({
  layer,
  headline: layer === 'text-heading',
  min: size,
  max: size,
  fonts: layer === 'text-heading' ? [{ family: 'Inter' }] : [],
  unverified: [],
});
// One frame: a headline and, when it is visible, a caption.
const frame = (headline: number, caption?: number) => [
  text('text-heading', headline),
  ...(caption === undefined ? [] : [text('text-caption', caption)]),
];

const size = gen.int(1, 400);
// A frame that meets the guide: the caption is hidden, or at least a pixel smaller.
const good = gen
  .tuple(size, gen.int(1, 400), gen.bool())
  .map(([caption, gap, hidden]) => frame(caption + gap, hidden ? undefined : caption));
// A frame that breaks it, from equal sizes up.
const bad = gen.tuple(size, gen.int(0, 400)).map(([head, over]) => frame(head, head + over));

propTest(
  'any mix of good and bad frames reports exactly the bad ones, as separate ranges',
  property(
    gen.array(
      gen.oneOf(
        good.map((f) => ({ f, ok: true })),
        bad.map((f) => ({ f, ok: false })),
      ),
      {
        maxLength: 80,
      },
    ),
    (frames) => {
      const findings = checkDesign(
        HOUSE_GUIDE,
        frames.map(({ f }) => f),
      );
      const ranges = findings.flatMap((f) => f.frames);
      const reported = new Set(
        ranges.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)),
      );
      expect([...reported]).toEqual(frames.flatMap(({ ok }, i) => (ok ? [] : [i])));
      expect(ranges.every(([a], i) => i === 0 || a > ranges[i - 1]![1] + 1)).toBe(true);
      expect(passes(findings)).toBe(frames.every(({ ok }) => ok));
    },
  ),
);

// Every path to a leaf of the guide, such as ['relationships', 0, 'operator'].
type Path = (string | number)[];
const leaves = (value: unknown, at: Path = []): Path[] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, inner]) => leaves(inner, [...at, key]))
    : [at];
const withLeaf = (value: unknown, [key, ...rest]: Path, leaf: unknown): unknown => {
  if (key === undefined) return leaf;
  const copy = structuredClone(value) as Record<string, unknown>;
  copy[key] = withLeaf(copy[key], rest, leaf);
  return copy;
};

propTest(
  'a guide with any rule word the checker does not know is refused, not ignored',
  property(
    gen.constantFrom(...leaves(HOUSE_GUIDE.relationships[0], ['relationships', 0])),
    gen.string({ maxLength: 12 }),
    (path, word) => {
      const known = ['headline', 'supportingText', 'effectiveFontSize', 'greaterThan'];
      if ([...known, 'simultaneouslyVisible', 'every', 'error', 'warning'].includes(word)) return;
      expect(StyleGuide.safeParse(withLeaf(HOUSE_GUIDE, path, word)).success).toBe(false);
    },
  ),
);

it('warns about the headline font but blocks only on its size', () => {
  const serif = (size: number) => ({ ...text('text-heading', size), fonts: [{ family: 'Lora' }] });
  const kept = checkDesign(HOUSE_GUIDE, [[serif(41), text('text-caption', 40)]]);
  expect(kept.map(({ rule, severity }) => [rule, severity])).toEqual([['headlineFont', 'warning']]);
  expect(passes(kept)).toBe(true);
  expect(passes(checkDesign(HOUSE_GUIDE, [[serif(40), text('text-caption', 40)]]))).toBe(false);
});

it('reports a warning rule without blocking the composition', () => {
  const [rule] = HOUSE_GUIDE.relationships;
  const guide = StyleGuide.parse({
    ...HOUSE_GUIDE,
    relationships: [{ ...rule, severity: 'warning' }],
  });
  const findings = checkDesign(guide, [frame(40, 40)]);
  expect(findings).toHaveLength(1);
  expect(passes(findings)).toBe(true);
});
