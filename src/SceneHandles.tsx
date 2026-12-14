// Resize handles on the selected layer's solid box, and a drag on the layer itself to move it.
// A drag previews on the live stage and commits once on release, so Undo takes it back in one step.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { toast } from '@ui-sdk/react/toast';
import { SCENE, getDecl, setDecl } from './scene';
import { CLIP, editProperty, propertyTracks, valuesAt } from './scene-keyframes';
import { layerAt, type Layer } from './scene-stage';

/**
 * A layer's geometry in scene pixels before its `scale`, which draws about its transform-origin:
 * `ox`, `oy` as a fraction of the width and height.
 */
export type Box = {
  left: number;
  top: number;
  width: number;
  height: number;
  scale: number;
  ox: number;
  oy: number;
};
type Grip = readonly [number, number]; // → handle position on the box: 0, 0.5 or 1 per axis

const GRIPS = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
} as const satisfies Record<string, Grip>;
const CURSORS = {
  nw: 'nwse',
  n: 'ns',
  ne: 'nesw',
  e: 'ew',
  se: 'nwse',
  s: 'ns',
  sw: 'nesw',
  w: 'ew',
};
const MIN = 40; // scene px; a smaller layer keeps its size as the floor
const PREVIEWED = ['left', 'top', 'width', 'height'] as const;
const round = (v: number) => Math.round(v);
// A text layer's height follows its words, so it has no top or bottom handle.
const isText = (layer: Pick<Layer, 'id'>) => layer.id.startsWith('text-');

// Where a layer's near edge goes when its size becomes `next`, so the edge opposite the dragged
// one stays put on screen. The near edge draws at pos + origin × size × (1 − scale).
const anchored = (
  pos: number,
  size: number,
  scale: number,
  origin: number,
  grip: number,
  next: number,
) =>
  grip
    ? pos + origin * (1 - scale) * (size - next)
    : pos + (size - next) * (origin * (1 - scale) + scale);

// `box` after its `grip` handle moved by `dx`, `dy` scene pixels. A corner with `keep` holds the
// proportion.
function resize(box: Box, [gx, gy]: Grip, dx: number, dy: number, keep: boolean): Box {
  const along = (size: number, grip: number, d: number) =>
    grip === 0.5 ? size : Math.max(Math.min(MIN, size), size + (grip ? d : -d) / box.scale);
  let width = along(box.width, gx, dx),
    height = along(box.height, gy, dy);
  if (keep && gx !== 0.5 && gy !== 0.5) {
    const k = Math.max(width / box.width, height / box.height);
    width = box.width * k;
    height = box.height * k;
  }
  return {
    ...box,
    width,
    height,
    left: gx === 0.5 ? box.left : anchored(box.left, box.width, box.scale, box.ox, gx, width),
    top: gy === 0.5 ? box.top : anchored(box.top, box.height, box.scale, box.oy, gy, height),
  };
}

/** The layer's laid-out geometry at the frame the stage holds. */
export function measure(el: Element): Box {
  const s = getComputedStyle(el);
  const width = parseFloat(s.width),
    height = parseFloat(s.height);
  const [ox = width / 2, oy = height / 2] = s.transformOrigin.split(' ').map(parseFloat);
  // ponytail: a px transform-origin is read as a fraction, so it re-anchors with the new size.
  return {
    left: parseFloat(s.left),
    top: parseFloat(s.top),
    width,
    height,
    scale: s.scale === 'none' ? 1 : parseFloat(s.scale),
    ox: width ? ox / width : 0.5,
    oy: height ? oy / height : 0.5,
  };
}

/** The lane's animated values at `frame`, or undefined while it has no keys. */
export function keyedAt(
  html: string,
  uid: string,
  lane: 'position' | 'scale',
  frame: number,
  fps: number,
) {
  const tracks = propertyTracks(html).get(uid);
  return tracks?.[lane].length
    ? valuesAt(tracks[lane], frame / fps, tracks.curves[lane], [])
    : undefined;
}

/**
 * `scene` with the layer's transform-origin at its centre and its position shifted, every
 * position key included, so the layer stays where it shows on the stage. Scale then grows from
 * the centre. `el` is the layer on the stage at `frame`.
 */
const centred = (scene: string, id: string, el: HTMLElement) => {
  const { ox, oy } = measure(el);
  return getDecl(scene, `#${id}`, 'transform-origin') === 'center' || (ox === 0.5 && oy === 0.5);
};

/**
 * Keyed scale or any CSS animation around another pivot: one position shift cannot keep every
 * frame in place.
 */
export const pivotLocked = (scene: string, layer: Pick<Layer, 'id' | 'uid'>, el: HTMLElement) =>
  !centred(scene, layer.id, el) &&
  (!!propertyTracks(scene).get(layer.uid)?.scale.length ||
    getComputedStyle(el)
      .animationName.split(',')
      .some((name) => !['none', CLIP].includes(name.trim())));

export function centreOrigin(
  scene: string,
  layer: Pick<Layer, 'id' | 'uid'>,
  el: HTMLElement,
  fps: number,
) {
  const selector = `#${layer.id}`;
  if (centred(scene, layer.id, el)) return scene;
  const centre = () => {
    const b = el.getBoundingClientRect();
    return [b.left + b.width / 2, b.top + b.height / 2] as const;
  };
  const [x0, y0] = centre();
  el.style.setProperty('transform-origin', 'center', 'important');
  const [x1, y1] = centre();
  el.style.removeProperty('transform-origin');
  const canvas = (el.getRootNode() as ShadowRoot).host.closest('canvas')!;
  const k = SCENE.width / canvas.getBoundingClientRect().width; // → scene px per CSS px
  const dx = Math.round((x0 - x1) * k * 10) / 10,
    dy = Math.round((y0 - y1) * k * 10) / 10;
  let next = setDecl(scene, selector, 'transform-origin', 'center');
  // One shift fits every frame because nothing animates the transform; pivotLocked refuses that.
  const keys = propertyTracks(next).get(layer.uid)?.position ?? [];
  for (const { time, values } of keys)
    next = editProperty(next, layer.uid, 'position', {
      frame: Math.round(time * fps),
      fps,
      values: [values[0]! + dx, values[1]! + dy],
    });
  if (keys.length) return next;
  const { left, top } = measure(el);
  return setDecl(
    setDecl(next, selector, 'left', `${left + dx}px`),
    selector,
    'top',
    `${top + dy}px`,
  );
}

/** An animated lane takes a keyframe at `frame`, as a recorded move does; a still one its declaration. */
export function keyOrDecl(
  html: string,
  layer: Pick<Layer, 'id' | 'uid'>,
  lane: 'position' | 'scale',
  values: number[],
  frame: number,
  fps: number,
) {
  if (!propertyTracks(html).get(layer.uid)?.[lane].length)
    return lane === 'scale'
      ? setDecl(html, `#${layer.id}`, 'scale', String(Math.round(values[0]! * 10) / 1000))
      : setDecl(
          setDecl(html, `#${layer.id}`, 'left', `${values[0]}px`),
          `#${layer.id}`,
          'top',
          `${values[1]}px`,
        );
  const next = editProperty(html, layer.uid, lane, { frame, fps, values });
  if (next === html) throw new Error('Choose a frame inside the clip.');
  return next;
}

// Writes `after` into the scene where it differs from `before`. Size is always a declaration.
function writeBox(
  html: string,
  layer: Pick<Layer, 'id' | 'uid'>,
  before: Box,
  after: Box,
  frame: number,
  fps: number,
) {
  let next = html;
  for (const side of ['width', 'height'] as const)
    if (round(after[side]) !== round(before[side]))
      next = setDecl(next, `#${layer.id}`, side, `${round(after[side])}px`);
  if (round(after.left) !== round(before.left) || round(after.top) !== round(before.top))
    next = keyOrDecl(next, layer, 'position', [round(after.left), round(after.top)], frame, fps);
  return next;
}

function useMoveCursor(host: RefObject<HTMLDivElement | null>, uid: string | undefined) {
  const selected = useRef(uid);
  const hit = useRef<string | null>(null);
  useLayoutEffect(() => {
    selected.current = uid;
    host.current?.closest('canvas')?.toggleAttribute('data-move-hover', hit.current === uid);
  }, [host, uid]);
  useEffect(() => {
    const c = host.current?.closest('canvas');
    if (!c) return;
    const update = (next: string | null) => {
      hit.current = next;
      c.toggleAttribute('data-move-hover', next === selected.current);
    };
    const move = (event: PointerEvent) => update(layerAt(event, host.current));
    const leave = () => update(null);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerdown', move);
    c.addEventListener('pointerleave', leave);
    return () => {
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerdown', move);
      c.removeEventListener('pointerleave', leave);
      leave();
    };
  }, [host]);
}

/** Eight handles on the selected layer's box (six on text). Shift on a corner keeps the proportion. */
export function SceneHandles({
  host,
  layer,
  html,
  frame,
  fps,
  onPause,
  onCommit,
}: {
  host: RefObject<HTMLDivElement | null>;
  /** The layer to handle; none renders nothing. */
  layer: Layer | undefined;
  html: string;
  frame: number;
  fps: number;
  onPause: () => void;
  onCommit: (next: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const size = useRef<HTMLOutputElement>(null);
  const stop = useRef<(() => void) | null>(null); // → ends the drag in flight
  const uid = layer?.uid;
  useMoveCursor(host, uid);
  const canvas = () =>
    host.current?.closest('canvas') as (HTMLCanvasElement & { requestPaint: () => void }) | null;
  const element = () => (layer && host.current?.shadowRoot?.getElementById(layer.id)) || null;

  const preview = (el: HTMLElement, next: Box | null, label = '') => {
    for (const property of PREVIEWED)
      if (next) el.style.setProperty(property, `${next[property]}px`, 'important');
      else el.style.removeProperty(property);
    if (size.current) {
      size.current.hidden = !next;
      size.current.textContent = label;
    }
    canvas()?.requestPaint();
  };

  // A drag from a handle (`grip`) resizes; one from the layer itself (null) moves it.
  const begin = (e: PointerEvent, grip: Grip | null, target: Element) => {
    const el = element(),
      c = canvas();
    if (!el || !c || !layer || c.closest('.preview-bounds[data-mobile]')) return;
    e.preventDefault();
    e.stopPropagation();
    onPause();
    target.setPointerCapture(e.pointerId);
    const before = measure(el);
    const r = c.getBoundingClientRect();
    const k = SCENE.width / r.width; // → scene px per CSS px
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    // The pointer counts only up to the canvas edge.
    const after = (ev: PointerEvent) => {
      const dx = (clamp(ev.clientX, r.left, r.right) - clamp(e.clientX, r.left, r.right)) * k,
        dy = (clamp(ev.clientY, r.top, r.bottom) - clamp(e.clientY, r.top, r.bottom)) * k;
      return grip
        ? resize(before, grip, dx, dy, ev.shiftKey)
        : { ...before, left: before.left + dx, top: before.top + dy };
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      const b = after(ev);
      preview(
        el,
        b,
        grip
          ? `${round(b.width * b.scale)} × ${round(b.height * b.scale)}`
          : `x ${round(b.left)}  y ${round(b.top)}`,
      );
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      stop.current?.();
      const b = after(ev);
      if (
        ev.type === 'pointercancel' ||
        Math.hypot(b.left - before.left, b.top - before.top) +
          Math.hypot(b.width - before.width, b.height - before.height) <
          2
      )
        return;
      try {
        onCommit(writeBox(html, layer, before, b, frame, fps));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'The layer was not changed.');
      }
    };
    stop.current = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      preview(el, null);
      stop.current = null;
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  };

  // A drag on the selected layer moves it, unless Record move already took the pointer.
  useEffect(() => {
    const c = canvas();
    if (!c || !layer) return;
    const down = (e: PointerEvent) => {
      if (e.button === 0 && !e.defaultPrevented && layerAt(e, host.current) === layer.uid)
        begin(e, null, c);
    };
    c.addEventListener('pointerdown', down);
    return () => c.removeEventListener('pointerdown', down);
  });
  useEffect(() => () => stop.current?.(), [uid]);

  // The handles follow the drawn box every frame, through playback, zoom and live previews.
  useLayoutEffect(() => {
    let raf = 0;
    const place = () => {
      const el = element(),
        panel = canvas()?.parentElement;
      if (box.current)
        box.current.hidden = !el || !panel || getComputedStyle(el).visibility === 'hidden';
      if (el && panel && box.current && !box.current.hidden) {
        const r = el.getBoundingClientRect(),
          p = panel.getBoundingClientRect();
        Object.assign(box.current.style, {
          left: `${r.left - p.left}px`,
          top: `${r.top - p.top}px`,
          width: `${r.width}px`,
          height: `${r.height}px`,
        });
      }
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  });
  if (!layer) return null;
  const text = isText(layer);

  return (
    <div
      className="ig-handles"
      ref={box}
      hidden
      style={{ '--ig-handle': layer.clipColor } as object}
    >
      {Object.entries(GRIPS).map(([name, grip]) =>
        text && grip[0] === 0.5 ? null : (
          <div
            key={name}
            className="ig-handle"
            data-grip={name}
            aria-hidden="true"
            style={{
              left: `${grip[0] * 100}%`,
              top: `${grip[1] * 100}%`,
              cursor: `${CURSORS[name as keyof typeof CURSORS]}-resize`,
            }}
            onPointerDown={(e) =>
              e.button === 0 && begin(e.nativeEvent, text ? [grip[0], 0.5] : grip, e.currentTarget)
            }
          />
        ),
      )}
      <output className="ig-handle-size" ref={size} hidden />
    </div>
  );
}
