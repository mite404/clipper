import { bindDrag } from '@ui-sdk/core';
import { Button } from '@ui-sdk/react/button';
import { GripHorizontal, MessageSquare, PanelLeftClose, PanelsTopLeft, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { graphicBehavior, SCENE_CONTROLS } from './agent';
import { PanelResizeHandle, usePanelLayout } from './PanelResizeHandle';

export type ChatSlot = {
  host: HTMLDivElement;
  show: () => void;
  open: boolean;
  toggle: () => void;
};

const grips = [
  'top',
  'right',
  'bottom',
  'left',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const;
type Grip = (typeof grips)[number];
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function resizeFrom(panel: HTMLElement, grip: Grip) {
  const box = panel.getBoundingClientRect();
  const style = getComputedStyle(panel);
  const minW = parseFloat(style.minWidth),
    minH = parseFloat(style.minHeight);
  return (dx: number, dy: number) => {
    const left = grip.includes('left') ? clamp(box.left + dx, 8, box.right - minW) : box.left;
    const right = grip.includes('right')
      ? clamp(box.right + dx, box.left + minW, innerWidth - 8)
      : box.right;
    const top = grip.includes('top') ? clamp(box.top + dy, 8, box.bottom - minH) : box.top;
    const bottom = grip.includes('bottom')
      ? clamp(box.bottom + dy, box.top + minH, innerHeight - 8)
      : box.bottom;
    panel.style.setProperty('--chat-x', `${left}px`);
    panel.style.setProperty('--chat-y', `${top}px`);
    panel.style.setProperty('--chat-width', `${right - left}px`);
    panel.style.setProperty('--chat-height', `${bottom - top}px`);
  };
}

function ChatResizeGrips({ panel }: { panel: RefObject<HTMLElement | null> }) {
  const cleanup = useRef<() => void>(undefined);
  useEffect(() => () => cleanup.current?.(), []);
  const start = (event: PointerEvent<HTMLButtonElement>, grip: Grip) => {
    if (!event.isPrimary || event.button !== 0 || cleanup.current) return;
    const el = panel.current!;
    const resize = resizeFrom(el, grip);
    const { clientX, clientY } = event;
    const original = el.style.cssText;
    cleanup.current = bindDrag(event.currentTarget, event.nativeEvent, {
      cancelOnEscape: true,
      onMove: ({ x, y }) => resize(x - clientX, y - clientY),
      onEnd: (_, canceled) => {
        if (canceled) el.style.cssText = original;
        cleanup.current = undefined;
      },
    });
  };
  return grips.map((grip) => (
    <button
      key={grip}
      className="ig-chat-grip"
      data-grip={grip}
      aria-label={`Resize chat ${grip}`}
      aria-description="Use the arrow keys to resize."
      onPointerDown={(event) => start(event, grip)}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 40 : 8;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        if (!dx && !dy) return;
        event.preventDefault();
        resizeFrom(panel.current!, grip)(dx, dy);
      }}
    />
  ));
}

// A drop only docks after the pointer dwells inside the pool. Leaving disarms the drop.
function useChatDock() {
  const pool = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const cleanup = useRef<() => void>(undefined);
  const [docked, setDocked] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => () => cleanup.current?.(), []);

  const drag = (event: PointerEvent<HTMLElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    const el = panel.current!,
      box = el.getBoundingClientRect(),
      style = el.style;
    const offset = [event.clientX - box.left, event.clientY - box.top];
    const saved = [style.getPropertyValue('--chat-x'), style.getPropertyValue('--chat-y')];
    let timer: ReturnType<typeof setTimeout> | undefined,
      armed = false;
    const disarm = () => {
      clearTimeout(timer);
      timer = undefined;
      armed = false;
      setReady(false);
    };
    const inside = (x: number, y: number) => {
      const b = pool.current!.getBoundingClientRect();
      return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
    };
    const stop = bindDrag(event.currentTarget, event.nativeEvent, {
      threshold: 4,
      cancelOnEscape: true,
      onMove: ({ x, y }) => {
        setDocked(false);
        style.setProperty('--chat-x', `${x - offset[0]}px`);
        style.setProperty('--chat-y', `${y - offset[1]}px`);
        if (!inside(x, y)) disarm();
        else
          timer ??= setTimeout(() => {
            armed = true;
            setReady(true);
          }, 350);
      },
      onEnd: (end, canceled) => {
        if (canceled) {
          style.setProperty('--chat-x', saved[0]!);
          style.setProperty('--chat-y', saved[1]!);
          setDocked(docked);
        } else if (armed && end && inside(end.clientX, end.clientY)) setDocked(true);
        disarm();
        cleanup.current = undefined;
      },
    });
    cleanup.current = () => {
      clearTimeout(timer);
      stop();
    };
  };
  return { pool, panel, docked, ready, setDocked, drag };
}

/** The pool and chat keep their contents mounted when one replaces the other. */
export function SceneWorkspace({
  library,
  name,
  children,
}: {
  library: ReactNode;
  name?: string;
  children: (chat: ChatSlot) => ReactNode;
}) {
  const { workspace, handle } = usePanelLayout(true, !name, { initial: 262, min: 156 });
  const { pool, panel, docked, ready, setDocked, drag } = useChatDock();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const show = () => {
    setOpen(true);
    requestAnimationFrame(() => host?.querySelector('textarea')?.focus());
  };
  const hide = () => {
    setOpen(false);
    opener.current?.focus();
  };
  const toggle = () => {
    if (open) setOpen(false);
    else show();
  };
  const visible = !!name && open;
  const [action, DockIcon] = docked
    ? ([SCENE_CONTROLS.floatChat, PanelsTopLeft] as const)
    : ([SCENE_CONTROLS.dockChat, PanelLeftClose] as const);
  return (
    <div ref={workspace} className="infographics" role="region" aria-label="Infographics">
      <div className="ig-rail">
        <div className="ig-rail-title">
          <strong className="ig-name">{name ?? 'Infographics'}</strong>
          {name && (
            <Button
              ref={opener}
              className="ig-chat-toggle"
              aria-label={SCENE_CONTROLS.chat}
              aria-description={graphicBehavior.get(SCENE_CONTROLS.chat)}
              aria-controls="scene-chat"
              aria-expanded={open}
              onClick={toggle}
            >
              <MessageSquare size={14} /> Chat
            </Button>
          )}
        </div>
        <div ref={pool} className="ig-pool-slot">
          <div className="ig-library" hidden={visible && docked}>
            {library}
          </div>
          <aside
            ref={panel}
            id="scene-chat"
            className="ig-chat"
            aria-label="Scene chat"
            hidden={!visible}
            data-docked={docked || undefined}
          >
            <div className="ig-chat-title">
              <span
                onPointerDown={drag}
                title="Drag over Project media, hold, then release to dock"
              >
                <GripHorizontal size={16} /> Scene chat
              </span>
              <Button
                aria-label={action}
                aria-description={graphicBehavior.get(action)}
                title={action}
                onClick={() => setDocked(!docked)}
              >
                <DockIcon size={15} />
              </Button>
              <Button aria-label={SCENE_CONTROLS.closeChat} title="Hide chat" onClick={hide}>
                <X size={16} />
              </Button>
            </div>
            <div ref={setHost} className="ig-chat-body" />
            {visible && !docked && <ChatResizeGrips panel={panel} />}
          </aside>
          {ready && <div className="ig-dock-target">Release to dock chat</div>}
        </div>
      </div>
      {host && children({ host, show, open, toggle })}
      {name && (
        <PanelResizeHandle
          {...handle('timeline')}
          label="Resize slide timeline"
          controls="slide-timeline"
        />
      )}
    </div>
  );
}
