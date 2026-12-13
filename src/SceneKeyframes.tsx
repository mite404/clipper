import { useId, useMemo, useState } from 'react';
import { Button } from '@ui-sdk/react/button';
import { NumberInput, NumberInputControl, NumberInputGroup } from '@ui-sdk/react/number-input';
import { graphicBehavior, SCENE_CONTROLS as C } from './agent';
import { getNumber, getText } from './scene';
import {
  clipOf,
  editProperty,
  propertyTracks,
  propertiesFor,
  valuesAt,
  laneKind,
  laneName,
  setTypingRanges,
  type Property,
} from './scene-keyframes';
import { addTypingRange, typingLane, type TypingRange } from './typing-ranges';
import { characterCount, visibleCount, typingRate, typingEnd } from './typed-text';
import type { Layer } from './scene-stage';
import { ZOOM_CURVES, type ZoomCurve } from './timeline-model';
import { RampCurve } from './ZoomMotionControls';

type Props = {
  html: string;
  layer: Layer;
  frame: number;
  fps: number;
  onEdit: (change: (html: string) => string) => void;
};

const lanes = {
  position: {
    title: 'Position',
    fields: [C.keyX, C.keyY],
    unit: 'px',
    add: C.addKey,
    update: C.updateKey,
    remove: C.removeKey,
  },
  scale: {
    title: 'Scale',
    fields: [C.keyScale],
    unit: '%',
    add: C.addScale,
    update: C.updateScale,
    remove: C.removeScale,
  },
  opacity: {
    title: 'Opacity',
    fields: [C.keyOpacity],
    unit: '%',
    add: C.addOpacity,
    update: C.updateOpacity,
    remove: C.removeOpacity,
  },
  reveal: {
    title: 'Mask reveal',
    fields: [C.keyReveal],
    unit: '%',
    add: C.addReveal,
    update: C.updateReveal,
    remove: C.removeReveal,
  },
  type: {
    title: 'txt animate',
    fields: [C.keyType],
    unit: '%',
    add: C.addType,
    update: C.updateType,
    remove: C.removeType,
  },
};

export function SceneKeyframes({ html, layer, frame, fps, onEdit }: Props) {
  const tracks = useMemo(() => propertyTracks(html).get(layer.uid), [html, layer.uid]);
  const clip = clipOf(html, layer.id, fps);
  const outside = !!clip && (frame < clip.start || frame >= clip.end);
  const end = clip?.end ?? Infinity;
  const count = characterCount(getText(html, layer.id) ?? '');
  const ranges = tracks?.ranges ?? [{ id: 0, from: 0, to: count }];
  const saveRanges = (next: TypingRange[], source = 0) =>
    onEdit((scene) => setTypingRanges(scene, layer.uid, next, typingLane(source)));
  return propertiesFor(layer.id, tracks).map((property) => {
    const keys = tracks?.[property] ?? [];
    const curve = tracks?.curves[property] ?? ZOOM_CURVES.Linear;
    const current = keys.find((key) => Math.round(key.time * fps) === frame);
    const kind = laneKind(property);
    const base = baseValues(html, layer.id, kind);
    const values = current?.values ?? valuesAt(keys, frame / fps, curve, base);
    const edit = (change: Parameters<typeof editProperty>[3]) =>
      onEdit((scene) => editProperty(scene, layer.uid, property, change));
    const controls = lanes[kind];
    const range = ranges.find((r) => typingLane(r.id) === property);
    const title = laneName(property, tracks, controls.title);
    return (
      <section key={property} className="ig-section ig-keyframes" aria-label={`${title} keyframes`}>
        <h3>
          {title} keyframes · {frame} f
        </h3>
        {range && <RangeBounds range={range} ranges={ranges} count={count} save={saveRanges} />}
        <KeyFields
          key={`${layer.uid}:${frame}:${values.join(',')}`}
          controls={controls}
          lane={property}
          values={values}
          saved={!!current}
          outside={outside}
          onSave={(values) => edit({ frame, fps, values })}
        />
        {keys.length >= 2 && (
          <RampCurve
            label={controls.title}
            curve={curve}
            onChange={(curve: ZoomCurve = ZOOM_CURVES.Smooth) => edit({ curve })}
          />
        )}
        {range && (
          <TypingSpeed
            keys={keys}
            frame={frame}
            fps={fps}
            end={end}
            offset={range.from}
            count={range.to - range.from}
            move={(from, to, values) => edit({ from, frame: to, fps, values })}
          />
        )}
      </section>
    );
  });
}

function RangeBounds({
  range,
  ranges,
  count,
  save,
}: {
  range: TypingRange;
  ranges: TypingRange[];
  count: number;
  save: (next: TypingRange[], source?: number) => void;
}) {
  const index = ranges.indexOf(range);
  const next = addTypingRange(ranges, count);
  const source = ranges.find((r) => next.some((s) => s.id === r.id && s.to !== r.to)) ?? range;
  const bounds = [
    {
      name: 'First character',
      key: 'from',
      value: range.from + 1,
      min: (ranges[index - 1]?.to ?? 0) + 1,
      max: range.to,
    },
    {
      name: 'Last character',
      key: 'to',
      value: range.to,
      min: range.from + 1,
      max: ranges[index + 1]?.from ?? count,
    },
  ] as const;
  return (
    <>
      {bounds.map(({ name, key, value, min, max }) => (
        <form
          className="ig-param"
          key={`${key}:${value}:${count}`}
          onSubmit={(e) => {
            e.preventDefault();
            const field = e.currentTarget.elements.namedItem('bound') as HTMLInputElement;
            const bound = field.valueAsNumber - (key === 'from' ? 1 : 0);
            if (bound !== range[key])
              save(ranges.map((r) => (r === range ? { ...r, [key]: bound } : r)));
          }}
        >
          <label htmlFor={`bound-${range.id}-${key}`} className="ig-param-label">
            {name}
          </label>
          <input
            id={`bound-${range.id}-${key}`}
            className="ig-param-field"
            name="bound"
            type="number"
            required
            step="1"
            min={min}
            max={max}
            defaultValue={value}
            disabled={min > max}
            onBlur={(e) => e.currentTarget.form?.requestSubmit()}
          />
        </form>
      ))}
      {range.id === 0 ? (
        <Button
          className="ig-button"
          disabled={next === ranges}
          onClick={() => save(next, source.id)}
        >
          Add typing range
        </Button>
      ) : (
        <Button className="ig-button" onClick={() => save(ranges.filter((r) => r !== range))}>
          Remove typing range
        </Button>
      )}
    </>
  );
}

function baseValues(html: string, id: string, property: keyof typeof lanes) {
  if (property === 'position') return ['left', 'top'].map((p) => getNumber(html, `#${id}`, p, 0));
  return [property === 'opacity' ? 100 * getNumber(html, `#${id}`, 'opacity', 1) : 100];
}

type TypeKey = { time: number; values: number[] };

// At a shared key, the range that begins there owns the speed control.
function rangeAt(keys: TypeKey[], frame: number, fps: number) {
  const i = keys.findIndex((k) => Math.round(k.time * fps) > frame);
  const right = i < 0 ? keys.length - 1 : i;
  const a = keys[right - 1],
    b = keys[right];
  if (!a || !b || frame < Math.round(a.time * fps) || frame > Math.round(b.time * fps)) return;
  return { a, b, next: keys[right + 1] };
}

function TypingSpeed({
  keys,
  frame,
  fps,
  end,
  count,
  offset,
  move,
}: {
  keys: TypeKey[];
  frame: number;
  fps: number;
  end: number;
  count: number;
  offset: number;
  move: (from: number, to: number, values: number[]) => void;
}) {
  const rateId = useId();
  const range = rangeAt(keys, frame, fps);
  if (!range) return null;
  const { a, b, next } = range;
  const start = Math.round(a.time * fps),
    from = Math.round(b.time * fps);
  const before = visibleCount(count, a.values[0]!),
    after = visibleCount(count, b.values[0]!);
  const beats = Math.abs(after - before);
  if (!beats)
    return (
      <p className="ig-note">
        Pause at {before} of {count} characters · 0 char/s
      </p>
    );
  const rate = Number(typingRate(beats, from - start, fps).toFixed(2));
  const last = Math.min(end - 1, Math.round((next?.time ?? Infinity) * fps) - 1);
  return (
    <form
      key={`${from}:${rate}`}
      className="ig-param"
      onSubmit={(e) => {
        e.preventDefault();
        const field = e.currentTarget.elements.namedItem('rate') as HTMLInputElement;
        const to = typingEnd(beats, field.valueAsNumber, fps, start, last);
        if (to !== from) move(from, to, b.values);
        field.value = String(Number(typingRate(beats, to - start, fps).toFixed(2)));
      }}
    >
      <span className="ig-param-label">Characters</span>
      <span>
        {offset + (before < after ? before + 1 : before)} to{' '}
        {offset + (before < after ? after : after + 1)}
      </span>
      <label htmlFor={rateId} className="ig-param-label">
        Speed
      </label>
      <span className="ig-param-field">
        <input
          id={rateId}
          aria-label="Characters per second"
          name="rate"
          type="number"
          min="0.01"
          step="any"
          required
          defaultValue={rate}
          onBlur={(e) => e.currentTarget.form?.requestSubmit()}
        />
        <i>char/s</i>
      </span>
    </form>
  );
}

function KeyFields({
  controls,
  lane,
  saved,
  outside,
  values,
  onSave,
}: {
  controls: (typeof lanes)[keyof typeof lanes];
  /** The lane's key, which the timeline's stopwatch submits this form by. */
  lane: Property;
  saved: boolean;
  outside: boolean;
  values: number[];
  onSave: (values: number[] | null) => void;
}) {
  const [draft, setDraft] = useState<(number | null)[]>(values);
  const save = saved ? controls.update : controls.add;
  const valid = draft.every((v): v is number => v !== null && Number.isFinite(v));
  return (
    <form
      id={`key-${lane}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (outside) return;
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        if (saved && !event.currentTarget.contains(submitter)) onSave(null);
        else if (valid) onSave(draft);
      }}
    >
      {controls.fields.map((name, i) => (
        <NumberInput
          key={name}
          className="ig-param"
          value={draft[i]}
          step={1}
          min={controls.unit === '%' ? 0 : undefined}
          max={controls.unit === '%' && controls.title !== 'Scale' ? 100 : undefined}
          format={{ maximumFractionDigits: 2, useGrouping: false }}
          onValueChange={(next) =>
            setDraft((prev) => prev.map((v, axis) => (i === axis ? next : v)))
          }
        >
          <span className="ig-param-label">{name.slice('Keyframe '.length).toLowerCase()}</span>
          <NumberInputGroup className="ig-param-field">
            <NumberInputControl aria-label={name} />
            <i aria-hidden="true">{controls.unit}</i>
          </NumberInputGroup>
        </NumberInput>
      ))}
      <Button
        className="ig-button"
        type="submit"
        aria-description={graphicBehavior.get(save)}
        title={
          outside ? 'Move the playhead inside this element’s clip to add a keyframe.' : undefined
        }
        disabled={!valid || outside}
      >
        {save}
      </Button>
      {saved && (
        <Button
          className="ig-button"
          type="button"
          aria-description={graphicBehavior.get(controls.remove)}
          onClick={() => onSave(null)}
        >
          {controls.remove}
        </Button>
      )}
    </form>
  );
}
