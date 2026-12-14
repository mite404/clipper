import { useState, type PointerEvent } from 'react';
import { Timer } from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import { type Property } from './scene-keyframes';
const letters = { position: 'P', scale: 'S', opacity: 'T', reveal: 'R' };
const mac = /Mac/.test(navigator.platform);

/** Adds a key to the selected layer using the After Effects key chord. */
export function runPropertyKey(
  event: KeyboardEvent,
  add: (property: keyof typeof letters) => void,
) {
  if (!event.altKey || event.shiftKey === mac || event.ctrlKey || event.metaKey || event.repeat)
    return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('textarea,input,[contenteditable=true],[role=dialog]')
  )
    return;
  const property = (Object.keys(letters) as (keyof typeof letters)[]).find(
    (key) => event.code === `Key${letters[key]}`,
  );
  if (!property) return;
  event.preventDefault();
  add(property);
}

/** Adds the current lane value without replacing or removing a key. */
export function PropertyWatch({
  id,
  property,
  name,
  keyed,
  outside,
  add,
}: {
  id: string;
  property: Property;
  name: string;
  keyed: boolean;
  outside: boolean;
  add: () => void;
}) {
  return (
    <div className="ig-property-name">
      <Button
        aria-label={`Key ${id} ${name}`}
        aria-pressed={keyed}
        disabled={keyed || outside}
        title={
          keyed
            ? `${name} keyframe already at playhead`
            : `Add ${name} keyframe${property in letters ? ` · ${mac ? 'Option' : 'Alt+Shift'}+${letters[property as keyof typeof letters]}` : ''}`
        }
        onClick={add}
      >
        <Timer size={13} />
      </Button>
      {name}
    </div>
  );
}

/** A click seeks; a horizontal drag changes one key's time on release. */
export function PropertyLane({
  name,
  id,
  keys,
  frames,
  fps,
  current,
  seek,
  move,
  remove,
}: {
  name: string;
  id: string;
  keys: readonly { time: number; values: number[] }[];
  frames: number;
  fps: number;
  current: number | null;
  seek: (frame: number) => void;
  move: (from: number, to: number, values: number[]) => void;
  remove: (frame: number) => void;
}) {
  const [drag, setDrag] = useState<{ from: number; at: number; x: number } | null>(null);
  const destination = (event: PointerEvent<HTMLButtonElement>, from: number) => {
    const width = event.currentTarget.parentElement!.getBoundingClientRect().width;
    return Math.min(
      frames - 1,
      Math.max(0, from + Math.round(((event.clientX - drag!.x) * frames) / width)),
    );
  };
  return (
    <div className="ig-track ig-property-lane" role="group" aria-label={`${id} ${name} keyframes`}>
      {keys.map(({ time, values }) => {
        const frame = Math.round(time * fps);
        const label = `Seek ${id} ${name} keyframe at frame ${frame}`;
        const dragging = drag?.from === frame;
        const at = dragging ? drag.at : frame;
        return (
          <Button
            key={time}
            className="ig-keyframe-marker"
            aria-label={label}
            title={`${label}; drag to retime, Delete or Backspace to remove`}
            aria-current={current === frame ? 'time' : undefined}
            style={{ left: `${(100 * at) / frames}%` }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ from: frame, at: frame, x: event.clientX });
            }}
            onPointerMove={(event) => {
              if (dragging) setDrag({ ...drag, at: destination(event, frame) });
            }}
            onLostPointerCapture={() => setDrag(null)}
            onPointerUp={(event) => {
              if (!dragging) return;
              const to = destination(event, frame);
              if (to === frame || keys.some((k) => Math.round(k.time * fps) === to)) return;
              move(frame, to, values);
              seek(to);
            }}
            onClick={() => seek(frame)}
            onKeyDown={(event) => {
              if (event.key !== 'Delete' && event.key !== 'Backspace') return;
              event.preventDefault();
              event.stopPropagation();
              if (event.repeat) return;
              event.currentTarget.closest<HTMLElement>('.ig-timeline-scroll')?.focus();
              remove(frame);
            }}
          >
            <span aria-hidden="true">◆</span>
          </Button>
        );
      })}
    </div>
  );
}
