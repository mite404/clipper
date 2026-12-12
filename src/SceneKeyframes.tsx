import { useMemo, useState } from 'react';
import { Button } from '@ui-sdk/react/button';
import { NumberInput, NumberInputControl, NumberInputGroup } from '@ui-sdk/react/number-input';
import { graphicBehavior, SCENE_CONTROLS as C } from './agent';
import { getNumber } from './scene';
import { editProperty, propertyTracks, PROPERTIES, valuesAt } from './scene-keyframes';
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
};

export function SceneKeyframes({ html, layer, frame, fps, onEdit }: Props) {
  const tracks = useMemo(() => propertyTracks(html).get(layer.uid), [html, layer.uid]);
  return PROPERTIES.map((property) => {
    const keys = tracks?.[property] ?? [];
    const curve = tracks?.curves[property] ?? ZOOM_CURVES.Linear;
    const current = keys.find((key) => Math.round(key.time * fps) === frame);
    const base =
      property === 'position'
        ? ['left', 'top'].map((p) => getNumber(html, `#${layer.id}`, p, 0))
        : [property === 'opacity' ? 100 * getNumber(html, `#${layer.id}`, 'opacity', 1) : 100];
    const values = current?.values ?? valuesAt(keys, frame / fps, curve, base);
    const edit = (change: Parameters<typeof editProperty>[3]) =>
      onEdit((scene) => editProperty(scene, layer.uid, property, change));
    const controls = lanes[property];
    return (
      <section
        key={property}
        className="ig-section ig-keyframes"
        aria-label={`${controls.title} keyframes`}
      >
        <h3>
          {controls.title} keyframes · {frame} f
        </h3>
        <KeyFields
          key={`${layer.uid}:${frame}:${values.join(',')}`}
          controls={controls}
          values={values}
          saved={!!current}
          onSave={(values) => edit({ frame, fps, values })}
        />
        {keys.length >= 2 && (
          <RampCurve
            label={controls.title}
            curve={curve}
            onChange={(next?: ZoomCurve) => edit({ curve: next ?? ZOOM_CURVES.Smooth })}
          />
        )}
      </section>
    );
  });
}

function KeyFields({
  controls,
  saved,
  values,
  onSave,
}: {
  controls: (typeof lanes)[keyof typeof lanes];
  saved: boolean;
  values: number[];
  onSave: (values: number[] | null) => void;
}) {
  const [draft, setDraft] = useState<(number | null)[]>(values);
  const save = saved ? controls.update : controls.add;
  const valid = draft.every((v): v is number => v !== null && Number.isFinite(v));
  return (
    <form
      id={`key-${controls.title.toLowerCase()}`}
      onSubmit={(event) => {
        event.preventDefault();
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
          max={controls.title === 'Opacity' ? 100 : undefined}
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
        disabled={!valid}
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
