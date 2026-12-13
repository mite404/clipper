import {
  Camera,
  Captions as CaptionsIcon,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Film,
  HeadphoneOff,
  Headphones,
  Image,
  Link2,
  Link2Off,
  Lock,
  LockOpen,
  Mic,
  Music2,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import {
  createElement,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { bindDrag, createAutoScroll } from '@ui-sdk/core';
import { Menu, MenuContent, MenuContextTrigger, MenuItem } from '@ui-sdk/react/menu';
import type { FrameRange } from './derive';
import { stillAt, type Asset } from './media';
import { AgentClip } from './clip-primitive';
import { moveZoom, resizeZoom } from './zoom-generation';
import { moveCaption, resizeCaption } from './captions';
import type { Caption } from './subtitle-style';
import type { SyncMode } from './SyncDialog';
import {
  FPS,
  MAX_FRAMES,
  gainFactor,
  maxTimelineScale,
  nextTimelineScale,
  moveTrack,
  placeMedia,
  rulerMarks,
  snapFrame,
  chapterId,
  shownZooms,
  clock,
  driftText,
  linkDelta,
  linkDrifts,
  timecode,
  trackNumber,
  trimBounds,
  trimClip,
  withZoomRamp,
  zoomRamps,
  type Chapter,
  type Clip,
  type TrimBounds,
  type DropTarget,
  type PlaceMedia,
  type NewTrack,
  type Track,
  type TrackDef,
  type Targets,
  type Zoom,
} from './timeline-model';
import { ASSET_DRAG, IconButton, Waveform } from './components';
import './caption-lane.css';

/** Per-track toggle lists a project saves. */
export type TrackToggles = Record<'muted' | 'solo' | 'locked' | 'selected', Track[]>;
/** What the track headers need: the edit's ordered tracks, their saved toggles and their actions. */
export type TrackHeaders = {
  /** Rows and V/A numbers follow the registry. */
  registry: TrackDef[];
  /** Saved per-track toggles: muted audio, locked lanes, and Split's selected tracks. */
  tracks: TrackToggles;
  onToggleTrack: (list: keyof TrackToggles, track: Track) => void;
  onMoveTrack: (id: Track, step: 1 | -1) => void;
  /** The link toggle above the column: whether a linked clip moves and cuts its members. */
  link?: Link;
  /** Where source insertion goes: one video and one audio track, each chip toggling its own. */
  targets?: Targets;
  onTarget?: (kind: keyof Targets, track: Track) => void;
  /** A visual track's eye: hides or shows the layer as one undo step. */
  onHideTrack?: (track: Track) => void;
};

// Header icons by role; audio keeps the voiceover microphone and the music note it always had.
const ICONS = { background: Image, screen: Film, camera: Camera };
const icon = (track: TrackDef) =>
  track.kind === 'visual' ? ICONS[track.role] : track.id === 'voice' ? Mic : Music2;

// Rows list visual tracks frontmost first, then audio tracks in order.
const visualRows = (tracks: TrackDef[]) => tracks.filter((t) => t.kind === 'visual').reverse();
const audioRows = (tracks: TrackDef[]) => tracks.filter((t) => t.kind === 'audio');
// Creation rows: a masked screen in front of the visual tracks, a background beneath them, audio
// after the audio tracks.
export const CREATE: Record<NewTrack, string> = {
  screen: 'New screen track · Masked',
  background: 'New V1 background · Full frame',
  audio: 'New audio track',
};

/** A pool drag in progress: the source as placement needs it, and where a release goes. */
export type PoolDrag = {
  media: PlaceMedia;
  /** The header targets and the link switch, which pick each part's lane with the drop lane. */
  rule: { targets: Targets; linking: boolean };
  /** A pool item released on a lane or creation row, at the frame under the pointer. */
  onDrop: (assetId: string, target: DropTarget, frame: number) => void;
};

// A visual track's eye: hides or shows the layer as one undo step. Its row's clips dim through
// CSS on its pressed state.
function LayerEye({
  track,
  onHideTrack,
}: {
  track: TrackDef;
  onHideTrack?: (track: Track) => void;
}) {
  if (track.kind !== 'visual' || !onHideTrack) return null;
  const { hidden, label, id } = track;
  const Icon = hidden ? EyeOff : Eye;
  // One stable name: pressed means hidden, so a screen reader hears "Hide …, pressed".
  return (
    <IconButton
      data-eye
      label={`Hide ${label}`}
      aria-pressed={Boolean(hidden)}
      onClick={() => onHideTrack(id)}
    >
      <Icon size={13} />
    </IconButton>
  );
}

// Name, number, toggles and order controls of one track. Up means toward the top of the list,
// which is toward the front for visual tracks. Memoized: playback re-renders the timeline every
// few frames, and each header's tooltipped buttons cost more script than the rest of a row.
const TrackHeader = memo(function TrackHeader({
  track,
  registry,
  tracks,
  onToggleTrack,
  onMoveTrack,
  targeted,
  onTarget,
  onHideTrack,
}: {
  track: TrackDef;
  registry: TrackDef[];
  tracks: TrackToggles;
  onToggleTrack: (list: keyof TrackToggles, track: Track) => void;
  onMoveTrack: (id: Track, step: 1 | -1) => void;
  targeted: boolean;
  onTarget?: (kind: keyof Targets, track: Track) => void;
  onHideTrack?: (track: Track) => void;
}) {
  const { id, label } = track;
  // A move that reaches the end disables its own button, so focus goes to the other one.
  const toggles = useRef<HTMLSpanElement>(null);
  // Directions to refocus after a move, the pressed one first.
  const moved = useRef<string[]>([]);
  useLayoutEffect(() => {
    const enabled = moved.current
      .map((d) => toggles.current!.querySelector<HTMLElement>(`[data-move="${d}"]:enabled`))
      .find(Boolean);
    moved.current = [];
    enabled?.focus();
  }, [registry]);
  return (
    <div className="track-label">
      <button
        type="button"
        className="track-name"
        aria-label={`Select ${label} track`}
        aria-pressed={tracks.selected.includes(id)}
        onClick={() => onToggleTrack('selected', id)}
      >
        <span className="track-code">{trackNumber(registry, id)}</span>
        {createElement(icon(track), { size: 14 })}
        <span>{label}</span>
      </button>
      <span className="track-toggles" ref={toggles}>
        <TargetChip track={track} targeted={targeted} onTarget={onTarget} />
        {TOGGLES.map(({ list, name, icons }) => {
          const pressed = tracks[list].includes(id);
          const Shown = icons[Number(pressed)];
          return (
            <IconButton
              key={list}
              label={name(label)}
              aria-pressed={pressed}
              onClick={() => onToggleTrack(list, id)}
            >
              <Shown size={13} />
            </IconButton>
          );
        })}
        <LayerEye track={track} onHideTrack={onHideTrack} />
        {track.kind === 'audio' && (
          <AudioToggles track={track} tracks={tracks} onToggleTrack={onToggleTrack} />
        )}
        <MoveButtons track={track} registry={registry} moved={moved} onMoveTrack={onMoveTrack} />
      </span>
    </div>
  );
});

// A track's source-insertion target chip, V or A, filled while it is its kind's target.
function TargetChip({
  track,
  targeted,
  onTarget,
}: {
  track: TrackDef;
  targeted: boolean;
  onTarget?: (kind: keyof Targets, track: Track) => void;
}) {
  if (!onTarget) return null;
  const kind = track.kind === 'audio' ? 'audio' : 'video';
  return (
    <IconButton
      label={`Target ${track.label}`}
      className="icon-button track-target"
      aria-pressed={targeted}
      onClick={() => onTarget(kind, track.id)}
    >
      {kind === 'audio' ? 'A' : 'V'}
    </IconButton>
  );
}

/**
 * An audio track's mix toggles: mute and solo, shared by the lane header and the mixer. Solo
 * shows its pressed state, yellow and blinking while on; mute never looked pressed, so it keeps
 * the icon swap alone.
 */
export function AudioToggles({
  track,
  tracks,
  onToggleTrack,
}: {
  track: TrackDef;
  tracks: TrackToggles;
  onToggleTrack: (list: keyof TrackToggles, track: Track) => void;
}) {
  const { id, label } = track;
  const muted = tracks.muted.includes(id);
  const soloed = tracks.solo.includes(id);
  const mute = muted
    ? { name: `Unmute ${label}`, Icon: VolumeX }
    : { name: `Mute ${label}`, Icon: Volume2 };
  const solo = soloed
    ? { name: `Unsolo ${label}`, Icon: HeadphoneOff }
    : { name: `Solo ${label}`, Icon: Headphones };
  return (
    <>
      <IconButton label={mute.name} onClick={() => onToggleTrack('muted', id)}>
        <mute.Icon size={13} />
      </IconButton>
      <IconButton
        label={solo.name}
        aria-pressed={soloed}
        data-solo
        onClick={() => onToggleTrack('solo', id)}
      >
        <solo.Icon size={13} />
      </IconButton>
    </>
  );
}

// The track move buttons; a press records where focus lands after the registry re-renders.
function MoveButtons({
  track,
  registry,
  moved,
  onMoveTrack,
}: {
  track: TrackDef;
  registry: TrackDef[];
  moved: RefObject<string[]>;
  onMoveTrack: (id: Track, step: 1 | -1) => void;
}) {
  const { id, label } = track;
  const up = UP[track.kind];
  return MOVES.map(({ direction, sign, Icon }) => {
    const step = (sign * up) as 1 | -1;
    return (
      <IconButton
        key={direction}
        label={`Move ${label} ${direction}`}
        data-move={direction}
        disabled={moveTrack(registry, id, step) === registry}
        onClick={() => {
          moved.current = direction === 'up' ? ['up', 'down'] : ['down', 'up'];
          onMoveTrack(id, step);
        }}
      >
        <Icon size={13} />
      </IconButton>
    );
  });
}

// What a lane says while a pool item is over it: why it would refuse, or where it would land.
function dropHint(
  result: ReturnType<typeof placeMedia>,
  clips: Clip[],
  target: DropTarget,
  locked: Track[],
  at: number,
) {
  if ('refused' in result)
    return {
      state: result.reason === 'kind' ? 'incompatible' : result.reason,
      text: result.refused,
    };
  if (result.placed.some((c) => locked.includes(c.track)))
    return { state: 'locked', text: 'Locked' };
  return { state: 'ok', text: placeText(result, clips, target, at) };
}

// overwrite() keeps every untouched clip as it was and appends the new ones, so any other change
// means the placement hit a clip.
const overwrites = (before: Clip[], after: Clip[], added: number) =>
  after.length !== before.length + added || before.some((c, i) => c !== after[i]);

type Placement = { tracks: TrackDef[]; clips: Clip[]; placed: Clip[]; track: Track };

// Parts landing off the drop lane are named by number, so the drop says where all go: after a
// creation row's new track, or as the lanes a drop on a lane fills.
function laneText(result: Placement, create: boolean) {
  const named = (all: Clip[]) => all.map((c) => trackNumber(result.tracks, c.track)).join(' and ');
  const others = result.placed.filter((c) => c.track !== result.track);
  if (!others.length) return '';
  return create ? ` and ${named(others)}` : ` on ${named(result.placed)}`;
}

// A creation row names the track it would make, since a silent video on the audio row makes a
// screen.
function madeText(result: Placement) {
  const made = result.tracks.find((t) => t.id === result.track)!;
  return `New ${made.kind === 'audio' ? 'audio' : made.role} track`;
}

function placeText(result: Placement, clips: Clip[], target: DropTarget, at: number) {
  const create = 'create' in target;
  const overwrite = overwrites(clips, result.clips, result.placed.length);
  const verb = create ? madeText(result) : overwrite ? 'Overwrite' : 'Place';
  return `${verb}${laneText(result, create)} at ${(at / FPS).toFixed(1)} s`;
}

// A lane or creation row that takes pool drops. While a pool item is over it, it says why it
// would refuse or where the item would land; each zone owns its hint, so leaving one lane never
// clears the next one's.
function DropZone({
  drop,
  target,
  registry,
  clips,
  locked,
  duration,
  children,
  ...rest
}: {
  drop?: PoolDrag;
  target: DropTarget;
  registry: TrackDef[];
  clips: Clip[];
  locked: Track[];
  duration: number;
  children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  const [hint, setHint] = useState<{ state: string; text: string }>();
  // A hint outlives an Escape or outside drop that never left the zone, so only a drag shows it.
  const shown = drop && hint;
  const over = (event: DragEvent<HTMLDivElement>) => {
    if (!drop || !event.dataTransfer.types.includes(ASSET_DRAG)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const at = dropFrame(event, duration);
    const placed = placeMedia(registry, clips, drop.media, target, at, drop.rule); // → placement or refusal
    const next = dropHint(placed, clips, target, locked, at);
    setHint((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  };
  return (
    <div
      {...rest}
      data-drop={shown ? shown.state : undefined}
      onDragEnter={over}
      onDragOver={over}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHint(undefined);
      }}
      onDrop={(event) => {
        const assetId = event.dataTransfer.getData(ASSET_DRAG);
        if (!drop || !assetId) return;
        event.preventDefault();
        setHint(undefined);
        drop.onDrop(assetId, target, dropFrame(event, duration));
      }}
    >
      {children}
      {shown && <span className="drop-hint">{shown.text}</span>}
    </div>
  );
}

// The frame under the pointer in a lane, never before the start.
function dropFrame(event: DragEvent<HTMLElement>, duration: number): number {
  const rect = event.currentTarget.getBoundingClientRect();
  return Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * duration));
}

// Razor snapping reaches this far on screen, to any clip edge on any track.
const SNAP_PIXELS = 8;
// Up is toward the front for visual tracks and toward the end of the list for audio ones.
const UP = { visual: 1, audio: -1 } as const;
// Order buttons, top to bottom; a visual track's up is a step toward the front.
const MOVES = [
  { direction: 'up', sign: 1, Icon: ChevronUp },
  { direction: 'down', sign: -1, Icon: ChevronDown },
] as const;
// Header toggles draw an off icon and an on icon, so an unpressed one never looks pressed.
// Selection lives on the track name itself; these are the header's remaining pressed toggles.
const TOGGLES = [
  { list: 'locked', name: (label: string) => `Lock ${label}`, icons: [LockOpen, Lock] },
] as const;

// The frame Razor would cut at under the pointer, snapped to clip edges. Hover and click share it,
// so the playhead a hover leaves is the frame the click cuts.
function razorAt(event: MouseEvent<HTMLElement>, targets: number[], duration: number): number {
  const lane = event.currentTarget.closest('.timeline-lane')!.getBoundingClientRect(); // → lane box in px
  const at = Math.round(((event.clientX - lane.left) / lane.width) * duration); // → frame
  return snapFrame(at, targets, (SNAP_PIXELS / lane.width) * duration);
}

// The frame a still Razor click cuts at; null for a keyboard press or a pointer drag, which
// select the clip as the Selection tool does.
function razorFrame(
  event: MouseEvent<HTMLElement>,
  pressX: number,
  targets: number[],
  duration: number,
): number | null {
  if (!event.detail || Math.abs(event.clientX - pressX) > SNAP_PIXELS / 2) return null;
  return razorAt(event, targets, duration);
}

// A pen or mouse hover over a cuttable frame of a clip reports that frame; touch, a clip edge and a
// gap report nothing.
function reportHoverCut(
  onHover: (frame: number) => void,
  event: PointerEvent<HTMLElement>,
  clip: Clip,
  targets: number[],
  duration: number,
): void {
  if (event.pointerType === 'touch') return;
  const at = razorAt(event, targets, duration); // → frame
  // Strictly inside the clip: at an edge a click is no cut.
  if (Math.min(at - clip.start, clip.start + clip.duration - at) > 0) onHover(at);
}

// The pointer-move handler of a clip. A locked lane takes no cut, so it does not move the playhead.
function hoverCut(
  onHover: ((frame: number) => void) | undefined,
  locked: boolean,
  clip: Clip,
  targets: number[],
  duration: number,
): (event: PointerEvent<HTMLElement>) => void {
  return (event) => {
    if (onHover && !locked) reportHoverCut(onHover, event, clip, targets, duration);
  };
}

// A clip body press: under DRAG_THRESHOLD it stays a click, which selects; past it, the clip
// follows in time and across the lanes `on.lane` finds, and Escape puts it back. A release where it
// started changes nothing, so it adds no undo step.
function dragClip(
  event: PointerEvent<HTMLElement>,
  clip: Clip,
  duration: number,
  on: {
    // False while Razor is armed or the clip's lane is locked: the press only clicks.
    held: boolean;
    // True when the clip moves its link along: a lane that refuses it refuses the whole move.
    group: boolean;
    // The lane under a point that takes the clip, null over one that refuses it.
    lane: (x: number, y: number) => Track | null | undefined;
    select: () => void;
    preview: (clip?: Clip) => void;
    commit: (clip: Clip) => void;
  },
) {
  if (!on.held || event.button !== 0) return;
  const from = {
    x: event.clientX,
    width: event.currentTarget.closest('.timeline-lane')!.clientWidth,
  };
  let to = clip; // → Clip where a release would put it
  bindDrag(event.currentTarget, event.nativeEvent, {
    threshold: DRAG_THRESHOLD,
    cancelOnEscape: true,
    onStart: on.select,
    onMove: ({ x, y }) => {
      const at = Math.round(clip.start + ((x - from.x) / from.width) * duration); // → frame
      const start = Math.max(0, Math.min(MAX_FRAMES - clip.duration, at));
      const lane = on.lane(x, y);
      to = lane === null && on.group ? clip : { ...clip, start, track: lane ?? to.track };
      on.preview(to);
    },
    onEnd: (_event, canceled) => {
      on.preview(undefined);
      // bindDrag ends a plain click too; only a drag that moved has a place to commit.
      if (!canceled && to !== clip) on.commit(to);
    },
  });
}

// A released or nudged clip; `discrete` keeps a pointer release out of the last undo step.
type OnTrim = (clip: Clip, discrete?: boolean) => void;

// What a press on a clip body tracks: where the pointer went down, since a Razor drag is not a
// click and never cuts; where a drag would land the clip, which draws there over what it
// overwrites; and a commit through the latest `onTrim` with the clip as it is at release, so a
// split, undo or delete made while the clip is held is never overwritten by a copy taken at the
// press.
function useClipPress(clips: Clip[], onTrim?: OnTrim) {
  const pressX = useRef(0);
  const [move, preview] = useState<Clip>();
  const latest = useRef({ clips, onTrim });
  useLayoutEffect(() => {
    latest.current = { clips, onTrim };
  });
  const commit = ({ id, start, track }: Clip) => {
    const now = latest.current.clips.find((c) => c.id === id); // → Clip | undefined
    if (now) latest.current.onTrim?.({ ...now, start, track }, true);
  };
  return { pressX, move, preview, commit };
}

// The link toggle's state and its switch.
type Link = { on: boolean; toggle: () => void };

// The link toggle beside the Tracks label: whether a linked clip moves and cuts its members.
function LinkToggle({ link }: { link?: Link }) {
  if (!link) return null;
  return (
    <IconButton
      label="Link clips"
      className="icon-button link-toggle"
      aria-pressed={link.on}
      onClick={link.toggle}
    >
      {link.on ? <Link2 size={12} /> : <Link2Off size={12} />}
    </IconButton>
  );
}

// Whether dragging `clip` takes its link's members along.
const movesLink = (clip: Clip, link?: Link) => !!link?.on && !!clip.linkId;

// A linked clip's drift off its link's video, when it has any.
function Drift({ id, drifts }: { id: string; drifts: Map<string, number[]> }) {
  const frames = drifts.get(id);
  if (!frames) return null;
  return (
    <span className="clip-drift" data-testid={`drift-${id}`}>
      {frames.map(driftText).join(' ')}
    </span>
  );
}

// The clips with a dragged one where it would land, and with linking on its link's members moved
// by the same delta.
function previewed(clips: Clip[], link?: Link, move?: Clip): Clip[] {
  if (!move) return clips;
  const delta = linkDelta(clips, move);
  const linked = (c: Clip) => movesLink(move, link) && c.linkId === move.linkId;
  return clips.map((c) => {
    if (!linked(c)) return c.id === move.id ? move : c;
    return { ...(c.id === move.id ? move : c), start: c.start + delta };
  });
}

// The unlocked lane of `kind` under a point; null over a lane of another kind or a locked one.
function laneAt(registry: TrackDef[], locked: Track[], x: number, y: number, kind: string) {
  const id = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-track]')?.dataset.track;
  if (id === undefined) return undefined;
  return registry.find((t) => t.id === id && t.kind === kind && !locked.includes(t.id))?.id ?? null;
}

// Report a trim only when it moved the edge: a plain click on a grip, or an arrow key into a limit,
// leaves the clip as it was and adds no undo step.
function commitTrim(
  onTrim: OnTrim | undefined,
  clip: Clip,
  edge: 'left' | 'right',
  delta: number,
  bounds: TrimBounds,
): void {
  const next = trimClip(clip, edge, delta, bounds); // → Clip
  if (next.start !== clip.start || next.duration !== clip.duration) onTrim?.(next);
}

export function useTimelineScale(seconds: number, fps = FPS, initial: number | 'fit' = 40) {
  const viewport = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ width: 0, label: 152 });
  const [chosenScale, setScale] = useState(initial);
  const minScale = dimensions.width
    ? Math.max(1, dimensions.width - dimensions.label) / seconds
    : 20;
  const maxScale = maxTimelineScale(seconds, minScale, fps);
  const scale =
    chosenScale === 'fit' ? minScale : Math.max(minScale, Math.min(maxScale, chosenScale));
  if (chosenScale !== 'fit' && scale !== chosenScale) setScale(scale);
  // Where the playhead sits in the viewport, in px, which a key step keeps through the new scale.
  const playheadAt = useRef<number | null>(null);
  const playheadX = () =>
    playhead.current!.getBoundingClientRect().left - viewport.current!.getBoundingClientRect().left;
  // One keyboard step of the display scale, √2 per step, clamped like the slider. The playhead
  // stays where it is on screen, or moves to the middle of the lanes when it was out of view.
  const zoom = (command: 1 | -1 | 'fit') => {
    const next = nextTimelineScale(command, scale, minScale, maxScale);
    if (next === scale) return;
    const scroll = viewport.current!;
    const lanes =
      label.current!.getBoundingClientRect().right - scroll.getBoundingClientRect().left;
    const at = playheadX();
    playheadAt.current =
      at >= lanes && at <= scroll.clientWidth ? at : (lanes + scroll.clientWidth) / 2;
    setScale(next);
  };
  useLayoutEffect(() => {
    if (playheadAt.current === null) return;
    viewport.current!.scrollLeft += playheadX() - playheadAt.current;
    playheadAt.current = null;
  }, [scale]);
  useLayoutEffect(() => {
    const scroll = viewport.current!;
    const heading = label.current!;
    const measure = () => {
      const style = getComputedStyle(scroll);
      const width =
        scroll.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const label = heading.getBoundingClientRect().width;
      setDimensions({ width, label });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(heading);
    return () => observer.disconnect();
  }, []);
  // The ruler renders only the frames near the viewport, one viewport of margin each side, so a
  // frame-stepped ruler over a long sequence stays a handful of nodes.
  const [scrollLeft, setScrollLeft] = useState(0);
  useEffect(() => {
    const scroll = viewport.current!;
    const follow = () => setScrollLeft(scroll.scrollLeft);
    scroll.addEventListener('scroll', follow, { passive: true });
    return () => scroll.removeEventListener('scroll', follow);
  }, []);
  const visible = {
    from: Math.max(0, ((scrollLeft - dimensions.label - dimensions.width) / scale) * fps),
    to: Math.min(
      seconds * fps,
      ((scrollLeft - dimensions.label + 2 * dimensions.width) / scale) * fps,
    ),
  };
  return {
    viewport,
    label,
    playhead,
    minScale,
    maxScale,
    scale,
    setScale,
    zoom,
    visible,
    width: dimensions.label + seconds * scale,
  };
}

/** A layout-dependent character, never a browser chord or text entered into an editor. */
export function runTimelineZoomKey(
  event: globalThis.KeyboardEvent,
  zoom: ReturnType<typeof useTimelineScale>['zoom'] | null,
) {
  if (event.key !== '=' && event.key !== '-' && event.key !== '\\') return false;
  if (
    !zoom ||
    event.defaultPrevented ||
    event.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  )
    return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (
    target?.isContentEditable ||
    target?.closest(
      'textarea, select, input:not([type="range"]), [role="textbox"], [role="dialog"], dialog, [role="menu"], [data-slot="select-content"], [data-slot="select-trigger"]',
    )
  )
    return false;
  event.preventDefault();
  zoom(event.key === '=' ? 1 : event.key === '-' ? -1 : 'fit');
  return true;
}

export function TimelineScale({
  minScale,
  maxScale,
  scale,
  setScale,
  disabled,
}: Pick<ReturnType<typeof useTimelineScale>, 'minScale' | 'maxScale' | 'scale' | 'setScale'> & {
  disabled?: boolean;
}) {
  return (
    <label className="timeline-scale">
      Timeline scale
      <input
        aria-label="Timeline scale"
        type="range"
        min={minScale}
        max={maxScale}
        step="any"
        value={scale}
        disabled={disabled}
        aria-valuetext={`${(scale / minScale).toFixed(1)} times fit`}
        onChange={(event) => setScale(Number(event.target.value))}
      />
    </label>
  );
}

// Pixels a press may travel and still be a click that only selects.
const DRAG_THRESHOLD = 4;
const ARROWS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

// Frames an arrow key moves a zoom: one, or ten with Shift. Any other key, or an arrow with Alt,
// Ctrl or Meta held, gives zero and is left to the editor's shortcuts.
const arrowStep = (event: {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}) =>
  (ARROWS[event.key] ?? 0) *
  (event.shiftKey ? 10 : 1) *
  Number(![event.altKey, event.ctrlKey, event.metaKey].some(Boolean));

/** What a drag or key press may ask of a zoom: both land on a frame, and overwrite what they cover. */
export type ZoomEdits = {
  move: (id: string, start: number) => void;
  resize: (id: string, edge: 'left' | 'right', frame: number) => void;
  /** Commit a ramp drag without moving or resizing the region. */
  ramp: (zoom: Zoom) => void;
};

// The state of an edge-grip drag on one lane item (a zoom or a caption). A press follows the
// pointer past the threshold, previews the span `kept` says the edge would leave, drawn over the
// items it will overwrite, and commits once on release; Escape or a taken-over pointer ends it
// with no commit.
function useEdgeDrag(
  zoom: Item,
  kept: (edge: 'left' | 'right', wanted: number) => Span,
  duration: number,
  onResize?: (id: string, edge: 'left' | 'right', frame: number) => void,
) {
  const [sized, setSized] = useState<Span>(); // → previewed span
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const dragEdge = (edge: 'left' | 'right', grip: HTMLElement, down: globalThis.PointerEvent) => {
    const lane = grip.closest('.zoom-lane')!.getBoundingClientRect();
    const from = edge === 'left' ? zoom.start : zoom.start + zoom.duration; // → frame
    let wanted: number | undefined;
    stop.current = bindDrag(grip, down, {
      threshold: DRAG_THRESHOLD,
      cancelOnEscape: true,
      onMove: ({ x }) => {
        wanted = from + ((x - down.clientX) / lane.width) * duration;
        setSized(kept(edge, wanted));
      },
      onEnd: (_event, canceled) => {
        setSized(undefined);
        if (!canceled && wanted !== undefined) onResize?.(zoom.id, edge, wanted);
      },
    });
  };
  return { sized, dragEdge };
}

type Span = { start: number; duration: number };
type Item = Span & { id: string };

// The span a zoom is being dragged to: an edge-resize preview wins over a body-move preview.
const dragSpan = (zoom: Span, moved?: number, sized?: Span): Span | undefined =>
  sized ?? (moved === undefined ? undefined : { start: moved, duration: zoom.duration });

// A zoom block's inline geometry and cursor. A dragged zoom draws over the zooms it will overwrite.
function zoomStyle(zoom: Span, duration: number, span?: Span): CSSProperties {
  const { start, duration: length } = span ?? zoom;
  const style: CSSProperties = {
    left: `${(start / duration) * 100}%`,
    width: `${(length / duration) * 100}%`,
    cursor: 'grab',
    touchAction: 'none',
  };
  return span ? { ...style, cursor: 'grabbing', zIndex: 1 } : style;
}

// One edge grip of a zoom or caption: a press selects it and a drag, or an arrow key (a frame,
// ten with Shift), moves that edge.
function ZoomGrip({
  edge,
  zoom,
  noun = 'zoom',
  duration,
  dragEdge,
  onSelect,
  onResize,
}: {
  edge: 'left' | 'right';
  zoom: Item;
  noun?: string;
  duration: number;
  onSelect: (id: string) => void;
  dragEdge: (edge: 'left' | 'right', grip: HTMLElement, down: globalThis.PointerEvent) => void;
  onResize?: (id: string, edge: 'left' | 'right', frame: number) => void;
}) {
  const at = edge === 'left' ? zoom.start : zoom.start + zoom.duration; // → frame
  return (
    <span
      className={`zoom-grip ${edge}`}
      role="slider"
      tabIndex={0}
      aria-label={`Resize ${noun} ${edge} edge`}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={at}
      onKeyDown={(event) => {
        const step = arrowStep(event);
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        onResize?.(zoom.id, edge, at + step);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // The grip is its own drag: the body's move must not start under it. A drag swallows the
        // click that would select, so a press selects, as a clip's grip does.
        event.stopPropagation();
        onSelect(zoom.id);
        dragEdge(edge, event.currentTarget, event.nativeEvent);
      }}
    />
  );
}

// Trims the clip with this id, if it still exists, within its current bounds.
function trimById(
  { onTrim, clips, assets }: { onTrim: OnTrim | undefined; clips: Clip[]; assets: Asset[] },
  clipId: string,
  edge: 'left' | 'right',
  delta: number,
) {
  const clip = clips.find((c) => c.id === clipId);
  if (!clip) return;
  const asset = assets.find((a) => a.id === clip.assetId);
  commitTrim(onTrim, clip, edge, delta, trimBounds(clip, asset?.duration));
}

// Follows one primary-button press on a trim grip in frames, lane-relative so an edge scroll keeps
// the math. It previews each move, auto-scrolls near the viewport edges and commits on release;
// Escape and pointercancel commit nothing.
function followTrim(
  event: PointerEvent<HTMLElement>,
  duration: number,
  on: {
    start: () => void;
    preview: (delta: number) => void;
    clear: () => void;
    commit: (delta: number) => void;
  },
) {
  const lane = event.currentTarget.closest('.timeline-lane');
  if (event.button !== 0 || !lane) return;
  event.preventDefault();
  event.stopPropagation();
  on.start();
  const at = (x: number) => {
    const rect = lane.getBoundingClientRect();
    return ((x - rect.left) / rect.width) * duration;
  };
  const from = at(event.clientX);
  let x = event.clientX;
  const follow = () => on.preview(at(x) - from);
  const scroll = createAutoScroll({ edge: 40, speed: 14, onScroll: follow });
  on.preview(0);
  bindDrag(event.currentTarget, event.nativeEvent, {
    cancelOnEscape: true,
    onMove: (sample) => {
      x = sample.x;
      scroll.update(sample.x, sample.y);
      follow();
    },
    onEnd: (up, canceled) => {
      scroll.stop();
      on.clear();
      if (!canceled) on.commit(at(up.clientX) - from);
    },
  });
}

// One trim grip: arrows nudge its edge a frame, or ten with Shift, and a drag trims it.
function TrimGrip({
  clip,
  edge,
  bounds,
  duration,
  disabled,
  clips,
  assets,
  onTrim,
  onSelect,
  onPreview,
}: {
  clip: Clip;
  edge: 'left' | 'right';
  bounds: TrimBounds;
  duration: number;
  disabled: boolean;
  clips: Clip[];
  assets: Asset[];
  onTrim?: OnTrim;
  onSelect: (id: string) => void;
  onPreview: (drag: { clipId: string; edge: 'left' | 'right'; delta: number } | undefined) => void;
}) {
  // A release trims the clip as the newest render has it, so a split, undo or delete made while
  // the grip is held is never overwritten by a copy taken at pointerdown.
  const latest = useRef({ onTrim, clips, assets });
  useLayoutEffect(() => {
    latest.current = { onTrim, clips, assets };
  });
  return (
    <span
      inert={disabled}
      className={`clip-grip ${edge}`}
      role="slider"
      tabIndex={0}
      aria-label={`Trim ${edge} edge`}
      aria-valuemin={0}
      aria-valuemax={clip.start + clip.duration}
      aria-valuenow={edge === 'left' ? clip.start : clip.start + clip.duration}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        event.stopPropagation();
        const step = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 10 : 1);
        commitTrim(onTrim, clip, edge, step, bounds);
      }}
      onPointerDown={(event) =>
        followTrim(event, duration, {
          start: () => onSelect(clip.id),
          preview: (delta) => onPreview({ clipId: clip.id, edge, delta }),
          clear: () => onPreview(undefined),
          commit: (delta) =>
            trimById(
              { ...latest.current, onTrim: (c) => latest.current.onTrim?.(c, true) },
              clip.id,
              edge,
              delta,
            ),
        })
      }
    />
  );
}

// A lane block's body drag. A press past the threshold previews the start `landed` says the move
// would leave, and release moves the item there and selects it; Escape ends it with no move.
function useBodyDrag(
  zoom: Item,
  landed: (wanted: number) => number,
  duration: number,
  onMove: ((id: string, start: number) => void) | undefined,
  onSelect: (id: string) => void,
) {
  // The previewed start once a drag passes the threshold.
  const [preview, setPreview] = useState<number>();
  // Ends the live drag without committing, for a lost pointer capture.
  const stopDrag = useRef<(() => void) | null>(null);
  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      // Safari does not focus a clicked button; keyboard moves continue from the dragged block.
      event.currentTarget.focus({ preventScroll: true });
      const x = event.clientX;
      const width = event.currentTarget.parentElement!.getBoundingClientRect().width;
      let moved: number | undefined;
      stopDrag.current = bindDrag(event.currentTarget, event.nativeEvent, {
        threshold: DRAG_THRESHOLD,
        cancelOnEscape: true,
        onMove: (sample) => {
          moved = landed(zoom.start + ((sample.x - x) / width) * duration); // → frame
          setPreview(moved);
        },
        // A drag swallows its click, so it selects the block itself, as the click did.
        onEnd: (_up, canceled) => {
          stopDrag.current = null;
          setPreview(undefined);
          if (moved === undefined) return;
          if (!canceled) onMove?.(zoom.id, moved);
          onSelect(zoom.id);
        },
      });
    },
    onLostPointerCapture: () => {
      stopDrag.current?.();
      stopDrag.current = null;
      setPreview(undefined);
    },
  };
  return { preview, handlers };
}

// One zoom region: a click selects it, and a drag past the threshold or an arrow key moves it.
function ZoomBlock({
  zoom,
  zooms,
  duration,
  selected,
  onSelect,
  onMove,
  onResize,
  onRamp,
}: {
  zoom: Zoom;
  zooms: Zoom[];
  duration: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onMove?: (id: string, start: number) => void;
  onResize?: (id: string, edge: 'left' | 'right', frame: number) => void;
  onRamp?: ZoomEdits['ramp'];
}) {
  // Release overwrites the zooms the dragged block covers.
  const { preview, handlers } = useBodyDrag(
    zoom,
    (wanted) => moveZoom(zooms, zoom.id, wanted, duration).find((z) => z.id === zoom.id)!.start,
    duration,
    onMove,
    onSelect,
  );
  const { sized, dragEdge } = useEdgeDrag(
    zoom,
    (edge, wanted) => {
      const { start, duration: length } = resizeZoom(zooms, zoom.id, edge, wanted, duration).find(
        (z) => z.id === zoom.id,
      )!;
      return { start, duration: length };
    },
    duration,
    onResize,
  );
  const [heldRamp, setHeldRamp] = useState<Zoom>();
  const stopRamp = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRamp.current?.(), []);
  const tentative = { ...zoom, ...heldRamp, ...sized };
  const length = tentative.duration;
  // An instant zoom plays no ramps, so its hold is drawn over the whole region.
  const ramps = tentative.instant ? { rampIn: 0, rampOut: 0 } : zoomRamps(tentative);
  const enter = (ramps.rampIn / length) * 100;
  const exit = 100 - (ramps.rampOut / length) * 100;
  const style = {
    ...zoomStyle(zoom, duration, dragSpan(zoom, preview, sized)),
    '--ramp-in': `${enter}%`,
    '--ramp-out': `${exit}%`,
  };
  return (
    <button
      aria-label="Select zoom"
      className={`zoom-block ${selected ? 'selected' : ''}`}
      data-instant={zoom.instant}
      data-ramp-editable={Boolean(onRamp)}
      style={style}
      onClick={() => onSelect(zoom.id)}
      onKeyDown={(event) => {
        const step = arrowStep(event);
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        onMove?.(zoom.id, zoom.start + step);
      }}
      {...handlers}
    >
      {/* The hold is the solid, labelled full-zoom span; each ramp fades out from it to the
          region's edge, drawn by the block's own background. */}
      <span className="zoom-hold">
        <ZoomIn size={12} />
        <span>{zoom.scale.toFixed(1)}× zoom</span>
      </span>
      {(['rampIn', 'rampOut'] as const).map((side) => (
        <i
          key={side}
          aria-hidden="true"
          className="zoom-ramp-grip"
          data-ramp={side}
          style={{ left: `${side === 'rampIn' ? enter : exit}%` }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            const down = event.clientX;
            const lane = event.currentTarget.closest('.zoom-lane')!.getBoundingClientRect();
            const direction = side === 'rampIn' ? 1 : -1;
            let edited = zoom;
            stopRamp.current = bindDrag(event.currentTarget, event.nativeEvent, {
              threshold: DRAG_THRESHOLD,
              cancelOnEscape: true,
              onMove: ({ x }) => {
                const delta = Math.round(((x - down) / lane.width) * duration) * direction;
                edited = withZoomRamp(zoom, side, ramps[side] + delta);
                setHeldRamp(edited);
              },
              onEnd: (_up, canceled) => {
                stopRamp.current = null;
                setHeldRamp(undefined);
                if (!canceled && edited !== zoom) onRamp?.(edited);
              },
            });
          }}
        />
      ))}
      {(['left', 'right'] as const).map((edge) => (
        <ZoomGrip
          key={edge}
          edge={edge}
          zoom={zoom}
          duration={duration}
          dragEdge={dragEdge}
          onSelect={onSelect}
          onResize={onResize}
        />
      ))}
    </button>
  );
}

// The zoom row's lane: one block per zoom the sequence reaches, or a hint while there are none.
// A zoom past the end stays in `zooms`, so a drag still sees the whole list, but is not drawn.
function ZoomLane({
  zooms,
  duration,
  selected,
  onSelect,
  onMove,
  onResize,
  onRamp,
}: {
  zooms: Zoom[];
  duration: number;
  selected: string;
  onSelect: (id: string) => void;
  onMove?: (id: string, start: number) => void;
  onResize?: (id: string, edge: 'left' | 'right', frame: number) => void;
  onRamp?: ZoomEdits['ramp'];
}) {
  const shown = shownZooms(zooms, duration);
  return (
    <div className="zoom-lane timeline-lane">
      {shown.map((zoom) => (
        <ZoomBlock
          key={zoom.id}
          zoom={zoom}
          zooms={zooms}
          duration={duration}
          selected={selected === zoom.id}
          onSelect={onSelect}
          onMove={onMove}
          onResize={onResize}
          onRamp={onRamp}
        />
      ))}
      {!shown.length && <span className="lane-hint">Add a zoom to bring the details closer</span>}
    </div>
  );
}

/**
 * The caption lane: its items, and what a drag, key or Razor click may ask of one. A caption's ID
 * is only unique among captions, so an editor that keeps captions apart from clips gives the
 * lane its own `selected` ID and `onSelect`; without them the timeline's own are used.
 */
export type CaptionLane = {
  items: Caption[];
  edits: CaptionEdits;
  selected?: string;
  onSelect?: (id: string) => void;
};

/** What a drag, a key press or a Razor click may ask of a caption; each lands on a frame. */
export type CaptionEdits = {
  move: (id: string, start: number) => void;
  resize: (id: string, edge: 'left' | 'right', frame: number) => void;
  /** Cut a caption in two at a frame inside it; no change when the frame is not inside. */
  split: (id: string, frame: number) => void;
};

// Whether a key goes down by itself: not a repeat, and with no Shift, Alt, Ctrl or Cmd held.
const pressedAlone = (event: KeyboardEvent<HTMLElement>) =>
  ![event.repeat, event.shiftKey, event.altKey, event.ctrlKey, event.metaKey].some(Boolean);

// An unmodified, non-repeating `S` cuts a caption at the playhead; with Ctrl, Cmd, Alt or Shift it
// belongs to the browser or the app (Save). Reports whether the key was that.
function cutKey(
  event: KeyboardEvent<HTMLElement>,
  caption: Caption,
  frame: number,
  edits: CaptionEdits,
): boolean {
  if (event.key.toLowerCase() !== 's' || !pressedAlone(event)) return false;
  event.preventDefault();
  event.stopPropagation();
  edits.split(caption.id, frame);
  return true;
}

// Arrows move a caption a frame, ten with Shift.
function moveKey(event: KeyboardEvent<HTMLElement>, caption: Caption, edits: CaptionEdits) {
  const step = arrowStep(event);
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  edits.move(caption.id, caption.start + step);
}

// The frame a Razor click cuts at; a keyboard press has none and selects instead.
const cutFrame = (event: MouseEvent<HTMLElement>, duration: number) =>
  event.detail ? razorAt(event, [], duration) : undefined;

// The span an edge resize would leave the caption.
function resized(
  items: Caption[],
  caption: Caption,
  edge: 'left' | 'right',
  wanted: number,
  total: number,
) {
  const { start, duration } = resizeCaption(items, caption.id, edge, wanted, total).find(
    (c) => c.id === caption.id,
  )!;
  return { start, duration };
}

// One caption: a zoom's block with its text for a label. Arrows move it, its grips resize it, `S`
// cuts it at the playhead and, while Razor is armed, a click cuts it where it was clicked.
function CaptionBlock({
  caption,
  items,
  duration,
  frame,
  selected,
  razor,
  onSelect,
  edits,
}: {
  caption: Caption;
  items: Caption[];
  duration: number;
  frame: number;
  selected: boolean;
  razor: boolean;
  onSelect: (id: string) => void;
  edits: CaptionEdits;
}) {
  const { preview, handlers } = useBodyDrag(
    caption,
    (wanted) =>
      moveCaption(items, caption.id, wanted, duration).find((c) => c.id === caption.id)!.start,
    duration,
    edits.move,
    onSelect,
  );
  const { sized, dragEdge } = useEdgeDrag(
    caption,
    (edge, wanted) => resized(items, caption, edge, wanted, duration),
    duration,
    edits.resize,
  );
  // No ramps: the hold fills the whole block.
  const style = {
    ...zoomStyle(caption, duration, dragSpan(caption, preview, sized)),
    '--ramp-in': '0%',
    '--ramp-out': '100%',
  };
  const line = caption.text.replace(/\s+/g, ' ');
  const label = caption.speaker ? `${caption.speaker}: ${line}` : line;
  return (
    <button
      aria-label={`Select caption: ${line}`}
      title={label}
      className={`zoom-block caption-block ${selected ? 'selected' : ''}`}
      data-instant="true"
      style={style}
      onClick={(event) => {
        // A still Razor click cuts; a keyboard press or a drag selects, as a clip does.
        const at = razor ? cutFrame(event, duration) : undefined;
        if (at === undefined) onSelect(caption.id);
        else edits.split(caption.id, at);
      }}
      onKeyDown={(event) => {
        if (!cutKey(event, caption, frame, edits)) moveKey(event, caption, edits);
      }}
      {...handlers}
    >
      <span className="zoom-hold">
        <span>{label}</span>
      </span>
      {(['left', 'right'] as const).map((edge) => (
        <ZoomGrip
          key={edge}
          edge={edge}
          zoom={caption}
          noun="caption"
          duration={duration}
          dragEdge={dragEdge}
          onSelect={onSelect}
          onResize={edits.resize}
        />
      ))}
    </button>
  );
}

// The caption row: its label and a lane with one block per caption, or a hint while there are
// none. No row at all while the edit has no captions.
function CaptionRow({
  captions,
  duration,
  frame,
  selected,
  razor,
  onSelect,
}: {
  captions?: CaptionLane;
  duration: number;
  frame: number;
  selected: string;
  razor: Razor['cut'];
  onSelect: (id: string) => void;
}) {
  if (!captions) return null;
  const { items, edits } = captions;
  const select = captions.onSelect ?? onSelect;
  return (
    <>
      <div className="track-label zoom-label caption-label">
        <CaptionsIcon size={14} />
        <span>Captions</span>
      </div>
      <div className="zoom-lane caption-lane timeline-lane">
        {items.map((caption) => (
          <CaptionBlock
            key={caption.id}
            caption={caption}
            items={items}
            duration={duration}
            frame={frame}
            selected={(captions.selected ?? selected) === caption.id}
            razor={!!razor}
            onSelect={select}
            edits={edits}
          />
        ))}
        {!items.length && <span className="lane-hint">Create captions from a transcript</span>}
      </div>
    </>
  );
}

/** What the Razor tool does; both are absent while it is not armed. */
type Razor = {
  cut?: (clipId: string, frame: number) => void;
  /** The pointer is over a cuttable frame, which the playhead follows. */
  hover?: (frame: number) => void;
};
const NO_RAZOR: Razor = {};
// A timeline clip's accessible name: its media, its start, and whether it is hidden.
const clipLabel = (clip: Clip, name = 'Missing media') =>
  `${name} at ${(clip.start / FPS).toFixed(1)} seconds${clip.hidden ? ', hidden' : ''}`;

// What a clip's context menu acts on; one menu serves every clip. `sync` is whether the clip is
// among the two or more clips picked for Sync with timecode.
type ClipMenu = { id: string; hidden: boolean; locked: boolean; sync: boolean };

/** The clips picked for Sync with timecode, and the gesture that toggles a clip into them. */
type Multi = { ids: string[]; onToggle: (id: string) => void };

/** The one place that says which press toggles a clip into the sync selection: Shift, Ctrl or Cmd. */
const isPick = (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
  event.shiftKey || event.ctrlKey || event.metaKey;

const picked = (multi: Multi | undefined, id: string) => !!multi?.ids.includes(id);
// Drawn selected: the primary selection, or a clip picked for sync.
const chosen = (selected: string, multi: Multi | undefined, id: string) =>
  selected === id || picked(multi, id);
// Whether the clip's menu may sync: two or more clips are picked and this one is among them.
const syncable = (multi: Multi | undefined, id: string) =>
  (multi?.ids.length ?? 0) > 1 && picked(multi, id);
// A Shift, Ctrl or Cmd press picks the clip instead of selecting it; Razor keeps its click.
function pickClick(
  multi: Multi | undefined,
  razor: boolean,
  event: Parameters<typeof isPick>[0],
  id: string,
) {
  if (!multi || razor || !isPick(event)) return false;
  multi.onToggle(id);
  return true;
}
// A click that is not a cut selects the clip, unless it picks it for sync.
function selectOrPick(
  multi: Multi | undefined,
  razor: boolean,
  event: Parameters<typeof isPick>[0],
  id: string,
  onSelect: (id: string) => void,
) {
  if (!pickClick(multi, razor, event, id)) onSelect(id);
}

/**
 * Wraps a Timeline so each clip opens a context menu (right-click or Shift+F10): hide or show
 * that clip, disabled on a locked lane, and with `onSync`, Sync with timecode and Sync with audio
 * waveforms, which need two or more clips picked, the clicked one among them, then Cut to active
 * speaker over the whole stringout. A Timeline outside it has no clip menu.
 */
export function ClipHideMenu({
  onToggle,
  onSync,
  onActiveSpeaker,
  children,
}: {
  onToggle: (id: string) => void;
  onSync?: (id: string, mode: SyncMode) => void;
  onActiveSpeaker: () => void;
  children: ReactNode;
}) {
  return (
    <Menu>
      {children}
      <MenuContent<ClipMenu> className="select-menu clip-menu" collisionPadding={8}>
        {({ payload }) =>
          payload && (
            <>
              <MenuItem disabled={payload.locked} onSelect={() => onToggle(payload.id)}>
                {payload.hidden ? 'Show clip' : 'Hide clip'}
              </MenuItem>
              {onSync && (
                <>
                  <MenuItem
                    disabled={!payload.sync}
                    onSelect={() => onSync(payload.id, 'timecode')}
                  >
                    Sync with timecode
                  </MenuItem>
                  <MenuItem disabled={!payload.sync} onSelect={() => onSync(payload.id, 'audio')}>
                    Sync with audio waveforms
                  </MenuItem>
                </>
              )}
              <MenuItem onSelect={onActiveSpeaker}>Cut to active speaker</MenuItem>
            </>
          )
        }
      </MenuContent>
    </Menu>
  );
}

// The chapters as flags on the ruler: a press seeks to one and selects it.
function ChapterFlags({
  chapters = [],
  selected,
  duration,
  onSeek,
  onSelect,
  pick,
}: {
  chapters?: Chapter[];
  selected: string;
  duration: number;
  onSeek: (frame: number) => void;
  onSelect: (id: string) => void;
  /** An editor that keeps chapters apart from clips selects them here, so a clip that carries a
   * chapter's ID is not selected with it. */
  pick?: { selected: string; onSelect: (id: string) => void };
}) {
  return chapters.map((chapter) => (
    <button
      key={chapter.frame}
      type="button"
      className="chapter-flag"
      aria-label={`Chapter ${chapter.title} at ${timecode(chapter.frame)}`}
      aria-pressed={(pick?.selected ?? selected) === chapterId(chapter)}
      title={`${chapter.title} · ${timecode(chapter.frame)}`}
      style={{ left: `${(chapter.frame / duration) * 100}%` }}
      onClick={() => {
        onSeek(chapter.frame);
        (pick?.onSelect ?? onSelect)(chapterId(chapter));
      }}
    />
  ));
}

/** Hands the editor's `-`/`=`/`\` keys the scale step while clips exist, through the given ref. */
function useZoomRef(
  zoomRef: { current: ((command: 1 | -1 | 'fit') => void) | null } | undefined,
  zoomable: boolean,
  zoom: (command: 1 | -1 | 'fit') => void,
) {
  useLayoutEffect(() => {
    if (!zoomRef) return;
    zoomRef.current = zoomable ? zoom : null;
    return () => {
      zoomRef.current = null;
    };
  });
}

// The timeline's in/out points as ticks on the ruler. Display state only: nothing consumes the
// range yet, so the ticks are not interactive.
function RangePoints({
  points,
  duration,
}: {
  points?: { in: number | null; out: number | null };
  duration: number;
}) {
  return (['in', 'out'] as const).map((which) => {
    const at = points?.[which];
    if (at == null) return null;
    return (
      <span
        key={which}
        className={`range-point ${which}`}
        data-testid={`timeline-${which}-point`}
        aria-label={`Timeline ${which} at ${timecode(at)}`}
        style={{ left: `${(at / duration) * 100}%` }}
      />
    );
  });
}

// The suggested cuts as bands on the ruler, so where they fall reads at a glance. Not interactive.
function CutBands({ cuts = [], duration }: { cuts?: FrameRange[]; duration: number }) {
  return cuts.map((cut) => (
    <div
      key={`${cut.start}-${cut.end}`}
      className="cut-band"
      aria-hidden="true"
      style={{
        left: `${(cut.start / duration) * 100}%`,
        width: `${((cut.end - cut.start) / duration) * 100}%`,
      }}
    />
  ));
}

// The source frame at a video region's in-point, at one fixed size under its title band. Until
// that frame decodes it shows the frame it showed before, so a trim never flashes empty.
function ClipStill({ asset, frame }: { asset: Asset; frame: number }) {
  const [decoded, setDecoded] = useState(asset.thumbnail);
  useEffect(() => {
    if (asset.kind !== 'video' || !asset.url) return;
    let live = true;
    void stillAt(asset, frame).then((url) => live && setDecoded(url));
    return () => {
      live = false;
    };
  }, [asset, frame]);
  return (
    <img className="clip-still" src={asset.kind === 'video' ? decoded : asset.thumbnail} alt="" />
  );
}

/** Multitrack timeline with a frame-accurate ruler and waveform playback highlighting. */
export function Timeline({
  clips,
  assets,
  zooms,
  frame,
  duration,
  selected,
  onSelect,
  onSeek,
  headers,
  onTrim,
  razor = NO_RAZOR,
  drop,
  zoomEdits,
  zoomRef,
  ruler = {},
  // Not destructured by name: a sixteenth prop alone takes Timeline over Fallow's cognitive limit.
  ...rest
}: {
  clips: Clip[];
  assets: Asset[];
  zooms: Zoom[];
  frame: number;
  duration: number;
  selected: string;
  onSelect: (id: string) => void;
  onSeek: (frame: number) => void;
  headers: TrackHeaders;
  onTrim?: OnTrim;
  /** Set while the Razor tool is active: clicks cut a clip at the clicked frame instead of
   * selecting it. */
  razor?: Razor;
  /** The pool drag in progress, so lanes can say whether they would take it. */
  drop?: PoolDrag;
  /** Move a zoom, or one of its edges, to a timeline frame; it overwrites the zooms it covers. */
  zoomEdits?: ZoomEdits;
  /** The caption lane's items, and what a drag, key or Razor click may ask of one (each
   * overwrites the captions it covers). No lane while the edit has no captions. */
  captions?: CaptionLane;
  /** Filled with the keyboard scale step while clips exist, for the editor's `-` and `=` keys. */
  zoomRef?: { current: ((command: 1 | -1 | 'fit') => void) | null };
  /** What the ruler draws besides its marks: chapter flags, the timeline's in/out points, which
   * nothing consumes yet, and bands over the suggested cuts. */
  ruler?: {
    chapters?: Chapter[];
    points?: { in: number | null; out: number | null };
    cuts?: FrameRange[];
    /** Where the chapter flags select, when chapters have a selection of their own. */
    chapterPick?: { selected: string; onSelect: (id: string) => void };
  };
  /** The clips picked for Sync with timecode, drawn as selected beside the primary selection;
   * Shift, Ctrl or Cmd with a click toggles one in. */
  multi?: Multi;
}) {
  const { chapters, points, cuts } = ruler;
  const { registry, tracks, onToggleTrack, onMoveTrack, link, targets, onTarget, onHideTrack } =
    headers;
  const { cut: onRazor, hover: onRazorHover } = razor;
  const seconds = duration / FPS;
  const display = useTimelineScale(seconds);
  const { viewport, label, playhead, scale, zoom, visible, width } = display;
  const zoomable = clips.length > 0;
  useZoomRef(zoomRef, zoomable, zoom);
  // A drag names its clip by ID and trims the clip as it is now, so a split, undo or delete made
  // while a grip is held is never overwritten by a copy taken at pointerdown.
  const [drag, setDrag] = useState<{ clipId: string; edge: 'left' | 'right'; delta: number }>();
  const { pressX, move, preview, commit } = useClipPress(clips, onTrim);
  const shown = previewed(clips, link, move); // → Clip[] with a dragged clip where it would land
  const drifts = linkDrifts(shown, registry); // → clip ID → signed frames off its link's video
  const snapTargets = clips.flatMap((c) => [c.start, c.start + c.duration]);
  const zone = { drop, registry, clips, locked: tracks.locked, duration };
  const createRow = (kind: NewTrack) => (
    <div className="track-row create-row" key={`create-${kind}`}>
      <div className="track-label">
        <span title={CREATE[kind]}>{CREATE[kind]}</span>
      </div>
      <DropZone
        {...zone}
        target={{ create: kind }}
        className="timeline-lane create-lane"
        data-testid={`create-${kind}`}
        aria-label={`${CREATE[kind]}: drop a media pool item here`}
      >
        Drop to create
      </DropZone>
    </div>
  );
  const laneRow = (track: TrackDef) => {
    const { id } = track;
    const audio = track.kind === 'audio';
    return (
      <div className={`track-row track-${id}`} key={id}>
        <TrackHeader
          track={track}
          registry={registry}
          tracks={tracks}
          onToggleTrack={onToggleTrack}
          onMoveTrack={onMoveTrack}
          targeted={targets?.[track.kind === 'audio' ? 'audio' : 'video'] === id}
          onTarget={onTarget}
          onHideTrack={onHideTrack}
        />
        <DropZone
          {...zone}
          target={{ track: id }}
          className="timeline-lane"
          data-tool={onRazor ? 'razor' : 'select'}
          data-locked={tracks.locked.includes(id)}
          data-testid={`track-${id}`}
          data-track={id}
          onDoubleClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onSeek(
              Math.min(
                duration - 1,
                Math.max(0, Math.round(((event.clientX - rect.left) / rect.width) * duration)),
              ),
            );
          }}
        >
          {shown
            .filter((c) => c.track === id)
            .map((originalClip) => {
              const asset = assets.find((a) => a.id === originalClip.assetId);
              // A still has no source length to run out of; asset.duration is in frames.
              const bounds = trimBounds(originalClip, asset?.duration); // → TrimBounds
              const clip =
                drag?.clipId === originalClip.id
                  ? trimClip(originalClip, drag.edge, drag.delta, bounds)
                  : originalClip;
              return (
                <MenuContextTrigger
                  key={clip.id}
                  payload={{
                    id: clip.id,
                    hidden: !!clip.hidden,
                    locked: tracks.locked.includes(id),
                    sync: syncable(rest.multi, clip.id),
                  }}
                  className="clip-menu-area"
                >
                  <AgentClip
                    clipId={clip.id}
                    track={clip.track}
                    start={clip.start}
                    duration={clip.duration}
                    offset={clip.offset}
                    className={`timeline-clip ${chosen(selected, rest.multi, clip.id) ? 'selected' : ''}`}
                    data-hidden={clip.hidden}
                    aria-label={clipLabel(clip, asset?.name)}
                    aria-pressed={chosen(selected, rest.multi, clip.id)}
                    data-clip={clip.id}
                    onPointerDown={(event) => {
                      pressX.current = event.clientX;
                      dragClip(event, clip, duration, {
                        held: !onRazor && !tracks.locked.includes(id),
                        group: movesLink(clip, link),
                        lane: (x, y) => laneAt(registry, tracks.locked, x, y, track.kind),
                        select: () => onSelect(clip.id),
                        preview,
                        commit,
                      });
                    }}
                    onPointerMove={hoverCut(
                      onRazorHover,
                      tracks.locked.includes(id),
                      clip,
                      snapTargets,
                      duration,
                    )}
                    onClick={(event) => {
                      const at = onRazor
                        ? razorFrame(event, pressX.current, snapTargets, duration)
                        : null;
                      if (at === null)
                        selectOrPick(rest.multi, !!onRazor, event, clip.id, onSelect);
                      else onRazor?.(clip.id, at);
                    }}
                    style={{
                      left: `${(clip.start / duration) * 100}%`,
                      width: `${(clip.duration / duration) * 100}%`,
                    }}
                  >
                    <span className="clip-title">
                      <span className="clip-name">{asset?.name ?? 'Missing media'}</span>
                      <span className="clip-length">{clock(clip.duration)}</span>
                      <Drift id={clip.id} drifts={drifts} />
                    </span>
                    {audio ? (
                      <Waveform
                        peaks={asset?.peaks ?? []}
                        offset={clip.offset}
                        duration={clip.duration}
                        gain={gainFactor(clip.gain)}
                        progress={(frame - clip.start) / clip.duration}
                      />
                    ) : (
                      // A start-trim drag keeps the committed frame; release swaps it once.
                      asset?.thumbnail && <ClipStill asset={asset} frame={originalClip.offset} />
                    )}
                    {!tracks.locked.includes(id) &&
                      (['left', 'right'] as const).map((edge) => (
                        <TrimGrip
                          key={edge}
                          clip={clip}
                          edge={edge}
                          bounds={bounds}
                          duration={duration}
                          disabled={!!onRazor}
                          clips={clips}
                          assets={assets}
                          onTrim={onTrim}
                          onSelect={onSelect}
                          onPreview={setDrag}
                        />
                      ))}
                  </AgentClip>
                </MenuContextTrigger>
              );
            })}
        </DropZone>
      </div>
    );
  };
  return (
    <>
      <TimelineScale {...display} disabled={!clips.length} />
      <div
        className="timeline-scroll"
        ref={viewport}
        data-testid="timeline-scroll"
        tabIndex={0}
        role="region"
        aria-label="Scrollable timeline"
        onKeyDown={(event) => {
          if (
            event.target === event.currentTarget &&
            [
              'ArrowLeft',
              'ArrowRight',
              'ArrowUp',
              'ArrowDown',
              'Home',
              'End',
              'PageUp',
              'PageDown',
            ].includes(event.key)
          )
            event.stopPropagation();
        }}
      >
        <div className="timeline-grid" style={{ width, minWidth: '100%' }}>
          <div className="ruler-label" ref={label}>
            <span>TRACKS</span>
            <LinkToggle link={link} />
          </div>
          <div className="ruler">
            {rulerMarks(duration, scale, visible).map((mark) => (
              <span
                key={mark}
                data-end={mark === duration || undefined}
                style={{ left: `${(mark / duration) * 100}%` }}
              >
                {mark % FPS ? timecode(mark) : clock(mark)}
              </span>
            ))}
            <ChapterFlags
              chapters={chapters}
              selected={selected}
              duration={duration}
              onSeek={onSeek}
              onSelect={onSelect}
              pick={ruler.chapterPick}
            />
            <CutBands cuts={cuts} duration={duration} />
            <RangePoints points={points} duration={duration} />
            <div
              className="ruler-playhead"
              aria-hidden="true"
              style={{ left: `${(frame / duration) * 100}%` }}
            />
            <input
              aria-label="Timeline playhead"
              type="range"
              min="0"
              max={duration - 1}
              value={frame}
              // The native thumb's center travels from frame zero to the last frame, not duration.
              style={{ width: `calc(${((duration - 1) / duration) * 100}% + 12px)` }}
              onChange={(event) => onSeek(Number(event.target.value))}
            />
          </div>
          <div className="track-label zoom-label">
            <ZoomIn size={14} />
            <span>Zooms</span>
          </div>
          <ZoomLane
            zooms={zooms}
            duration={duration}
            selected={selected}
            onSelect={onSelect}
            onMove={zoomEdits?.move}
            onResize={zoomEdits?.resize}
            onRamp={zoomEdits?.ramp}
          />
          <CaptionRow
            captions={rest.captions}
            duration={duration}
            frame={frame}
            selected={selected}
            razor={onRazor}
            onSelect={onSelect}
          />
          {createRow('screen')}
          {visualRows(registry).map(laneRow)}
          {createRow('background')}
          {audioRows(registry).map(laneRow)}
          {createRow('audio')}
          <div className="playhead-area">
            <div
              ref={playhead}
              className="playhead"
              style={{ left: `${(frame / duration) * 100}%` }}
            />
          </div>
        </div>
      </div>
    </>
  );
}
