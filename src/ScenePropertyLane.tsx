import { useState, type PointerEvent } from 'react';
import { Timer } from 'lucide-react';
import { Button } from '@ui-sdk/react/button';
import { type Property } from './scene-keyframes';
const letters = { position: 'P', scale: 'S', opacity: 'T', reveal: 'R' };
const mac = /Mac/.test(navigator.platform);

/** Applies the After Effects key chord to the selected layer's inspector draft. */
export function runPropertyKey(event: KeyboardEvent) {
  if (!event.altKey || event.shiftKey === mac || event.ctrlKey || event.metaKey || event.repeat)
    return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest('textarea,input,[contenteditable=true],[role=dialog]') &&
    !target.closest('.ig-keyframes')
  )
    return;
  const entry = Object.entries(letters).find(([, letter]) => event.code === `Key${letter}`);
  const form = entry && document.getElementById(`key-${entry[0]}`);
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  form.requestSubmit();
}

/** Submits the property's current draft, including from another expanded layer. */
export function PropertyWatch({
  id,
  property,
  name,
  keyed,
  select,
}: {
  id: string;
  property: Property;
  name: string;
  keyed: boolean;
  select: () => void;
}) {
  return (
    <div className="ig-property-name">
      <Button
        type="submit"
        form={`key-${property}`}
        aria-label={`Key ${id} ${name}`}
        aria-pressed={keyed}
        title={`${keyed ? 'Remove' : 'Add'} ${name} keyframe${property in letters ? ` · ${mac ? 'Option' : 'Alt+Shift'}+${letters[property as keyof typeof letters]}` : ''}`}
        onClick={select}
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
}: {
  name: string;
  id: string;
  keys: readonly { time: number; values: number[] }[];
  frames: number;
  fps: number;
  current: number | null;
  seek: (frame: number) => void;
  move: (from: number, to: number, values: number[]) => void;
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
            title={`${label}; drag to retime`}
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
          >
            <span aria-hidden="true">◆</span>
          </Button>
        );
      })}
    </div>
  );
}
