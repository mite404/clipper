// The Infographics timeline: one row per layer, its animation a bar on a shared frame ruler, the
// composition's frame grid. A bar is the layer's animation-delay and
// animation-duration, so moving it is a text edit of the scene.
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ChevronRight, Pause, Play, ZoomIn, ZoomOut } from 'lucide-react';
import { flushSync } from 'react-dom';
import { Button } from '@ui-sdk/react/button';
import { Listbox, ListboxItem } from '@ui-sdk/react/listbox';
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
} from '@ui-sdk/react/slider';
import { Toggle } from '@ui-sdk/react/toggle';
import { SCENE_CONTROLS, timingLabel } from './agent';
import { getTiming } from './scene';
import { propertiesFor, propertyTracks, editProperty, setClip, laneName } from './scene-keyframes';
import { PropertyLane, PropertyWatch, runPropertyKey } from './ScenePropertyLane';
import type { Layer } from './scene-stage';
import { runTimelineZoomKey, TimelineScale, useTimelineScale } from './Timeline';
import { clock, rulerMarks, timecode } from './timeline-model';

type Edit = (change: (html: string) => string) => void;
type Window = { start: number; end: number };

// Dragging a bar's body moves its whole window; its ends are the slider's own thumbs.
function dragWindow(
  event: ReactPointerEvent<HTMLElement>,
  { start, end }: Window,
  frames: number,
  onWindow: (start: number, end: number) => void,
) {
  const grip = event.currentTarget;
  const perPixel = frames / (grip.parentElement?.clientWidth || 1); // → frames per CSS pixel
  const from = event.clientX;
  const move = (moved: PointerEvent) => {
    const shifted = Math.round(start + (moved.clientX - from) * perPixel);
    const next = Math.min(frames - (end - start), Math.max(0, shifted));
    onWindow(next, next + end - start);
  };
  grip.setPointerCapture(event.pointerId);
  grip.addEventListener('pointermove', move);
  grip.addEventListener('lostpointercapture', () => grip.removeEventListener('pointermove', move), {
    once: true,
  });
}

function Bar({
  layer,
  window,
  frames,
  onWindow,
}: {
  layer: Layer;
  /** The layer's animation, in frames. */
  window: Window;
  frames: number;
  onWindow: (start: number, end: number) => void;
}) {
  const end = Math.min(window.end, frames);
  const place = {
    left: `${(window.start / frames) * 100}%`,
    width: `${((end - window.start) / frames) * 100}%`,
  };
  return (
    <>
      <Slider
        className="ig-bar"
        aria-label={timingLabel(layer.id)}
        min={0}
        max={frames}
        step={1}
        minStepsBetweenThumbs={1}
        value={[window.start, end]}
        onValueChange={(next) => {
          const [from = window.start, to = end] = [next].flat();
          onWindow(from, to);
        }}
      >
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb index={0} aria-label={`${layer.id} start`} />
            <SliderThumb index={1} aria-label={`${layer.id} end`} />
          </SliderTrack>
        </SliderControl>
      </Slider>
      <span
        className="ig-bar-grip"
        aria-hidden="true"
        style={place}
        onPointerDown={(event) => dragWindow(event, { ...window, end }, frames, onWindow)}
      >
        {layer.name || layer.id}
      </span>
    </>
  );
}

// Whole-second marks omit the frame field; intermediate marks count frames within that second.
function Ruler({ frames, nominal, marks }: { frames: number; nominal: 24 | 30; marks: number[] }) {
  return (
    <div>
      <span className="ig-duration">
        Composition duration: {frames} frames · {timecode(frames, nominal)}
      </span>
      {marks.map((frame) => {
        const elapsed = clock(frame, nominal);
        const seconds = frames < 60 * nominal ? `${elapsed.slice(-2)}s` : elapsed;
        const remainder = frame % nominal;
        return (
          <span
            key={frame}
            className="ig-tick"
            title={`Frame ${frame}`}
            data-end={frame === frames || undefined}
            style={{ left: `${(frame / frames) * 100}%` }}
          >
            {remainder ? `${seconds} ${String(remainder).padStart(2, '0')}f` : seconds}
          </span>
        );
      })}
    </div>
  );
}

/** The timeline: transport, the scene clock on a frame ruler, and a bar for every layer. */
export function SceneTimeline({
  html,
  layers,
  selected,
  frames,
  fps,
  now,
  playing,
  onSelect,
  onPlaying,
  onTime,
  onEdit,
}: {
  html: string;
  layers: Layer[];
  selected: string | null;
  /** How many frames the scene runs. */
  frames: number;
  fps: number;
  /** The frame the scene clock is on. */
  now: number;
  playing: boolean;
  onSelect: (id: string | null) => void;
  onPlaying: (playing: boolean) => void;
  onTime: (frame: number) => void;
  onEdit: Edit;
}) {
  const nominal = fps === 30 ? 30 : 24;
  const seconds = frames / nominal;
  const display = useTimelineScale(seconds, nominal, 'fit');
  const { scale, zoom, viewport, label, playhead, visible, minScale, maxScale } = display;
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    runPropertyKey(event);
    runTimelineZoomKey(event, zoom);
  });
  useEffect(() => {
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const tracks = useMemo(() => propertyTracks(html), [html]);
  const toggle = (uid: string) => {
    onSelect(uid);
    setExpanded((previous) => {
      const next = new Set(previous);
      if (!next.delete(uid)) next.add(uid);
      return next;
    });
  };
  const grid = (
    <div
      className="ig-timeline-scroll"
      role="region"
      aria-label="Scrollable slide timeline"
      tabIndex={0}
      ref={viewport}
      style={
        { '--ig-now': now / frames, '--ig-track-width': `${seconds * scale}px` } as CSSProperties
      }
    >
      <div className="ig-transport" ref={label}>
        <Toggle
          className="ig-play"
          aria-label={SCENE_CONTROLS.play}
          pressed={playing}
          onPressedChange={onPlaying}
        >
          {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
        </Toggle>
        <output>
          {now} <i>f</i>
        </output>
        <span className="ig-timecode">{timecode(now, nominal)}</span>
        <Button
          aria-label={SCENE_CONTROLS.zoomOut}
          disabled={scale === minScale}
          onClick={() => zoom(-1)}
        >
          <ZoomOut size={14} />
        </Button>
        <Button
          aria-label={SCENE_CONTROLS.zoomIn}
          disabled={scale === maxScale}
          onClick={() => zoom(1)}
        >
          <ZoomIn size={14} />
        </Button>
      </div>
      <div className="ig-ruler">
        <Ruler
          frames={frames}
          nominal={nominal}
          marks={rulerMarks(frames, scale, visible, nominal)}
        />
        <Slider
          className="ig-clock"
          min={0}
          max={frames}
          step={1}
          value={now}
          onValueChange={(next) => {
            onPlaying(false);
            onTime(Number(next));
          }}
        >
          <SliderControl>
            <SliderTrack>
              <SliderThumb aria-label={SCENE_CONTROLS.time} />
            </SliderTrack>
          </SliderControl>
        </Slider>
      </div>
      <div className="ig-gutter">
        <Listbox
          className="ig-layers"
          aria-label={SCENE_CONTROLS.layers}
          value={selected}
          onValueChange={(next) => onSelect(typeof next === 'string' ? next : null)}
        >
          {layers.map((layer) => (
            <ListboxItem
              key={layer.uid}
              value={layer.uid}
              style={
                {
                  borderInlineStartColor: layer.clipColor,
                  '--ig-lanes': propertiesFor(layer.id, tracks.get(layer.uid)).length,
                } as CSSProperties
              }
              data-open={expanded.has(layer.uid) || undefined}
            >
              <code>{layer.name || layer.id}</code> {layer.preview}
            </ListboxItem>
          ))}
        </Listbox>
        <div className="ig-disclosures">
          {layers.map((layer) => (
            <div key={layer.uid}>
              <Button
                aria-label={`Toggle ${layer.id} properties`}
                aria-expanded={expanded.has(layer.uid)}
                aria-description="Show or hide the property keyframe lanes for this layer."
                title={`Animated properties for ${layer.name || layer.id}`}
                onClick={() => toggle(layer.uid)}
              >
                <ChevronRight size={13} />
              </Button>
              {expanded.has(layer.uid) &&
                propertiesFor(layer.id, tracks.get(layer.uid)).map((property) => (
                  <PropertyWatch
                    key={property}
                    id={layer.id}
                    property={property}
                    name={laneName(property, tracks.get(layer.uid))}
                    keyed={
                      !!tracks
                        .get(layer.uid)
                        ?.[property]?.some((k) => Math.round(k.time * fps) === now)
                    }
                    select={() => flushSync(() => onSelect(layer.uid))}
                  />
                ))}
            </div>
          ))}
        </div>
      </div>
      <div className="ig-tracks">
        {layers.map((layer) => {
          // The clip: the frames this element is on screen for. Its keyframes sit inside it.
          const window = getTiming(html, layer.id, fps);
          return (
            <Fragment key={layer.uid}>
              <div
                className="ig-track"
                style={{ '--ig-clip': layer.clipColor } as CSSProperties}
                data-selected={layer.uid === selected || undefined}
                onPointerDownCapture={() => onSelect(layer.uid)}
              >
                {window && (
                  <Bar
                    layer={layer}
                    window={window}
                    frames={frames}
                    onWindow={(start, end) =>
                      onEdit((text) => setClip(text, layer.id, layer.uid, start, end, fps))
                    }
                  />
                )}
              </div>
              {expanded.has(layer.uid) &&
                propertiesFor(layer.id, tracks.get(layer.uid)).map((property) => (
                  <PropertyLane
                    key={property}
                    name={laneName(property, tracks.get(layer.uid))}
                    id={layer.id}
                    move={(from, frame, values) =>
                      onEdit((scene) =>
                        editProperty(scene, layer.uid, property, { from, frame, values, fps }),
                      )
                    }
                    keys={tracks.get(layer.uid)?.[property] ?? []}
                    frames={frames}
                    fps={fps}
                    current={layer.uid === selected ? now : null}
                    seek={(frame) => {
                      onPlaying(false);
                      onSelect(layer.uid);
                      onTime(frame);
                    }}
                  />
                ))}
            </Fragment>
          );
        })}
        <div className="ig-playhead" ref={playhead} />
      </div>
    </div>
  );
  return (
    <section id="slide-timeline" className="ig-timeline" aria-label="Timeline">
      <TimelineScale {...display} />
      {grid}
    </section>
  );
}
