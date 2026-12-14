import { useId, useMemo } from 'react';
import { Button } from '@ui-sdk/react/button';
import { NumberInput, NumberInputControl, NumberInputGroup } from '@ui-sdk/react/number-input';
import { SCENE_CONTROLS as C } from './agent';
import { getText, setDecl } from './scene';
import {
  clipOf,
  editProperty,
  propertyTracks,
  propertiesFor,
  laneValues,
  type resolvedLanes,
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
  resolved?: ReturnType<typeof resolvedLanes>;
  onEdit: (change: (html: string) => string) => void;
  onPercentEdit: (change: (html: string) => string) => void;
  onPercentSettle: () => void;
};

const titles = {
  position: 'Position',
  scale: 'Scale',
  opacity: 'Opacity',
  reveal: 'Mask reveal',
  type: 'txt animate',
};

function LaneValue({
  title,
  name,
  value,
  disabled,
  save,
  settle,
}: {
  title: string;
  name: string;
  value: number | undefined;
  disabled: boolean;
  save: (value: number) => void;
  settle: () => void;
}) {
  return (
    <NumberInput
      className="ig-param"
      value={value ?? null}
      min={0}
      max={100}
      step={1}
      disabled={disabled || value === undefined}
      format={{ maximumFractionDigits: 2, useGrouping: false }}
      onValueChange={(next, { reason }) => {
        if (next === null || next === value) return;
        save(next);
        if (reason !== 'input-change') settle();
      }}
      onValueCommit={settle}
    >
      <span className="ig-param-label">{title.toLowerCase()}</span>
      <NumberInputGroup className="ig-param-field">
        <NumberInputControl aria-label={name} /> <i aria-hidden="true">%</i>
      </NumberInputGroup>
    </NumberInput>
  );
}

function percentField(kind: keyof typeof titles, title: string) {
  if (kind === 'opacity') return C.opacity;
  if (kind === 'reveal') return C.reveal;
  if (kind === 'type') return title;
}

function percentDeclaration(html: string, id: string, kind: string, value: number) {
  return kind === 'opacity'
    ? setDecl(html, `#${id}`, 'opacity', String(value / 100))
    : setDecl(html, `#${id}`, 'clip-path', `inset(0 ${100 - value}% 0 0)`);
}

function commitPercent(
  { layer, frame, fps, onPercentEdit }: Props,
  property: Property,
  animated: boolean,
  value: number,
) {
  onPercentEdit((scene) =>
    animated
      ? editProperty(scene, layer.uid, property, { frame, fps, values: [value] })
      : percentDeclaration(scene, layer.id, laneKind(property), value),
  );
}

/** Target values not owned by Geometry, and each lane's easing and typing settings. */
export function SceneKeyframes(props: Props) {
  const { html, layer, frame, fps, onEdit } = props;
  const tracks = useMemo(() => propertyTracks(html).get(layer.uid), [html, layer.uid]);
  const clip = clipOf(html, layer.id, fps);
  const outside = !!clip && (frame < clip.start || frame >= clip.end);
  const end = clip?.end ?? Infinity;
  const count = characterCount(getText(html, layer.id) ?? '');
  const ranges = tracks?.ranges ?? [{ id: 0, from: 0, to: count }];
  const saveRanges = (next: TypingRange[], source = 0) =>
    onEdit((scene) => setTypingRanges(scene, layer.uid, next, typingLane(source)));
  const laneSettings = (property: Property) => ({
    keys: tracks?.[property] ?? [],
    curve: tracks?.curves[property] ?? ZOOM_CURVES.Linear,
  });
  return propertiesFor(layer.id, tracks).map((property) => {
    const { keys, curve } = laneSettings(property);
    const kind = laneKind(property);
    const [value] = laneValues(property, frame, fps, tracks, props.resolved);
    const edit = (change: Parameters<typeof editProperty>[3]) =>
      onEdit((scene) => editProperty(scene, layer.uid, property, change));
    const range = ranges.find((r) => typingLane(r.id) === property);
    const title = laneName(property, tracks, titles[kind]);
    const field = percentField(kind, title);
    const animated = keys.length > 0 || kind === 'type';
    if (!field && keys.length < 2) return null;
    return (
      <div key={property} role="group" aria-label={title}>
        {field && (
          <LaneValue
            title={title}
            name={field}
            value={value}
            disabled={outside && animated}
            save={(next) => commitPercent(props, property, animated, next)}
            settle={props.onPercentSettle}
          />
        )}
        {keys.length >= 2 && (
          <RampCurve
            label={title}
            curve={curve}
            onChange={(curve: ZoomCurve = ZOOM_CURVES.Smooth) => edit({ curve })}
          />
        )}
        {range && (
          <>
            <RangeBounds range={range} ranges={ranges} count={count} save={saveRanges} />
            <TypingSpeed
              keys={keys}
              frame={frame}
              fps={fps}
              end={end}
              offset={range.from}
              count={range.to - range.from}
              move={(from, to, values) => edit({ from, frame: to, fps, values })}
            />
          </>
        )}
      </div>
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
