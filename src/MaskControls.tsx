import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { StepRange } from '@ui-sdk/core/number';
import { Choice } from './components';
import { MASK_LIMITS, activeMasks, clampMaskRect, newMask, validateMask, type Mask } from './masks';
import { scrub } from './scrub';
import { stageValueFromText } from './stage';
import { MAX_FRAMES, timecode } from './timeline-model';

type Kind = Mask['kind'];
type Scrub = {
  onScrubStart?: (owner: Element, pointerId: number) => void;
  onScrubEnd?: (canceled: boolean, pointerId: number) => void;
  onScrubMove?: (apply: () => void, owner: Element, pointerId: number) => void;
};

const KINDS: { value: Kind; label: string }[] = [
  { value: 'solid', label: 'Cover' },
  { value: 'blur', label: 'Blur' },
  { value: 'pixelate', label: 'Pixelate' },
  { value: 'spotlight', label: 'Spotlight' },
];
const percent = (fraction: number) => Math.round(fraction * 100);
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.value, k.label])) as Record<Kind, string>;
// Strength shows as whole steps of the minimum: 1 is a light softening, 20 the heaviest.
const STRENGTH_SCALE = Math.round(1 / MASK_LIMITS.minStrength); // → 200 steps per panel width
const STRENGTH_STEPS = Math.round(MASK_LIMITS.maxStrength * STRENGTH_SCALE);
const MIN_SIZE = percent(MASK_LIMITS.minSize);
const MIN_OPACITY = percent(MASK_LIMITS.minOpacity);
const DEFAULT_STRENGTH = 0.03;

const STRENGTH_KINDS = new Set<Kind>(['blur', 'pixelate']);

// The mask as another kind, keeping its box and time: opacity kinds keep or start fully opaque,
// strength kinds keep or start at a middle strength.
function withKind(mask: Mask, kind: Kind): Mask {
  const { opacity = 1, strength = DEFAULT_STRENGTH, ...box } = mask;
  return (
    STRENGTH_KINDS.has(kind) ? { ...box, kind, strength } : { ...box, kind, opacity }
  ) as Mask;
}

// One editable number of a mask: what it shows, its bounds and how a new value lands on the mask.
type Spec = {
  label: string;
  aria: string;
  value: number;
  range: [min: number, max: number];
  apply: (value: number) => Mask;
};

// The rows of a mask's numbers: its box in percent, its frames, and its opacity or strength.
function rowsOf(mask: Mask): [title: string, specs: Spec[]][] {
  const box = (side: 'x' | 'y' | 'width' | 'height', label: string, min: number): Spec => ({
    label,
    aria: `mask ${side}`,
    value: percent(mask[side]),
    range: [min, 100],
    apply: (v) => ({ ...mask, [side]: v / 100 }),
  });
  const amount: Spec =
    mask.strength === undefined
      ? {
          label: 'Opacity',
          aria: 'mask opacity percent',
          value: percent(mask.opacity),
          range: [MIN_OPACITY, 100],
          apply: (v) => ({ ...mask, opacity: v / 100 }),
        }
      : {
          label: 'Strength',
          aria: 'mask strength',
          value: Math.round(mask.strength * STRENGTH_SCALE),
          range: [1, STRENGTH_STEPS],
          apply: (v) => ({ ...mask, strength: v / STRENGTH_SCALE }),
        };
  return [
    [
      'Box %',
      [
        box('x', 'X', 0),
        box('y', 'Y', 0),
        box('width', 'W', MIN_SIZE),
        box('height', 'H', MIN_SIZE),
      ],
    ],
    [
      'Frames',
      [
        {
          label: 'Start',
          aria: 'mask start frame',
          value: mask.start,
          range: [0, MAX_FRAMES - mask.duration],
          apply: (v) => ({ ...mask, start: v }),
        },
        {
          label: 'Length',
          aria: 'mask length in frames',
          value: mask.duration,
          range: [MASK_LIMITS.minFrames, MAX_FRAMES - mask.start],
          apply: (v) => ({ ...mask, duration: v }),
        },
      ],
    ],
    ['Amount', [amount]],
  ];
}

// One number: typing commits on Enter or blur, clamped and rounded; the label drags it.
function Field({
  label,
  aria,
  value,
  max,
  min = 0,
  onCommit,
  drag,
}: {
  label: string;
  aria: string;
  value: number;
  max: number;
  min?: number;
  onCommit: (value: number) => void;
  drag: Record<string, unknown>;
}) {
  return (
    <label {...drag}>
      {label}
      <input
        key={value} // → a value changed elsewhere (a drag, Undo) replaces the shown text
        aria-label={aria}
        type="number"
        min={min}
        max={max}
        defaultValue={value}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={(event) => {
          // A typed number equal to the value ("1", "01") commits nothing, so a loaded value outside
          // the editing limits (a cut one-frame mask) stays. After any entry the field shows the
          // value kept: a clamp to the same value re-renders nothing, so set it here.
          const text = event.currentTarget.value;
          const typed = stageValueFromText(text, -Infinity, Infinity);
          const next = stageValueFromText(text, min, max);
          if (typed !== value && next !== undefined && next !== value) onCommit(next);
          event.currentTarget.value = String(value);
        }}
      />
    </label>
  );
}

type Drag = (
  value: number,
  range: StepRange,
  onScrub: (value: number) => void,
) => Record<string, unknown>;

// The selected mask's controls: which mask, its kind, and its numbers in rows.
function MaskEditor({
  mask,
  masks,
  showing,
  onChoose,
  onChange,
  drag,
}: {
  mask: Mask;
  masks: Mask[];
  showing: boolean;
  onChoose: (id: string) => void;
  onChange: (mask: Mask) => void;
  drag: Drag;
}) {
  return (
    <>
      <label className="slider-label choice-row">
        Mask
        <Choice
          label="Selected mask"
          value={mask.id}
          options={masks.map((m, i) => ({
            value: m.id,
            label: `${i + 1} · ${KIND_LABEL[m.kind]} · ${timecode(m.start)}`,
          }))}
          onChange={onChoose}
        />
      </label>
      <label className="slider-label choice-row">
        Kind
        <Choice
          label="Mask kind"
          value={mask.kind}
          options={KINDS}
          onChange={(kind) => onChange(withKind(mask, kind))}
        />
      </label>
      {rowsOf(mask).map(([title, specs]) => (
        <div key={title} className="crop-controls">
          <span>{title}</span>
          {specs.map(({ label, aria, value, range: [min, max], apply }) => (
            <Field
              key={label}
              label={label}
              aria={aria}
              value={value}
              min={min}
              max={max}
              onCommit={(next) => onChange(apply(next))}
              drag={drag(value, { min, max, step: 1 }, (next) => onChange(apply(Math.round(next))))}
            />
          ))}
        </div>
      ))}
      <p className="inspector-copy" style={{ marginTop: 10 }} hidden={showing}>
        Not showing at the playhead.
      </p>
    </>
  );
}

/**
 * The Inspector's mask section: add a mask at the playhead, pick one, change its kind, box, time
 * and opacity or strength, or remove it. Each edit is one undo step through `onMasks`; a label
 * drag is one step through the scrub callbacks. The selection lives here, not in the app, so the
 * timeline's keys never act on a mask.
 */
export function MaskControls({
  masks,
  frame,
  timelineFrames,
  onMasks,
  onScrubStart,
  onScrubEnd,
  onScrubMove,
}: Scrub & {
  masks: Mask[];
  /** The playhead frame, where Add mask starts one. */
  frame: number;
  /** The timeline's length in frames. */
  timelineFrames: number;
  /** The new list; undefined when the last mask is removed, so the project saves as before. */
  onMasks: (masks: Mask[] | undefined) => void;
}) {
  const [chosen, setChosen] = useState<string>();
  const selected = masks.find((mask) => mask.id === chosen) ?? masks[0]; // → Mask | undefined
  const showing = new Set(activeMasks(masks, frame).map((mask) => mask.id));

  const set = (next: Mask[]) => onMasks(next.length ? next : undefined);
  const add = () => {
    const mask = newMask(frame, timelineFrames, crypto.randomUUID());
    set([...masks, mask]);
    setChosen(mask.id);
  };
  const drag: Drag = (value, range, onScrub) =>
    scrub({
      ...range,
      value,
      onScrub,
      onStart: onScrubStart,
      onEnd: onScrubEnd,
      onMove: onScrubMove,
    });

  return (
    <section className="inspector-section" aria-label="Masks">
      <h3>
        Masks <span className="tag">SCREEN</span>
      </h3>
      {selected && (
        <MaskEditor
          mask={selected}
          masks={masks}
          showing={showing.has(selected.id)}
          onChoose={setChosen}
          onChange={(mask) =>
            set(masks.map((m) => (m.id === mask.id ? validateMask(clampMaskRect(mask)) : m)))
          }
          drag={drag}
        />
      )}
      {/* ponytail: inline layout, as styles.css is outside this grant; move it there when touched */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
        <button type="button" className="text-button" style={{ fontSize: 8 }} onClick={add}>
          <Plus size={13} /> Add mask
        </button>
        {selected && (
          <button
            type="button"
            className="text-button danger"
            onClick={() => set(masks.filter((mask) => mask !== selected))}
          >
            <Trash2 size={13} /> Remove mask
          </button>
        )}
      </div>
    </section>
  );
}
