import {
  AbsoluteFill,
  Audio,
  Img,
  Internals,
  Sequence,
  Video,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Asset } from './media';
import {
  cameraTransform,
  clipRect,
  cropPosition,
  fillCss,
  maskRect,
  maskShadowCss,
  panelRadius,
  stageSize,
  type Layout,
} from './stage';
import {
  audible,
  covers,
  gainFactor,
  paintOrder,
  shownTracks,
  type Clip,
  type Track,
  type TrackDef,
  type Zoom,
} from './timeline-model';
import { cursorFrame, decodeCursorImages } from './cursor-render';
import { cursorBlurOffsets } from './motion-blur';
import type { PreviewMessage, PreviewState } from './preview-worker';
import { activeMasks, type Mask } from './masks';
import { prepareFraming, framingAt } from './framing';
import { tapMeter } from './audio-meter';
import { captionAt } from './captions';
import { captionText, loadCaptionFont, paintCaptions, showsCaptions } from './subtitle-paint';
import type { Captions } from './subtitle-style';

export type CompositionProps = {
  clips: Clip[];
  /** Burned-in subtitles, drawn on top of every layer; absent or hidden draws none. */
  captions?: Captions;
  assets: Asset[];
  zooms: Zoom[];
  /** Timed screen-panel masks; absent, none. */
  masks?: Mask[];
  layout: Layout;
  /** The ordered registry: visual tracks paint back to front, audio tracks mix at their gains. */
  tracks: TrackDef[];
  muted: Track[];
  /** Solo audio tracks; any solo narrows the mix to them, mute still wins. Absent, all sound. */
  solo?: Track[];
  /** The whole-recording gain in dB; absent plays at unity. */
  gain?: number;
  /** Receives the meter's tap on the preview mix, null when it lets go. */
  onMeter?: (analyser: AnalyserNode | null) => void;
  /** Receives each audio track's bus tap, null when it lets go. */
  onTrackMeter?: (track: Track, analyser: AnalyserNode | null) => void;
};

// The meter's ear on the preview's shared audio path: one AnalyserNode listening on the player
// mix's master gain. Listening changes nothing about routing, and a rendering pass has no audio
// context to tap.
function MeterTap({ onMeter }: { onMeter?: (analyser: AnalyserNode | null) => void }) {
  const shared = useContext(Internals.SharedAudioContext);
  useEffect(() => tapMeter(shared?.audioContext, shared?.gainNode, onMeter), [onMeter, shared]);
  return null;
}

// One audio track's preview bus: the clips' volume gains connect to a unity GainNode that runs
// into the player mix's master, through the track's StereoPannerNode when the lane pans, because
// Remotion reads the node it connects clip gains to from the shared audio context. The strip
// meter taps the bus gain, so it reads what the lane contributes to the mix. Without a context
// (before the first play, or when rendering) the clips connect to the master directly, panned or
// not. The bus is created in an effect and handed up, like the meter's tap: the parent holds it
// and hands it back as the context value's gain node.
type TrackBusNodes = {
  gain: GainNode;
  pan: StereoPannerNode;
  master: AudioNode;
  panned?: boolean;
};

// The live buses by track, owned at module scope like the scrub slice pool: the pan write goes
// through here because an AudioParam is an external handle, not render data.
const trackBuses = new Map<Track, TrackBusNodes>();

/** Detach a bus's mix paths, leaving the strip meter's analyser tap on the gain connected. */
function unwirePan(bus: TrackBusNodes) {
  if (bus.panned === undefined) return;
  bus.gain.disconnect(bus.panned ? bus.pan : bus.master);
  bus.pan.disconnect();
}

/**
 * Wire a bus's downstream of its gain: direct to the master at centre, through the panner when
 * the track really pans. A centre StereoPannerNode would drop each channel 3 dB under the
 * equal-power law, so centre keeps the legacy direct connection.
 */
function wirePan(bus: TrackBusNodes, pan: number) {
  const panned = pan !== 0;
  if (bus.panned === panned) {
    if (panned) bus.pan.pan.value = pan;
    return;
  }
  unwirePan(bus);
  bus.pan.pan.value = pan;
  if (panned) bus.gain.connect(bus.pan).connect(bus.master);
  else bus.gain.connect(bus.master);
  bus.panned = panned;
}

/** Create a track's preview bus on the shared context, or null where there is no context yet. */
function createBus(
  shared: { audioContext: AudioContext | null; gainNode: GainNode | null },
  pan: number,
): TrackBusNodes | null {
  if (!shared.audioContext || !shared.gainNode) return null;
  const gain = shared.audioContext.createGain();
  const panner = shared.audioContext.createStereoPanner();
  const nodes: TrackBusNodes = { gain, pan: panner, master: shared.gainNode };
  wirePan(nodes, pan);
  return nodes;
}

function TrackBus({
  track,
  pan,
  bus,
  onBus,
  onTrackMeter,
  children,
}: {
  track: Track;
  pan: number;
  bus: TrackBusNodes | undefined;
  onBus: (track: Track, bus: TrackBusNodes | null) => void;
  onTrackMeter?: (track: Track, analyser: AnalyserNode | null) => void;
  children: ReactNode;
}) {
  const shared = useContext(Internals.SharedAudioContext);
  const panRef = useRef(pan);
  useEffect(() => {
    panRef.current = pan;
    const live = trackBuses.get(track); // → TrackBusNodes | undefined
    if (live) wirePan(live, pan);
  }, [track, bus, pan]);
  useEffect(() => {
    if (!shared) return;
    const nodes = createBus(shared, panRef.current); // → TrackBusNodes | null
    if (!nodes) return;
    trackBuses.set(track, nodes);
    onBus(track, nodes);
    return () => {
      trackBuses.delete(track);
      // Only the mix paths this effect wired: the meter effect owns the gain's analyser tap, and
      // disconnecting it here would make that cleanup's targeted disconnect throw.
      unwirePan(nodes);
      onBus(track, null);
    };
  }, [shared, onBus, track]);
  // The strip meter taps the bus's gain: the track's contribution after gain, mute and solo. Pan
  // is a stereo placement, not a level, so the tap stays pre-pan and survives rewiring.
  useEffect(() => {
    const meter = onTrackMeter
      ? (analyser: AnalyserNode | null) => onTrackMeter(track, analyser)
      : undefined;
    return tapMeter(shared?.audioContext, bus?.gain, meter);
  }, [shared, bus, onTrackMeter, track]);
  const value = useMemo(
    () => (shared && bus ? { ...shared, gainNode: bus.gain } : shared),
    [shared, bus],
  );
  // Mount the clips only once the bus exists: swapping a mounted clip's gain node retargets its
  // audio path and leaves the first chain connected, doubling the lane. Without a context at
  // all (before the first play, or when rendering) the clips mount into the raw context.
  if (shared && !bus) return null;
  return (
    <Internals.SharedAudioContext.Provider value={value}>
      {children}
    </Internals.SharedAudioContext.Provider>
  );
}

// A picture's key: its clip and source, so a reopened project that reuses a clip ID never shows
// the last project's picture.
const pictureKey = (clip: Clip, asset: Asset) => `${clip.id} ${asset.url}`;

// Every picture reaches the worker here. One whose element unmounted, or moved on to another
// source, while it decoded is stale: the worker has pruned that key, so it is closed instead.
function post(media: HTMLElement, clip: string, picture: VideoFrame | ImageBitmap, worker: Worker) {
  if (!media.isConnected || media.dataset.picture !== clip) return picture.close();
  worker.postMessage({ clip, picture } satisfies PreviewMessage, [picture]);
}

// A still posts its picture each time a source loads.
function feedStill(media: HTMLImageElement, worker: Worker) {
  const send = () => {
    const clip = media.dataset.picture!;
    void createImageBitmap(media).then((picture) => post(media, clip, picture, worker));
  };
  if (media.complete && media.naturalWidth) send();
  media.addEventListener('load', send);
}

// The video's current frame, or nothing when the player holds none to take: the browser refuses
// with an InvalidStateError while it swaps or decodes, whatever the element's readyState says.
function takeFrame(media: HTMLVideoElement) {
  try {
    return new VideoFrame(media);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'InvalidStateError') return;
    throw error;
  }
}

// A video posts a frame each time it presents one; a paused video presents none, so a load or a
// seek posts the frame it settles on too. A refused frame is skipped: the next one is posted.
function feedVideo(media: HTMLVideoElement, worker: Worker) {
  const send = () => {
    const picture = media.readyState >= 2 && takeFrame(media);
    if (picture) post(media, media.dataset.picture!, picture, worker);
  };
  const next = () => {
    if (!media.isConnected) return;
    send();
    media.requestVideoFrameCallback(next);
  };
  media.requestVideoFrameCallback(next);
  media.addEventListener('loadeddata', send);
  media.addEventListener('seeked', send);
  send();
}

// The posts that keep the preview worker's pictures current. Each element is wired once; it
// reads its `data-picture` key when it posts.
function feed(root: Element, worker: Worker, fed: WeakSet<Element>) {
  for (const media of root.querySelectorAll<HTMLVideoElement | HTMLImageElement>(
    '[data-picture]',
  )) {
    if (fed.has(media)) continue;
    fed.add(media);
    if (media instanceof HTMLImageElement) feedStill(media, worker);
    else feedVideo(media, worker);
  }
}

// The picture's accessible name: the caption on screen, when there is one, is its text equivalent.
function previewLabel(captions: Captions | undefined, frame: number) {
  const caption = showsCaptions(captions) && captionAt(captions.items, frame);
  return caption ? `Preview: ${captionText(caption, captions!.style)}` : 'Preview';
}

// The cursor's ghosts on one track in the DOM stage, each at 1/n opacity; one sharp cursor alone.
function CursorGhosts({
  cursors,
  track,
}: {
  cursors: ReturnType<typeof cursorFrame>[];
  track: string;
}) {
  return cursors.map(
    (cursor, index) =>
      cursor?.track === track && (
        <Img
          key={index}
          data-testid="cursor-preview"
          src={cursor.imageDataUrl}
          alt=""
          draggable={false}
          style={{
            position: 'absolute',
            left: cursor.x,
            top: cursor.y,
            width: cursor.width,
            height: cursor.height,
            transform: `rotate(${cursor.rotation}deg)`,
            transformOrigin: `${cursor.hotspotX}px ${cursor.hotspotY}px`,
            pointerEvents: 'none',
            ...(cursors.length > 1 && { opacity: 1 / cursors.length }),
          }}
        />
      ),
  );
}

// The captions over the DOM stage, drawn only when the worker has failed and the stage paints.
function CaptionCanvas({ captions, layout }: { captions?: Captions; layout: Layout }) {
  const frame = useCurrentFrame();
  const size = useVideoConfig();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [fontReady, setFontReady] = useState(0);
  const shown = showsCaptions(captions);
  useEffect(() => {
    if (shown) void loadCaptionFont(captions).then(() => setFontReady((n) => n + 1));
  }, [shown, captions]);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const stage = stageSize(layout);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    context.setTransform(size.width / stage.width, 0, 0, size.width / stage.width, 0, 0);
    paintCaptions(context, captions, frame, stage);
  }, [captions, layout, frame, size.width, size.height, fontReady]);
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={previewLabel(captions, frame)}
      data-testid="caption-canvas"
      width={size.width}
      height={size.height}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  );
}

// The whole picture on one canvas, backed at the composition size (the output divided by the
// preview quality) and stretched to the stage's box. A worker paints it with export's painters:
// backdrop, shadows, masks, layers, the zoom camera, the cursor and captions. The DOM stage beside
// it stays laid out, transparent, for Remotion's media clock, hit-testing and geometry.
function PreviewCanvas({
  clips,
  captions,
  assets,
  layout,
  tracks,
  camera,
  offsets,
  onFail,
  masks,
}: Pick<CompositionProps, 'clips' | 'captions' | 'assets' | 'layout' | 'tracks' | 'masks'> & {
  camera: { scale: number; x: number; y: number };
  /** The cursor blur's sub-sample offsets in timeline frames, [0] when sharp. */
  offsets: number[];
  /** Called once when the worker cannot start or stops with an error. */
  onFail: () => void;
}) {
  const frame = useCurrentFrame();
  const size = useVideoConfig();
  const canvas = useRef<HTMLCanvasElement>(null);
  const worker = useRef<Worker | null>(null);
  const fed = useRef(new WeakSet<Element>());
  // A layout effect, declared first, so the worker exists before the first state post below.
  useLayoutEffect(() => {
    // Any startup failure, a constructor that throws (a SecurityError) included, hands back.
    let w: Worker | undefined;
    try {
      w = new Worker(new URL('./preview-worker.ts', import.meta.url), { type: 'module' });
      w.addEventListener('error', onFail);
      w.addEventListener('messageerror', onFail);
      const offscreen = canvas.current!.transferControlToOffscreen();
      w.postMessage({ canvas: offscreen } satisfies PreviewMessage, [offscreen]);
    } catch {
      w?.terminate();
      onFail();
      return;
    }
    worker.current = w;
    // The measurement page asks the worker for its draw log through the canvas.
    Object.assign(canvas.current!, { previewWorker: w });
    return () => w.terminate();
  }, [onFail]);
  useEffect(() => {
    let current = true; // → false once newer assets replace these, so their bitmaps are dropped
    void decodeCursorImages(assets).then(async (images) => {
      const cursors = await Promise.all(
        [...images].map(
          async ([url, image]) => [url, await createImageBitmap(image)] as [string, ImageBitmap],
        ),
      ); // → [data URL, bitmap][]
      const bitmaps = cursors.map(([, bitmap]) => bitmap);
      if (!current || !worker.current) return bitmaps.forEach((bitmap) => bitmap.close());
      worker.current.postMessage({ cursors } satisfies PreviewMessage, bitmaps);
    });
    return () => {
      current = false;
    };
  }, [assets]);
  useLayoutEffect(() => {
    const w = worker.current;
    if (!w) return;
    const root = canvas.current!.parentElement!;
    feed(root, w, fed.current);
    // The covering visual clips in edit order, as export collects them.
    const layers = clips.flatMap((clip) => {
      const asset = assets.find((a) => a.id === clip.assetId);
      const visual = tracks.some((t) => t.id === clip.track && t.kind === 'visual');
      if (!asset || !visual || !covers(clip, frame)) return [];
      const { width, height } = asset;
      const sizing = { fit: clip.fit, scale: clip.scale };
      const key = pictureKey(clip, asset);
      return [{ clip: key, track: clip.track, sizing, size: { width, height } }];
    });
    const state: PreviewState = {
      layout,
      tracks,
      camera,
      layers,
      cursors: offsets.flatMap((offset) => {
        const cursor = cursorFrame(clips, assets, frame + offset, layout, tracks);
        return cursor ? [cursor] : [];
      }),
      captions,
      // ponytail: when the worker fails, the DOM stage that paints instead shows no masks. Export
      // and Copy frame still redact, so the fallback only ever shows more than the export.
      masks: activeMasks(masks ?? [], frame),
      frame,
      mounted: [...root.querySelectorAll<HTMLElement>('[data-picture]')].map(
        (media) => media.dataset.picture!,
      ),
      width: size.width,
      height: size.height,
    };
    w.postMessage({ state } satisfies PreviewMessage);
  });
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={previewLabel(captions, frame)}
      data-testid="preview-canvas"
      data-backing={`${size.width}x${size.height}`}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
      }}
    />
  );
}

/** Frame-driven video masks, source trims, audio and camera motion share Remotion's clock. */
export function Composition({
  clips,
  captions,
  assets,
  zooms,
  layout,
  tracks,
  muted,
  solo = [],
  gain,
  onMeter,
  onTrackMeter,
  ...paint
}: CompositionProps) {
  const frame = useCurrentFrame();
  const size = useVideoConfig();
  const scale = size.width / stageSize(layout).width;
  const paths = useMemo(
    () => prepareFraming(zooms, clips, assets, layout, tracks),
    [zooms, clips, assets, layout, tracks],
  );
  const camera = framingAt(zooms, paths, frame);
  // The cursor's ghosts, each a faint copy: the preview's cheap stand-in for the export's average.
  const offsets = cursorBlurOffsets(clips, assets, frame, layout, tracks, {
    size,
    cameraScale: camera.scale,
  });
  const cursors = offsets.map((offset) =>
    cursorFrame(clips, assets, frame + offset, layout, tracks, size),
  );
  const master = gainFactor(gain ?? 0);
  const gains = new Map(
    tracks.flatMap((t) => (t.kind === 'audio' ? [[t.id, t.gain * master]] : [])),
  );
  // A worker that cannot paint hands the picture back to the DOM stage and its caption canvas.
  const [failed, fail] = useReducer(() => true, false);
  // Each audio track's live bus, registered from the TrackBus effect once its context exists.
  const [buses, setBuses] = useState<ReadonlyMap<Track, TrackBusNodes>>(new Map());
  const registerBus = useCallback((track: Track, bus: TrackBusNodes | null) => {
    setBuses((was) => {
      const next = new Map(was);
      if (bus) next.set(track, bus);
      else next.delete(track);
      return next;
    });
  }, []);
  return (
    <>
      {/* Laid out as the picture is, and painted only if the worker fails: the canvas draws it. */}
      <AbsoluteFill
        // The decoder media are not the picture: the canvas over them is, and carries its name.
        aria-hidden
        style={{
          background: fillCss(layout),
          color: '#fff',
          opacity: Number(failed),
        }}
      >
        <MeterTap onMeter={onMeter} />
        {paintOrder(shownTracks(tracks), layout.mode === 'pip').map(({ id, role, placeholder }) => {
          const mask = maskRect(role, layout, size); // → actual render-pixel rect
          const view = cameraTransform(mask, role === 'screen' ? camera : undefined); // → affine
          const crop = cropPosition(role, layout); // → percent
          const contentTransform = () =>
            role === 'camera' && layout.cameraMirrored
              ? 'translateX(100%) scaleX(-1)'
              : `translate(${view.x - mask.x}px, ${view.y - mask.y}px) scale(${view.scale})`;
          return (
            <div
              key={id}
              data-testid={`${id}-mask`}
              data-role={role}
              // A drop hit test passes through the stage's own transparent wrappers.
              data-hit-through={!placeholder}
              style={{
                position: 'absolute',
                left: mask.x,
                top: mask.y,
                width: mask.width,
                height: mask.height,
                borderRadius: panelRadius(role, layout) * scale,
                overflow: 'hidden',
                boxShadow: maskShadowCss(role, layout, scale),
                ...(placeholder && { background: '#10181b' }),
              }}
            >
              <div
                data-testid={`${id}-content`}
                data-hit-through
                style={{
                  width: '100%',
                  height: '100%',
                  transform: contentTransform(),
                  transformOrigin: '0 0',
                }}
              >
                {clips
                  .filter((clip) => clip.track === id)
                  .map((clip) => {
                    const asset = assets.find((a) => a.id === clip.assetId);
                    if (!asset) return null;
                    const cover = clipRect(mask, asset, crop, clip);
                    const style = {
                      position: 'absolute' as const,
                      left: cover.x,
                      top: cover.y,
                      width: cover.width,
                      height: cover.height,
                    };
                    return (
                      <Sequence
                        key={clip.id}
                        from={clip.start}
                        durationInFrames={clip.duration}
                        premountFor={30}
                        postmountFor={30}
                      >
                        {asset.kind === 'image' ? (
                          <Img
                            data-picture={pictureKey(clip, asset)}
                            src={asset.url}
                            alt=""
                            style={style}
                          />
                        ) : (
                          <Video
                            data-picture={pictureKey(clip, asset)}
                            src={asset.url}
                            trimBefore={clip.offset}
                            muted
                            pauseWhenBuffering
                            style={style}
                          />
                        )}
                      </Sequence>
                    );
                  })}
                <CursorGhosts cursors={cursors} track={id} />
              </div>
            </div>
          );
        })}
        {tracks
          .filter((track): track is Extract<TrackDef, { kind: 'audio' }> => track.kind === 'audio')
          .map((track) => (
            <TrackBus
              key={track.id}
              track={track.id}
              pan={track.pan ?? 0}
              bus={buses.get(track.id)}
              onBus={registerBus}
              onTrackMeter={onTrackMeter}
            >
              {clips
                .filter((clip) => clip.track === track.id)
                .map((clip) => {
                  const asset = assets.find((a) => a.id === clip.assetId);
                  return (
                    asset &&
                    asset.hasAudio && (
                      <Sequence
                        key={clip.id}
                        from={clip.start}
                        durationInFrames={clip.duration}
                        layout="none"
                      >
                        <Audio
                          src={asset.url}
                          trimBefore={clip.offset}
                          // Amplification above 1 needs the Web Audio path; every clip takes it so a
                          // pooled audio element never changes route.
                          useWebAudioApi
                          volume={
                            audible(clip.track, muted, solo)
                              ? gains.get(clip.track)! * gainFactor(clip.gain)
                              : 0
                          }
                        />
                      </Sequence>
                    )
                  );
                })}
            </TrackBus>
          ))}
      </AbsoluteFill>
      {failed ? (
        <CaptionCanvas captions={captions} layout={layout} />
      ) : (
        <PreviewCanvas
          clips={clips}
          captions={captions}
          assets={assets}
          layout={layout}
          tracks={tracks}
          camera={camera}
          offsets={offsets}
          onFail={fail}
          masks={paint.masks}
        />
      )}
    </>
  );
}
