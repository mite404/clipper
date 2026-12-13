import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@ui-sdk/react/button';
import { MessageSquare, MousePointer2, SquareDashed } from 'lucide-react';
import { graphicBehavior } from './agent';

type Props = {
  host: RefObject<HTMLDivElement | null>;
  active: boolean;
  onActive: (active: boolean) => void;
  onAttach: (element: Element) => void;
  chatOpen: boolean;
  onToggleChat: () => void;
  /** Whether the selected layer's bounding box is drawn over the preview. */
  boxes: boolean;
  onBoxes: (shown: boolean) => void;
};

const layer = '[data-layer-id]';
const nameOf = (el: Element) =>
  el.getAttribute('data-layer-name') || el.textContent?.trim().slice(0, 40) || el.id;

function nearTarget(target: Element, e: PointerEvent) {
  const b = target.getBoundingClientRect();
  return (
    e.clientX >= b.left - 6 &&
    e.clientX <= b.right + 6 &&
    e.clientY >= b.top - 6 &&
    e.clientY <= b.bottom + 6
  );
}

function navigate(root: ShadowRoot, current: Element | null, key: string) {
  if (!current) return root.querySelector(layer);
  if (key === 'ArrowUp') return current.parentElement?.closest(layer) ?? current;
  if (key === 'ArrowDown') return current.querySelector(layer) ?? current;
  const parent = current.parentElement?.closest(layer);
  const siblings = Array.from((parent ?? root).querySelectorAll(layer)).filter(
    (el) => el.parentElement?.closest(layer) === parent,
  );
  const i = siblings.indexOf(current) + (key === 'ArrowLeft' ? -1 : 1);
  return siblings[(i + siblings.length) % siblings.length] ?? current;
}

function PickOverlay({
  target,
  picked,
  box,
  bar,
  close,
  onAttach,
}: {
  target: Element | null;
  picked: boolean;
  box: RefObject<HTMLDivElement | null>;
  bar: RefObject<HTMLDivElement | null>;
  close: () => void;
  onAttach: Props['onAttach'];
}) {
  return (
    <>
      {target && (
        <div className="ig-target" ref={box} data-picked={picked}>
          <span>{`${target.localName} · ${nameOf(target)}`}</span>
        </div>
      )}
      {picked && target && (
        <div className="ig-pick-actions" ref={bar}>
          <span>{nameOf(target)}</span>
          <Button
            onClick={() => {
              close();
              onAttach(target);
            }}
          >
            Add to prompt
          </Button>
          <Button onClick={close}>Cancel</Button>
        </div>
      )}
      {!picked && (
        <span className="ig-pick-hint" aria-live="polite">
          {target ? nameOf(target) : 'Pick a layer'} · Arrows to navigate · Enter to pick · Esc
        </span>
      )}
    </>
  );
}

function followTarget(
  target: Element,
  outline: HTMLElement,
  panel: HTMLElement,
  actions: HTMLElement | null,
) {
  let raf = 0;
  const place = () => {
    const r = target.getBoundingClientRect(),
      p = panel.getBoundingClientRect();
    Object.assign(outline.style, {
      left: `${r.left - p.left}px`,
      top: `${r.top - p.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      borderRadius: getComputedStyle(target).borderRadius,
    });
    if (actions)
      Object.assign(actions.style, {
        left: `${Math.max(4, Math.min(r.left - p.left, p.width - actions.offsetWidth - 4))}px`,
        top: `${Math.max(4, Math.min(r.bottom - p.top + 6, p.height - actions.offsetHeight - 4))}px`,
      });
    raf = requestAnimationFrame(place);
  };
  place();
  return () => cancelAnimationFrame(raf);
}

/** Design Workshop's opt-in reference picker, operating on scene layers instead of page elements. */
export function ScenePicker({
  host,
  active,
  onActive,
  onAttach,
  chatOpen,
  onToggleChat,
  boxes,
  onBoxes,
}: Props) {
  const [target, aim] = useState<Element | null>(null);
  const [picked, stage] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    onActive(false);
    button.current?.focus();
  };

  useLayoutEffect(() => {
    if (!active || !target || !box.current) return;
    return followTarget(target, box.current, dock.current!.parentElement!, bar.current);
  }, [active, target, picked]);

  useEffect(() => {
    if (!active) return;
    const panel = dock.current!.parentElement!;
    const hit = (event: MouseEvent) =>
      event.composedPath().find((n): n is Element => n instanceof Element && n.matches(layer)) ??
      null;
    const move = (e: PointerEvent) => {
      if (picked) return;
      const next = hit(e);
      if (target && !target.contains(next) && nearTarget(target, e)) return;
      aim(next);
    };
    const pick = (e: MouseEvent) => {
      if (!e.composedPath().some((n) => n instanceof HTMLCanvasElement)) return;
      e.preventDefault();
      e.stopPropagation();
      const el = target?.isConnected ? target : hit(e);
      if (el) {
        box.current?.getAnimations().forEach((animation) => animation.cancel());
        aim(el);
        stage(true);
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onActive(false);
        button.current?.focus();
        return;
      }
      if (picked || document.activeElement !== button.current) return;
      if (e.key === 'Enter' && target) {
        e.preventDefault();
        stage(true);
        return;
      }
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      aim(navigate(host.current!.shadowRoot!, target, e.key));
    };
    const leave = () => {
      if (!picked) aim(null);
    };
    panel.addEventListener('pointermove', move);
    panel.addEventListener('pointerleave', leave);
    panel.addEventListener('click', pick, true);
    document.addEventListener('keydown', key, true);
    return () => {
      panel.removeEventListener('pointermove', move);
      panel.removeEventListener('pointerleave', leave);
      panel.removeEventListener('click', pick, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [active, host, onActive, picked, target]);

  useEffect(() => {
    if (picked) bar.current?.querySelector('button')?.focus();
  }, [picked]);
  return (
    <>
      {active && (
        <PickOverlay
          target={target}
          picked={picked}
          box={box}
          bar={bar}
          close={close}
          onAttach={onAttach}
        />
      )}
      <div className="ig-pick-dock" ref={dock}>
        <Button
          ref={button}
          aria-label="Pick element"
          aria-description={graphicBehavior.get('Pick element')}
          title="Pick element"
          aria-pressed={active}
          onClick={() => {
            aim(null);
            stage(false);
            onActive(!active);
          }}
        >
          <MousePointer2 size={17} />
        </Button>
        <Button
          aria-label="Show bounding boxes"
          title="Toggle bounding boxes"
          aria-pressed={boxes}
          onClick={() => onBoxes(!boxes)}
        >
          <SquareDashed size={17} />
        </Button>
        <Button
          aria-label="Toggle scene prompt"
          aria-controls="scene-chat"
          aria-expanded={chatOpen}
          title="Toggle scene chat"
          onClick={() => {
            onActive(false);
            onToggleChat();
          }}
        >
          <MessageSquare size={17} />
        </Button>
      </div>
    </>
  );
}
