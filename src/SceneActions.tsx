import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@ui-sdk/react/button';
import { graphicBehavior, SCENE_CONTROLS } from './agent';
import { Choice } from './components';
import { SCENE } from './scene';
import { clipOf, editProperty, propertyTracks, valuesAt } from './scene-keyframes';
import { layerAt, type Layer } from './scene-stage';

type Props = {
  html: string;
  source: Layer;
  layers: Layer[];
  host: RefObject<HTMLDivElement | null>;
  frame: number;
  frames: number;
  fps: number;
  onTime: (n: number) => void;
  onCommit: (next: string) => void;
  onPause: () => void;
};

// Both endpoints are measured at the author's frame, in the coordinate system used by the export.
function sceneBox(el: Element, canvas: HTMLCanvasElement) {
  const b = el.getBoundingClientRect(),
    c = canvas.getBoundingClientRect(),
    scale = SCENE.width / c.width;
  return {
    x: (b.left + b.width / 2 - c.left) * scale,
    y: (b.top + b.height / 2 - c.top) * scale,
  };
}

function guideCurve(a: DOMRect, b: DOMRect, panel: DOMRect) {
  const x = a.x + a.width / 2 - panel.x,
    y = a.y + a.height / 2 - panel.y;
  const dx = b.x + b.width / 2 - panel.x - x,
    dy = b.y + b.height / 2 - panel.y - y;
  const edge = (r: DOMRect) =>
    Math.min(
      dx ? r.width / 2 / Math.abs(dx) : Infinity,
      dy ? r.height / 2 / Math.abs(dy) : Infinity,
      0.5,
    );
  const start = edge(a),
    end = 1 - edge(b);
  const x1 = x + dx * start,
    y1 = y + dy * start,
    x2 = x + dx * end,
    y2 = y + dy * end;
  return `M${x1} ${y1} Q${(x1 + x2) / 2 + (y2 - y1) * 0.24} ${(y1 + y2) / 2 - (x2 - x1) * 0.24} ${x2} ${y2}`;
}

function Guide({ host, from, to }: { host: HTMLDivElement; from: string; to: string }) {
  const path = useRef<SVGPathElement>(null);
  const panel = host.closest('canvas')!.parentElement!;
  useLayoutEffect(() => {
    let raf: number;
    const place = () => {
      const a = host.shadowRoot?.getElementById(from),
        b = host.shadowRoot?.getElementById(to);
      const d =
        a && b
          ? guideCurve(
              a.getBoundingClientRect(),
              b.getBoundingClientRect(),
              panel.getBoundingClientRect(),
            )
          : '';
      if (path.current?.getAttribute('d') !== d) path.current?.setAttribute('d', d);
      raf = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(raf);
  }, [host, panel, from, to]);
  return createPortal(
    <svg className="ig-guide" aria-hidden="true">
      <path ref={path} />
    </svg>,
    panel,
  );
}

function movement(html: string, el: Element, dx: number, dy: number, arrival: number, fps: number) {
  const uid = el.getAttribute('data-layer-id')!;
  const style = getComputedStyle(el);
  const x = parseFloat(style.left),
    y = parseFloat(style.top);
  if (!Number.isFinite(x + y)) throw new Error('Movement needs a positioned layer.');
  const clip = clipOf(html, el.id, fps);
  if (clip && (arrival < clip.start || arrival >= clip.end))
    throw new Error('Choose a landing frame inside the clip.');
  const start = Math.max(clip?.start ?? 0, arrival - Math.round(fps));
  const track = propertyTracks(html).get(uid);
  const hasDeparture = track?.position.some(({ time }) => {
    const frame = Math.round(time * fps);
    return frame >= start && frame < arrival;
  });
  const next = hasDeparture
    ? html
    : editProperty(html, uid, 'position', {
        frame: start,
        fps,
        values: track
          ? valuesAt(track.position, start / fps, track.curves.position, [x, y])
          : [x, y],
      });
  return editProperty(next, uid, 'position', {
    frame: arrival,
    fps,
    values: [Math.round(x + dx), Math.round(y + dy)],
  });
}

function Destination({
  layers,
  onPick,
  confirm,
  disabled,
}: {
  layers: Layer[];
  onPick: (uid: string) => void;
  confirm: string;
  disabled: boolean;
}) {
  const [destination, setDestination] = useState('');
  return (
    <>
      <Choice
        className="ig-param-field"
        label={SCENE_CONTROLS.destination}
        value={destination}
        options={[
          { value: '', label: 'Choose destination' },
          ...layers.map((l) => ({ value: l.uid, label: l.name || l.id })),
        ]}
        onChange={setDestination}
      />
      <Button
        className="ig-button"
        disabled={disabled || !destination}
        onClick={() => onPick(destination)}
      >
        {confirm}
      </Button>
    </>
  );
}

// The stage's canvas, unless the composition is on show (desktop fullscreen or a phone's full-screen
// panel): an armed mode then waits, unheard, for the way back.
const editableCanvas = (host: RefObject<HTMLDivElement | null>) => {
  const canvas = host.current?.closest('canvas');
  return canvas?.closest(':fullscreen, [data-full]') ? null : canvas;
};

/** Direct edits between named layers, with the same destinations available without pointing. */
export function SceneActions({
  html,
  source,
  layers,
  host,
  frame,
  frames,
  fps,
  onTime,
  onCommit,
  onPause,
}: Props) {
  const [mode, setMode] = useState<'connect' | 'move' | null>(null);
  const [guide, setGuide] = useState<{ host: HTMLDivElement; to: string } | null>(null);
  const [note, setNote] = useState('');
  const moving = mode === 'move';
  const command =
    mode &&
    {
      move: {
        hint: 'Drag to a landing spot or choose a destination. The move adds Position keys and keeps the entrance timing.',
        confirm: SCENE_CONTROLS.land,
      },
      connect: {
        hint: 'Choose another layer for an editor-only guide.',
        confirm: SCENE_CONTROLS.connectLayers,
      },
    }[mode];
  const start = (next: 'move' | 'connect') => {
    onPause();
    setMode(next);
    setNote('');
    setGuide(null);
  };
  const others = layers.filter((l) => l.uid !== source.uid);
  const pick = (uid: string) => {
    const root = host.current?.shadowRoot,
      canvas = host.current?.closest('canvas');
    const a = root?.getElementById(source.id),
      b = root?.querySelector(`[data-layer-id="${CSS.escape(uid)}"]`);
    if (!a || !b || !canvas || a === b) return;
    if (mode === 'connect') {
      setGuide({ host: host.current!, to: b.id });
      setNote('Guide only. Select another layer to clear it.');
      setMode(null);
      return;
    }
    try {
      const from = sceneBox(a, canvas),
        to = sceneBox(b, canvas);
      onCommit(movement(html, a, to.x - from.x, to.y - from.y, frame, fps));
      setNote(`Move lands on frame ${frame}.`);
      setMode(null);
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'Could not connect layers.');
    }
  };
  useEffect(() => {
    if (!mode) return;
    const canvas = editableCanvas(host);
    if (!canvas) return;
    const stage = canvas.parentElement!;
    stage.dataset.acting = mode; // → hides the resize handles, so this mode gets the whole gesture
    const el = host.current?.shadowRoot?.getElementById(source.id);
    let drag: { x: number; y: number; pointer: number; ghost: HTMLElement } | null = null;
    const down = (e: PointerEvent) => {
      if (
        mode !== 'move' ||
        e.button !== 0 ||
        !el ||
        layerAt(e, host.current) !== source.uid ||
        frame < 1
      )
        return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const b = el.getBoundingClientRect(),
        p = canvas.parentElement!.getBoundingClientRect();
      const ghost = document.createElement('div');
      ghost.className = 'ig-target';
      Object.assign(ghost.style, {
        left: `${b.left - p.left}px`,
        top: `${b.top - p.top}px`,
        width: `${b.width}px`,
        height: `${b.height}px`,
      });
      canvas.parentElement!.append(ghost);
      drag = { x: e.clientX, y: e.clientY, pointer: e.pointerId, ghost };
    };
    const move = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.pointer)
        drag.ghost.style.transform = `translate(${e.clientX - drag.x}px,${e.clientY - drag.y}px)`;
    };
    const clear = () => {
      if (!drag) return;
      drag.ghost.remove();
      if (canvas.hasPointerCapture(drag.pointer)) canvas.releasePointerCapture(drag.pointer);
      drag = null;
    };
    const up = (e: PointerEvent) => {
      if (!drag || !el || e.pointerId !== drag.pointer) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y,
        scale = SCENE.width / canvas.getBoundingClientRect().width;
      clear();
      if (Math.hypot(dx, dy) < 3) return;
      try {
        onCommit(movement(html, el, dx * scale, dy * scale, frame, fps));
        setMode(null);
        setNote(`Move lands on frame ${frame}.`);
      } catch (error) {
        setNote(String(error));
      }
    };
    const click = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const uid = layerAt(e, host.current);
      if (uid && mode === 'connect') pick(uid);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMode(null);
    };
    canvas.addEventListener('pointerdown', down, true);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', clear);
    canvas.addEventListener('click', click, true);
    document.addEventListener('keydown', escape);
    return () => {
      clear();
      delete stage.dataset.acting;
      canvas.removeEventListener('pointerdown', down, true);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', clear);
      canvas.removeEventListener('click', click, true);
      document.removeEventListener('keydown', escape);
    };
  });
  return (
    <section className="ig-section ig-actions" aria-label="Layer actions">
      <h3>Layer actions</h3>
      {guide && <Guide {...guide} from={source.id} />}
      {!command ? (
        <div className="ig-action-row">
          <Button
            className="ig-button"
            aria-description={graphicBehavior.get(SCENE_CONTROLS.connect)}
            onClick={() => start('connect')}
          >
            {SCENE_CONTROLS.connect}
          </Button>
          <Button
            className="ig-button"
            aria-description={graphicBehavior.get(SCENE_CONTROLS.recordMove)}
            onClick={() => start('move')}
          >
            {SCENE_CONTROLS.recordMove}
          </Button>
        </div>
      ) : (
        <>
          <p className="ig-note">{command.hint}</p>
          {moving && (
            <label className="ig-param">
              Arrival frame
              <input
                aria-label="Arrival frame"
                className="ig-param-field"
                type="number"
                min="1"
                max={frames - 1}
                value={frame}
                onChange={(e) => onTime(Math.min(frames - 1, Math.max(1, Number(e.target.value))))}
              />
            </label>
          )}
          <Destination
            layers={others}
            confirm={command.confirm}
            disabled={moving && frame < 1}
            onPick={pick}
          />
          <Button className="ig-button" onClick={() => setMode(null)}>
            {SCENE_CONTROLS.cancelAction}
          </Button>
        </>
      )}
      <p className="ig-note" hidden={!note} role="status">
        {note}
      </p>
    </section>
  );
}
