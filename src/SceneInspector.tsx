// The Infographics inspector: the selected layer's rule as controls, then export and the slide's
// file. Every control is a ui-sdk part named from SCENE_CONTROLS, so an agent can run each one.
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { tokenize } from '@csstools/css-tokenizer';
import { isFunctionNode, parseListOfComponentValues } from '@csstools/css-parser-algorithms';
import { Button } from '@ui-sdk/react/button';
import { toast } from '@ui-sdk/react/toast';
import { SlideExportDialog } from './SlideExportDialog';
import type { Slide } from './slides';
import { SceneColour } from './SceneColour';
import { SceneKeyframes } from './SceneKeyframes';
import { centreOrigin, keyedAt, keyOrDecl, measure, pivotLocked } from './SceneHandles';
import { clipOf, setClip } from './scene-keyframes';
import { Input } from '@ui-sdk/react/input';
import {
  NumberInput,
  NumberInputControl,
  NumberInputGroup,
  NumberInputScrubArea,
} from '@ui-sdk/react/number-input';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { SCENE_CONTROLS, errorMessage } from './agent';
import { Choice } from './components';
import {
  SCENE,
  SCENE_RATES,
  type SceneRate,
  firstFamily,
  frameTime,
  getDecl,
  getNumber,
  getRule,
  getText,
  setDecl,
  setText,
  toFrames,
} from './scene';
import { SCENE_FONTS } from './scene-fonts';
import { flavour, setLayerLabel, type Layer as SceneLayer } from './scene-stage';
import { RampCurve } from './ZoomMotionControls';
import { ZOOM_CURVES, type ZoomCurve } from './timeline-model';

type Edit = (change: (html: string) => string) => void;
// Closes one Inspector interaction as a single Undo step, from the scene it started on.
type Settle = (before: string) => void;
type Layer = { html: string; id: string; onEdit: Edit };

const CSS_CURVES = {
  linear: ZOOM_CURVES.Linear,
  ease: [0.25, 0.1, 0.25, 1],
  'ease-in': ZOOM_CURVES['Ease in'],
  'ease-out': ZOOM_CURVES['Ease out'],
  'ease-in-out': [0.42, 0, 0.58, 1],
} satisfies Record<string, ZoomCurve>;
const keywords = new Map<string, ZoomCurve>(Object.entries(CSS_CURVES));
const entrancePresets = {
  ...CSS_CURVES,
  overshoot: [0.34, 1.56, 0.64, 1],
  Smooth: ZOOM_CURVES.Smooth,
  'S-curve': ZOOM_CURVES['S-curve'],
  'Fast then settle': ZOOM_CURVES['Fast then settle'],
} satisfies Record<string, ZoomCurve>;

function readCurve(easing: string): ZoomCurve | undefined {
  const keyword = keywords.get(easing.toLowerCase());
  if (keyword) return keyword;
  const args = /^cubic-bezier\(([^()]*)\)$/i.exec(easing)?.[1];
  if (!args || !CSS.supports('animation-timing-function', easing)) return undefined;
  const values = args.split(',').map(Number);
  if (values.length !== 4 || !values.every(Number.isFinite)) return undefined;
  return [values[0], values[1], values[2], values[3]];
}

function cssEasing(curve: ZoomCurve = ZOOM_CURVES.Smooth) {
  for (const [keyword, points] of keywords)
    if (points.every((point, index) => curve[index] === point)) return keyword;
  return `cubic-bezier(${curve.join(', ')})`;
}

const INHERIT = 'inherit';
const FONTS = [
  { value: INHERIT, label: 'inherited' },
  ...SCENE_FONTS.map(({ family }) => ({ value: family, label: family })),
];

// The font list with the layer's own family in it, when the scene names one Clipper does not ship.
const fontsWith = (family: string) =>
  FONTS.some((option) => option.value === family)
    ? FONTS
    : [...FONTS, { value: family, label: `${family} (not shipped)` }];

// What a family is written as: itself, quoted, then its generic fallback.
const fontStack = (family: string) => {
  const font = SCENE_FONTS.find((shipped) => shipped.family === family);
  return font ? `'${font.family}', ${font.fallback}` : family;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ig-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

// A parameter row: the label scrubs the number, the box takes an exact one.
function NumberParam({
  label,
  name,
  value,
  min,
  max,
  step,
  unit,
  onChange,
  onCommit,
}: {
  label: string;
  /** The control's accessible name, from SCENE_CONTROLS. */
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** What the number counts, shown after it: `f` for frames. */
  unit?: string;
  onChange: (value: number) => void;
  /** Runs once a drag, a typed value or a step ends. */
  onCommit?: () => void;
}) {
  return (
    <NumberInput
      className="ig-param"
      value={value}
      min={min}
      max={max}
      step={step}
      format={{ maximumFractionDigits: 2, useGrouping: false }}
      onValueChange={(next, { reason }) => {
        if (next === null) return;
        onChange(next);
        // A scrub or typing ends at its commit; any other change, such as a step, is whole already.
        if (reason !== 'scrub' && reason !== 'input-change') onCommit?.();
      }}
      onValueCommit={() => onCommit?.()}
    >
      <NumberInputScrubArea className="ig-param-label">{label}</NumberInputScrubArea>
      <NumberInputGroup className="ig-param-field">
        <NumberInputControl aria-label={name} />
        {unit && <i aria-hidden="true">{unit}</i>}
      </NumberInputGroup>
    </NumberInput>
  );
}

// brightness() as a percent, as the browser resolves it, so calc() and numbers read right. The
// layer's own filter is resolved on a probe, since the stage redraws after this render.
function brightnessOf(filter: string | undefined, shown: Element | null | undefined) {
  const probe = document.createElement('span');
  document.body.append(probe);
  probe.style.filter = filter ?? '';
  const resolved = filter
    ? getComputedStyle(probe).filter
    : shown
      ? getComputedStyle(shown).filter
      : '';
  probe.remove();
  const found = /brightness\(([\d.]+)\)/.exec(resolved);
  return found ? Math.round(Number(found[1]) * 100) : 100;
}

// `filter` with its whole brightness() function set to `percent`, keeping every other function.
function withBrightness(filter: string | undefined, percent: number) {
  const next = `brightness(${percent}%)`;
  if (!filter || filter === 'none') return next;
  let found = false;
  const text = parseListOfComponentValues(tokenize({ css: filter }))
    .map((node) => {
      if (!isFunctionNode(node) || node.getName().toLowerCase() !== 'brightness')
        return node.toString();
      found = true;
      return next;
    })
    .join('');
  return found ? text : `${text} ${next}`;
}

// What the geometry rows show at `frame`: an animated lane's value there, else the declaration.
function geometry(
  html: string,
  layer: SceneLayer,
  laid: ReturnType<typeof measure> | undefined,
  frame: number,
  fps: number,
) {
  const selector = `#${layer.id}`;
  const position = keyedAt(html, layer.uid, 'position', frame, fps); // → [x, y] while animated
  const [x, y] = position ?? [
    getNumber(html, selector, 'left', 0),
    getNumber(html, selector, 'top', 0),
  ];
  return {
    position,
    scale:
      keyedAt(html, layer.uid, 'scale', frame, fps)?.[0] ??
      getNumber(html, selector, 'scale', 1) * 100,
    values: {
      x: x!,
      y: y!,
      w: getNumber(html, selector, 'width', laid?.width ?? 0),
      h: getNumber(html, selector, 'height', laid?.height ?? 0),
    },
  };
}

// Sets one axis: a key at `frame` while position is animated, else the declaration.
function moveTo(
  scene: string,
  layer: SceneLayer,
  position: number[] | undefined,
  axis: 0 | 1,
  value: number,
  frame: number,
  fps: number,
) {
  if (!position) return setDecl(scene, `#${layer.id}`, axis ? 'top' : 'left', `${value}px`);
  const next = [...position];
  next[axis] = value;
  return keyOrDecl(scene, layer, 'position', next, frame, fps);
}

function useInspectorGesture(html: string, onEdit: Edit, onSettle?: Settle) {
  const start = useRef<string | null>(null);
  return {
    edit: (change: (scene: string) => string) => {
      start.current ??= html;
      onEdit(change);
    },
    settle: () => {
      if (start.current !== null) onSettle?.(start.current);
      start.current = null;
    },
  };
}

// x, y, w, h and scale. A lane with keys takes a key at the playhead and shows its value there.
// Each interaction, such as one scrub, is one Undo step.
function Geometry({
  html,
  layer,
  host,
  frame,
  fps,
  onEdit,
  onSettle,
}: {
  html: string;
  layer: SceneLayer;
  /** The stage, for sizes the scene leaves to its classes or content. */
  host: RefObject<HTMLDivElement | null>;
  frame: number;
  fps: number;
  onEdit: Edit;
  onSettle?: Settle;
}) {
  const selector = `#${layer.id}`;
  // Looked up again on each edit: the stage redraws, so an element from this render can be stale.
  const find = () =>
    host.current?.shadowRoot?.getElementById(layer.id) as HTMLElement | null | undefined;
  const shown = find();
  const { edit, settle } = useInspectorGesture(html, onEdit, onSettle);
  const { position, scale, values } = geometry(
    html,
    layer,
    shown ? measure(shown) : undefined,
    frame,
    fps,
  );
  // Only a layer with an embedded picture in its background has a brightness.
  const picture = !!shown && getComputedStyle(shown).backgroundImage.includes('url("data:image');
  const move = (axis: 0 | 1, value: number) =>
    edit((scene) => moveTo(scene, layer, position, axis, value, frame, fps));
  const size = (side: 'width' | 'height', value: number) =>
    edit((scene) => setDecl(scene, selector, side, `${value}px`));
  const rows = [
    ['x', SCENE_CONTROLS.x, values.x, 0, SCENE.width, (v: number) => move(0, v)],
    ['y', SCENE_CONTROLS.y, values.y, 0, SCENE.height, (v: number) => move(1, v)],
    ['w', SCENE_CONTROLS.width, values.w, 40, SCENE.width * 4, (v: number) => size('width', v)],
    ['h', SCENE_CONTROLS.height, values.h, 40, SCENE.height * 4, (v: number) => size('height', v)],
  ] as const;
  return (
    <>
      {rows.map(([label, name, value, min, max, onChange]) => (
        <NumberParam
          key={label}
          label={label}
          name={name}
          value={Math.round(value)}
          min={min}
          max={max}
          step={1}
          onChange={onChange}
          onCommit={settle}
        />
      ))}
      <NumberParam
        label="scale"
        name={SCENE_CONTROLS.scale}
        value={Math.round(scale)}
        min={5}
        max={1000}
        step={1}
        unit="%"
        onChange={(value) => {
          const el = find();
          if (el && pivotLocked(html, layer, el)) {
            toast.error(
              'Scale is animated around another pivot, so it cannot grow from the centre.',
              {
                id: 'scale-pivot',
              },
            );
            return;
          }
          edit((scene) =>
            keyOrDecl(
              el ? centreOrigin(scene, layer, el, fps) : scene,
              layer,
              'scale',
              [value],
              frame,
              fps,
            ),
          );
        }}
        onCommit={settle}
      />
      {picture && (
        <NumberParam
          label="brightness"
          name={SCENE_CONTROLS.brightness}
          value={brightnessOf(getDecl(html, selector, 'filter'), shown)}
          min={0}
          max={200}
          step={1}
          unit="%"
          onChange={(value) => {
            // Without its own filter the layer overrides the chain its classes give it.
            const el = find();
            const inherited = el ? getComputedStyle(el).filter : undefined;
            edit((scene) =>
              setDecl(
                scene,
                selector,
                'filter',
                withBrightness(getDecl(scene, selector, 'filter') ?? inherited, value),
              ),
            );
          }}
          onCommit={settle}
        />
      )}
    </>
  );
}

function Target({
  html,
  layer,
  onEdit,
  host,
  frame,
  fps,
  onSettle,
}: {
  html: string;
  layer: SceneLayer;
  onEdit: Edit;
  host: RefObject<HTMLDivElement | null>;
  frame: number;
  fps: number;
  onSettle?: Settle;
}) {
  const { id } = layer;
  const selector = `#${id}`;
  const text = getText(html, id);
  const font = firstFamily(getDecl(html, selector, 'font-family')) ?? INHERIT;
  const decl = (property: string, value: string) =>
    onEdit((scene) => setDecl(scene, selector, property, value));
  return (
    <Section title="Target">
      <label className="ig-param">
        <span className="ig-param-label">name</span>
        <Input
          className="ig-param-field"
          aria-label={SCENE_CONTROLS.name}
          placeholder={id}
          value={layer.name}
          onValueChange={(name) =>
            onEdit((scene) => setLayerLabel(scene, layer.uid, 'data-layer-name', name))
          }
        />
      </label>
      <label className="ig-param">
        <span className="ig-param-label">clip color</span>
        <Input
          type="color"
          className="ig-param-field"
          aria-label={SCENE_CONTROLS.clipColor}
          title="Timeline clip color"
          value={layer.clipColor}
          onValueChange={(color) =>
            onEdit((scene) => setLayerLabel(scene, layer.uid, 'data-clip-color', color))
          }
        />
      </label>
      <div className="ig-param">
        <span className="ig-param-label">selector</span>
        <code className="ig-param-field">{selector}</code>
      </div>
      {text !== undefined && (
        <label className="ig-param">
          <span className="ig-param-label">text</span>
          <Input
            className="ig-param-field"
            aria-label={SCENE_CONTROLS.text}
            value={text}
            onValueChange={(next) => onEdit((scene) => setText(scene, id, next))}
          />
        </label>
      )}
      <div className="ig-param">
        <span className="ig-param-label">font</span>
        <Choice
          className="ig-param-field"
          label={SCENE_CONTROLS.font}
          value={font}
          options={fontsWith(font)}
          onChange={(value) => decl('font-family', fontStack(value))}
        />
      </div>
      <Geometry
        html={html}
        layer={layer}
        host={host}
        frame={frame}
        fps={fps}
        onEdit={onEdit}
        onSettle={onSettle}
      />
      <Slider
        className="ig-param"
        min={0}
        max={1}
        step={0.01}
        value={getNumber(html, selector, 'opacity', 1)}
        onValueChange={(next) => decl('opacity', String(next))}
      >
        <span className="ig-param-label">opacity</span>
        <SliderControl className="ig-param-field">
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb aria-label={SCENE_CONTROLS.opacity} />
          </SliderTrack>
          <SliderValue />
        </SliderControl>
      </Slider>
      <SceneColour
        key={layer.uid}
        host={host}
        html={html}
        value={getDecl(html, selector, 'color') ?? '#ffffff'}
        onChange={(next) => decl('color', next)}
      />
    </Section>
  );
}

// Timing in frames, as the timeline shows it; the scene file keeps the CSS time that lands on them.
function Parameters({
  html,
  id,
  uid,
  frames,
  fps,
  onEdit,
  onSettle,
}: Layer & { uid: string; frames: number; fps: number; onSettle?: Settle }) {
  const selector = `#${id}`;
  const clip = clipOf(html, id, fps);
  const length = clip ? clip.end - clip.start : 0;
  const timingProperty = 'animation-timing-function';
  const timings = (getDecl(html, selector, timingProperty) ?? 'ease')
    .split(/,(?![^()]*\))/)
    .map((s) => s.trim());
  const easingIndex = clip ? 1 : 0;
  const easing = timings[easingIndex];
  const curve = easing ? readCurve(easing) : undefined;
  const { edit, settle } = useInspectorGesture(html, onEdit, onSettle);
  return (
    <Section title="Parameters">
      <NumberParam
        label="duration"
        name={SCENE_CONTROLS.duration}
        value={toFrames(getNumber(html, selector, 'animation-duration', 0), fps)}
        min={1}
        max={frames - (clip?.start ?? 0)}
        step={1}
        unit="f"
        onChange={(value) =>
          edit((scene) =>
            clip
              ? setClip(scene, id, uid, clip.start, clip.start + value, fps)
              : setDecl(scene, selector, 'animation-duration', frameTime(value, fps)),
          )
        }
        onCommit={settle}
      />
      <NumberParam
        label="delay"
        name={SCENE_CONTROLS.delay}
        value={toFrames(getNumber(html, selector, 'animation-delay', 0), fps)}
        min={0}
        max={frames - length}
        step={1}
        unit="f"
        onChange={(value) =>
          edit((scene) =>
            clip
              ? setClip(scene, id, uid, value, value + length, fps)
              : setDecl(scene, selector, 'animation-delay', frameTime(value, fps)),
          )
        }
        onCommit={settle}
      />
      {easing && (
        <RampCurve
          key={id}
          label="Entrance"
          choiceLabel={SCENE_CONTROLS.easing}
          curve={curve}
          presets={entrancePresets}
          nonCubic={curve ? undefined : easing}
          onChange={(next) => {
            const edited = timings.map((value, i) => (i === easingIndex ? cssEasing(next) : value));
            onEdit((scene) => setDecl(scene, selector, timingProperty, edited.join(', ')));
          }}
        />
      )}
    </Section>
  );
}

/** The selected layer's rule as controls: every change is one declaration written to the scene. */
export function LayerInspector({
  html,
  host,
  selected,
  now,
  frames,
  fps,
  onEdit,
  onKeyEdit,
  onSettle,
}: {
  html: string;
  host: RefObject<HTMLDivElement | null>;
  selected: SceneLayer | undefined;
  now: number;
  /** How many frames the scene runs. */
  frames: number;
  fps: number;
  onEdit: Edit;
  /** Records a completed keyframe edit. */
  onKeyEdit: Edit;
  /** Records one finished Inspector interaction, from the scene it started on, as an Undo step. */
  onSettle?: Settle;
}) {
  if (!selected)
    return <p className="ig-note">Select a layer on the stage or the timeline to edit it.</p>;
  return (
    <>
      <Target
        html={html}
        layer={selected}
        onEdit={onEdit}
        host={host}
        frame={now}
        fps={fps}
        onSettle={onSettle}
      />
      <SceneKeyframes html={html} layer={selected} frame={now} fps={fps} onEdit={onKeyEdit} />
      <Parameters
        key={selected.uid}
        html={html}
        id={selected.id}
        uid={selected.uid}
        frames={frames}
        fps={fps}
        onEdit={onEdit}
        onSettle={onSettle}
      />
      <Section title="CSS">
        <pre className="ig-rule">{getRule(html, `#${selected.id}`) ?? 'No rule yet.'}</pre>
      </Section>
    </>
  );
}

export function ExportControls({
  slide,
  alpha,
  previewing,
  onAlpha,
  progress,
  onExport,
}: {
  slide: Slide;
  alpha: boolean;
  previewing: boolean;
  onAlpha: (alpha: boolean) => void;
  /** 0 to 1 while an export runs, else null. */
  progress: number | null;
  onExport: (alpha: boolean, signal: AbortSignal) => Promise<Blob>;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Section title="Export">
      <label className="ig-param">
        <span className="ig-param-label">alpha</span>
        <Switch
          aria-label={SCENE_CONTROLS.alpha}
          checked={alpha}
          onCheckedChange={onAlpha}
          disabled={progress !== null}
        >
          <SwitchThumb />
        </Switch>
      </label>
      <p className="ig-note">
        {flavour(alpha).name}
        {alpha ? ': the scene background is left out.' : ': the scene keeps its background.'}
      </p>
      <Button
        className="ig-button"
        data-primary=""
        disabled={previewing || progress !== null}
        onClick={() => setOpen(true)}
      >
        {SCENE_CONTROLS.exportMov}
      </Button>
      {open && (
        <SlideExportDialog
          slide={slide}
          alpha={alpha}
          progress={progress}
          onExport={onExport}
          onClose={() => setOpen(false)}
        />
      )}
    </Section>
  );
}

/** The slide's file: download it for a deck, open a downloaded one, or start a new slide. */
export function SlideFiles({
  rate,
  onRate,
  onDownload,
  onOpen,
  onNew,
}: {
  rate: SceneRate;
  onRate: (value: SceneRate) => void;
  /** Absent while no slide is open. May take a moment: the slide's fonts are packed into it. */
  onDownload?: () => Promise<void>;
  /** Adds the chosen slide file as a new slide. */
  onOpen: (file: File) => Promise<void>;
  onNew: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <Section title="Composition">
      <div className="ig-param">
        <span className="ig-param-label">frame rate</span>
        <Choice
          className="ig-param-field"
          label={SCENE_CONTROLS.fps}
          value={rate}
          options={SCENE_RATES.map((value) => ({ value, label: `${value} fps` }))}
          onChange={onRate}
        />
      </div>
      {onDownload && (
        <Button
          className="ig-button"
          onClick={() =>
            void onDownload().catch((error: unknown) => toast.error(errorMessage(error)))
          }
        >
          {SCENE_CONTROLS.download}
        </Button>
      )}
      <input
        ref={picker}
        type="file"
        accept=".html,text/html"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void onOpen(file).catch((error: unknown) => toast.error(errorMessage(error)));
        }}
      />
      <Button className="ig-button" onClick={() => picker.current?.click()}>
        {SCENE_CONTROLS.open}
      </Button>
      <Button className="ig-button" onClick={onNew}>
        {SCENE_CONTROLS.create}
      </Button>
    </Section>
  );
}
