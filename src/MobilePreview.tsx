import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Expand, Shrink, Move, Pause, Play } from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import { graphicBehavior, SCENE_CONTROLS } from './agent';
import { FullscreenHint } from './fullscreen';
import './mobile-preview.css';

const phone = matchMedia(
  '(max-width: 620px), (pointer: coarse) and (max-width: 960px) and (max-height: 500px)',
);
const subscribe = (fn: () => void) => {
  phone.addEventListener('change', fn);
  return () => phone.removeEventListener('change', fn);
};
const stops = [
  [1, 1],
  [0, 1],
  [0, 0],
  [1, 0],
  [0.5, 0.5],
] as const;
type Touch = { id: number; x: number; y: number; left: number; top: number; dragged: boolean };
type Tap = { at: number; x: number; y: number };

function isSecondTap(last: Tap | null, event: PointerEvent) {
  return (
    last &&
    event.timeStamp - last.at < 350 &&
    Math.hypot(event.clientX - last.x, event.clientY - last.y) < 26
  );
}

function usePreviewScreen() {
  const [full, setFull] = useState(false);
  const bounds = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = bounds.current!;
    const sync = () => setFull(document.fullscreenElement === panel);
    panel.addEventListener('fullscreenchange', sync);
    return () => panel.removeEventListener('fullscreenchange', sync);
  }, []);
  useEffect(() => {
    if (!full) return;
    // Escape also works when the browser declined native fullscreen.
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) setFull(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [full]);
  const toggle = () => {
    setFull(!full);
    const panel = bounds.current!;
    if (!full) {
      // Embedded browsers can refuse fullscreen; the same panel still fills the page.
      void panel.requestFullscreen?.().catch(() => {});
    } else if (document.fullscreenElement === panel) void document.exitFullscreen();
  };
  return { full, bounds, toggle };
}

function usePreviewGesture(full: boolean, toggle: () => void) {
  const [stop, setStop] = useState(0);
  const drag = useRef<Touch | null>(null);
  const lastTap = useRef<Tap | null>(null);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest('button, input, select'))
      return;
    const box = e.currentTarget.getBoundingClientRect();
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: box.left,
      top: box.top,
      dragged: false,
    };
    if (!full) e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    d.dragged ||= Math.hypot(dx, dy) > 6;
    if (!d.dragged || full) return;
    const tile = e.currentTarget,
      bounds = tile.parentElement!.getBoundingClientRect();
    const x = Math.max(0, Math.min(bounds.width - tile.offsetWidth, d.left + dx - bounds.left));
    const y = Math.max(0, Math.min(bounds.height - tile.offsetHeight, d.top + dy - bounds.top));
    tile.style.transform = `translate(${x}px, ${y}px)`;
    tile.dataset.dragging = '';
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    const tile = e.currentTarget,
      box = tile.getBoundingClientRect(),
      bounds = tile.parentElement!.getBoundingClientRect();
    const tap = lastTap.current;
    lastTap.current = null;
    if (e.type === 'pointerup' && d.dragged && !full) {
      const distances = stops.map(([x, y]) =>
        Math.hypot(
          box.left - bounds.left - x * (bounds.width - box.width),
          box.top - bounds.top - y * (bounds.height - box.height),
        ),
      );
      setStop(distances.indexOf(Math.min(...distances)));
    } else if (e.type === 'pointerup' && !d.dragged) {
      if (isSecondTap(tap, e)) toggle();
      else lastTap.current = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    }
    delete tile.dataset.dragging;
    tile.style.removeProperty('transform');
  }
  return {
    stop,
    next: () => setStop((stop + 1) % stops.length),
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
    },
  };
}

/** Floats the mounted composition on phones. Moving the monitor never changes a frame. */
export function MobilePreview({
  children,
  playing,
  onPlay,
  onFull,
}: {
  children: ReactNode;
  playing: boolean;
  onPlay: () => void;
  /** Told whether the phone's full-screen panel is up, so the stage can draw the composition alone. */
  onFull: (full: boolean) => void;
}) {
  const mobile = useSyncExternalStore(subscribe, () => phone.matches);
  const { full, bounds, toggle } = usePreviewScreen();
  const { stop, next, handlers } = usePreviewGesture(full, toggle);
  const shown = mobile && full;
  useEffect(() => onFull(shown), [onFull, shown]);
  const label = full ? SCENE_CONTROLS.floatPreview : SCENE_CONTROLS.expandPreview;
  const transport = playing ? SCENE_CONTROLS.pausePreview : SCENE_CONTROLS.playPreview;
  return (
    <div
      ref={bounds}
      className="preview-bounds"
      data-mobile={mobile || undefined}
      data-full={shown ? '' : undefined}
    >
      <FullscreenHint show={shown} />
      <div
        className="preview-tile"
        style={{ '--snap-x': stops[stop][0], '--snap-y': stops[stop][1] } as CSSProperties}
        {...(mobile && handlers)}
      >
        {children}
        {mobile && (
          <div className="preview-tools">
            {full ? (
              <Button
                aria-label={transport}
                aria-description={graphicBehavior.get(transport)}
                onClick={onPlay}
              >
                {playing ? <Pause /> : <Play />}
              </Button>
            ) : (
              <Button
                aria-label={SCENE_CONTROLS.movePreview}
                aria-description={graphicBehavior.get(SCENE_CONTROLS.movePreview)}
                onClick={next}
              >
                <Move />
              </Button>
            )}
            <Button
              aria-label={label}
              aria-description={graphicBehavior.get(label)}
              onClick={toggle}
            >
              {full ? <Shrink /> : <Expand />}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
