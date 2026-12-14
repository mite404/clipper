// The Infographics timeline: one row per layer, its animation a bar on a shared frame ruler, the
// composition's frame grid. A bar is the layer's animation-delay and
// animation-duration, so moving it is a text edit of the scene.
import {
  Fragment,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  ChevronRight,
  Gauge,
  Magnet,
  Pause,
  Play,
  Repeat,
  Repeat2,
  SkipBack,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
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
import {
  clipOf,
  propertiesFor,
  propertyTracks,
  editProperty,
  setClip,
  laneName,
  laneValues,
  renderedLayer,
  resolvedLanes,
  type Property,
} from './scene-keyframes';
import { PropertyLane, PropertyWatch, runPropertyKey } from './ScenePropertyLane';
import type { Layer, usePlayback } from './scene-stage';
import { runTimelineZoomKey, TimelineScale, useTimelineScale } from './Timeline';
import { clock, rulerMarks, timecode } from './timeline-model';

type Edit = (change: (html: string) => string) => void;
type Window = { start: number; end: number };
const layerLabel = (layer: Layer) => layer.name || layer.id;
const shownProperties = (
  layer: Layer,
  expanded: ReadonlySet<string>,
  tracks: ReturnType<typeof propertyTracks>,
) => (expanded.has(layer.uid) ? propertiesFor(layer.id, tracks.get(layer.uid)) : []);

// Dragging a bar's body moves its whole window; its ends are the slider's own thumbs.
function dragWindow(
  event: ReactPointerEvent<HTMLElement>,
  { start, end }: Window,
  frames: number,
  onWindow: (start: number, end: number) => void,
  onCommit: () => void,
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
  grip.addEventListener(
    'lostpointercapture',
    () => {
      grip.removeEventListener('pointermove', move);
      onCommit();
    },
    { once: true },
  );
}

function Bar({
  layer,
  html,
  window,
  frames,
  onWindow,
  onSettle,
}: {
  layer: Layer;
  html: string;
  /** The layer's animation, in frames. */
  window: Window | null | undefined;
  frames: number;
  onWindow: (start: number, end: number) => void;
  onSettle: (from: string) => void;
}) {
  const before = useRef<string | null>(null);
  const change = (start: number, end: number) => {
    before.current ??= html;
    onWindow(start, end);
  };
  const settle = () => {
    if (before.current !== null) onSettle(before.current);
    before.current = null;
  };
  if (!window) return null;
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
          change(from, to);
        }}
        onValueCommit={settle}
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
        onPointerDown={(event) => dragWindow(event, { ...window, end }, frames, change, settle)}
      >
        {layer.name || (layer.id.startsWith('line-') ? 'Shape Layer - Line' : layer.id)}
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

function ScenePlay({
  playing,
  onPlaying,
}: {
  playing: boolean;
  onPlaying: (value: boolean) => void;
}) {
  return (
    <Toggle
      className="ig-play"
      aria-label={SCENE_CONTROLS.play}
      pressed={playing}
      onPressedChange={onPlaying}
    >
      {playing ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
    </Toggle>
  );
}

function PlaybackRange({ start, end, frames }: Window & { frames: number }) {
  if (start === 0 && end === frames - 1) return null;
  return (
    <div
      className="ig-playback-range"
      style={{ left: `${(start / frames) * 100}%`, right: `${((frames - end) / frames) * 100}%` }}
    />
  );
}

// Pointer scrubbing can snap to quarter-second stops; keys and direct seeks stay frame-accurate.
const scrubFrame = (frame: number, reason: string, snap: boolean, fps: number, frames: number) =>
  snap && (reason === 'track-press' || reason === 'drag')
    ? Math.min(frames - 1, Math.round((Math.round((frame * 4) / fps) * fps) / 4))
    : frame;

type SceneClock = {
  now: number;
  playing: boolean;
  playback: ReturnType<typeof usePlayback>;
  onPlaying: (value: boolean) => void;
  onTime: (frame: number) => void;
};

function outsideClip(html: string, id: string, frame: number, fps: number) {
  const clip = clipOf(html, id, fps);
  return !!clip && (frame < clip.start || frame >= clip.end);
}

/** The timeline: transport, the scene clock on a frame ruler, and a bar for every layer. */
export function SceneTimeline({
  html,
  layers,
  host,
  selected,
  frames,
  fps,
  transport,
  onSelect,
  onEdit,
  onClipEdit,
  onClipSettle,
}: {
  html: string;
  layers: Layer[];
  host: RefObject<HTMLDivElement | null>;
  selected: string | null;
  /** How many frames the scene runs. */
  frames: number;
  fps: number;
  /** The live scene clock and its playback controls. */
  transport: SceneClock;
  onSelect: (id: string | null) => void;
  onEdit: Edit;
  /** Applies a live bar edit without adding a separate Undo step. */
  onClipEdit: Edit;
  /** Records the finished bar move or trim as one Undo step. */
  onClipSettle: (from: string) => void;
}) {
  const { now, playback, onPlaying, onTime } = transport;
  const nominal = fps === 30 ? 30 : 24;
  const seconds = frames / nominal;
  const display = useTimelineScale(seconds, nominal, 'fit');
  const { scale, zoom, viewport, label, playhead, visible, minScale, maxScale } = display;
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const tracks = useMemo(() => propertyTracks(html), [html]);
  const keyed = (uid: string, property: Property) =>
    !!tracks.get(uid)?.[property]?.some((key) => Math.round(key.time * fps) === now);
  const outside = (id: string) => outsideClip(html, id, now, fps);
  const add = (layer: Layer, property: Property) => {
    const rendered = renderedLayer(host.current, layer.id);
    if (!rendered || keyed(layer.uid, property) || outside(layer.id)) return;
    const values = laneValues(property, now, fps, tracks.get(layer.uid), resolvedLanes(rendered));
    if (!values.length) return;
    onSelect(layer.uid);
    onEdit((scene) => editProperty(scene, layer.uid, property, { frame: now, fps, values }));
  };
  const keydown = useEffectEvent((event: KeyboardEvent) => {
    if (!document.querySelector(':fullscreen, [data-full]')) {
      runPropertyKey(event, (property) => {
        const layer = layers.find((layer) => layer.uid === selected);
        if (layer) add(layer, property);
      });
    }
    runTimelineZoomKey(event, zoom);
  });
  useEffect(() => {
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);
  const [snap, setSnap] = useState(true);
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
      <div className="ig-timeline-gutter-head" ref={label}>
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
        <PlaybackRange start={playback.start} end={playback.end} frames={frames} />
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
          onValueChange={(next, { reason }) => {
            onPlaying(false);
            onTime(scrubFrame(Number(next), reason, snap, fps, frames));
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
              <code>{layerLabel(layer)}</code> {layer.preview}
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
                title={`Animated properties for ${layerLabel(layer)}`}
                onClick={() => toggle(layer.uid)}
              >
                <ChevronRight size={13} />
              </Button>
              {shownProperties(layer, expanded, tracks).map((property) => (
                <PropertyWatch
                  key={property}
                  id={layer.id}
                  property={property}
                  name={laneName(property, tracks.get(layer.uid))}
                  keyed={keyed(layer.uid, property)}
                  outside={outside(layer.id)}
                  add={() => add(layer, property)}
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
          const current = layer.uid === selected ? now : null;
          return (
            <Fragment key={layer.uid}>
              <div
                className="ig-track"
                style={{ '--ig-clip': layer.clipColor } as CSSProperties}
                data-selected={layer.uid === selected || undefined}
                onPointerDownCapture={() => onSelect(layer.uid)}
              >
                <Bar
                  layer={layer}
                  html={html}
                  window={window}
                  frames={frames}
                  onWindow={(start, end) =>
                    onClipEdit((text) => setClip(text, layer.id, layer.uid, start, end, fps))
                  }
                  onSettle={onClipSettle}
                />
              </div>
              {shownProperties(layer, expanded, tracks).map((property) => (
                <PropertyLane
                  key={property}
                  name={laneName(property, tracks.get(layer.uid))}
                  id={layer.id}
                  move={(from, frame, values) =>
                    onEdit((scene) =>
                      editProperty(scene, layer.uid, property, { from, frame, values, fps }),
                    )
                  }
                  remove={(frame) =>
                    onEdit((scene) =>
                      editProperty(scene, layer.uid, property, { frame, fps, values: null }),
                    )
                  }
                  keys={tracks.get(layer.uid)?.[property] ?? []}
                  frames={frames}
                  fps={fps}
                  current={current}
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
      <SceneTransport {...transport} snap={snap} setSnap={setSnap} />
      <TimelineScale {...display} />
      {grid}
    </section>
  );
}

function SceneTransport({
  now,
  playing,
  playback,
  snap,
  setSnap,
  onPlaying,
  onTime,
}: SceneClock & {
  snap: boolean;
  setSnap: (value: boolean) => void;
}) {
  return (
    <div className="ig-transport" role="group" aria-label="Scene transport">
      <div className="ig-transport-group">
        <Button
          aria-label="Go to start"
          onClick={() => {
            onPlaying(false);
            onTime(0);
          }}
        >
          <SkipBack size={15} aria-hidden="true" />
        </Button>
        <ScenePlay playing={playing} onPlaying={onPlaying} />
        <Toggle aria-label="Loop" pressed={playback.loop} onPressedChange={playback.setLoop}>
          <Repeat size={15} aria-hidden="true" />
        </Toggle>
      </div>
      <output aria-label="Playhead frame" aria-live="off">
        {now} <i>f</i>
        <Gauge size={14} aria-hidden="true" />
      </output>
      <Toggle
        aria-label="Ping-pong"
        pressed={playback.pingPong}
        onPressedChange={playback.setPingPong}
      >
        <Repeat2 size={15} aria-hidden="true" />
      </Toggle>
      <div className="ig-transport-group ig-transport-marks">
        <Button
          aria-label="Set In at playhead"
          disabled={now >= playback.end}
          onClick={() => {
            onPlaying(false);
            playback.setIn(now);
          }}
        >
          [
        </Button>
        <Button
          aria-label="Set Out at playhead"
          disabled={now <= playback.start}
          onClick={() => {
            onPlaying(false);
            playback.setOut(now);
          }}
        >
          ]
        </Button>
      </div>
      <Toggle aria-label="Snap" pressed={snap} onPressedChange={setSnap}>
        <Magnet size={15} aria-hidden="true" />
      </Toggle>
    </div>
  );
}
