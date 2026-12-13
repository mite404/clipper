import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import { toast } from '@ui-sdk/react/toast';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  Captions,
  Clapperboard,
  CornerUpLeft,
  Copy,
  Send,
  Crop,
  FolderOpen,
  Maximize2,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelBottomClose,
  PanelBottomOpen,
  Rows2,
  Pause,
  Play,
  Plus,
  Scissors,
  SkipBack,
  SkipForward,
  Slice,
  SlidersHorizontal,
  Trash2,
  Volume2,
  ZoomIn,
  Sparkles,
} from 'lucide-react';
import { CommandMenu } from './CommandMenu';
import { useSlides } from './slides';
import { Segmented } from './Segmented';
import { Composition } from './Composition';
import {
  Choice,
  FileDrop,
  IconButton,
  MediaLibrary,
  SlideCard,
  MeterLeds,
  PresenceChip,
  TranscriptPanel,
  Waveform,
  type TranscriptProps,
} from './components';
import {
  type Asset,
  DEFAULT_STILL_FRAMES,
  loadDemo,
  readBackgroundImage,
  readMedia,
  unreadableNamesake,
  type ReadOptions,
} from './media';
import { ClipHideMenu, CREATE, Timeline } from './Timeline';
import { SyncDialog } from './SyncDialog';
import {
  ActiveSpeakerDialog,
  reviewSpeakers,
  speakerEdit,
  speakerView,
  type SpeakerView,
} from './ActiveSpeakerDialog';
import { planActiveSpeaker } from './active-speaker';
import { useTimecodeSync } from './useTimecodeSync';
import { ClipEditContext } from './clip-primitive';
import { transcribe, type Transcript } from './transcribe';
import {
  DEFAULT_TRACKS,
  FPS,
  GAIN_LIMITS,
  OUTPUT_FPS,
  type Clip,
  type DropTarget,
  type NewTrack,
  type OutputFps,
  type Chapter,
  type Track,
  type TrackDef,
  type Zoom,
  insertClip,
  targetClips,
  liveTargets,
  sourceLanes,
  type Targets,
  lockedChange,
  moveTrack,
  toggleTrackHidden,
  clipPiece,
  overwrite,
  placeMedia,
  placeClip,
  lockedMember,
  memberClash,
  splitLinked,
  addChapter,
  chapterId,
  chapterList,
  clipAt,
  clock,
  editPoint,
  removeChapter,
  retitleChapter,
  setGain,
  setSizing,
  trackGain,
  scaleFromText,
  backgroundImage,
  isReferenced,
  removeBackgroundImage,
  setBackgroundImage,
  SCALE_LIMITS,
  shownChapters,
  shownZooms,
  timecode,
  trackNumber,
  trimTo,
  ZOOM_LIMITS,
  zoomsOverlap,
} from './timeline-model';
import { BackdropControls } from './BackdropControls';
import type { FrameRange } from './derive';
import { suggestedCuts } from './edit-suggestions';
import { rippleRemove } from './ripple-cuts';
import { rangeOfPoints, teaserOf, usedAssets } from './derive-project';
import { SuggestedCuts } from './SuggestedCuts';
import { TeaserTray } from './TeaserTray';
import { createCaptions, followCaptions, withCaptionItems } from './caption-edit';
import { moveCaption, resizeCaption, splitCaptionAt } from './captions';
import { Mixer, gesture, type Scrub } from './Mixer';
import { useMeterLevel } from './audio-meter';
import { BackgroundImageControl } from './BackgroundImage';
import { classifyChange, isCursorStep, sameCursor, type Gesture, type UndoStep } from './history';
import { PREVIEW_DIVISORS, savePreviewQuality, savedPreviewQuality } from './preview-quality';
import {
  ACTIONS,
  actionName,
  DEFAULT_BINDINGS,
  defaultKey,
  keyName,
  press,
  saveBindings,
  savedBindings,
  type ActionId,
  type Bindings,
} from './shortcuts';
import type { StepRange } from '@ui-sdk/core/number';
import { CameraRadius } from './CameraRadius';
import { scrub } from './scrub';
import {
  librarySizeWarning,
  serializeProject,
  parseProject,
  validateSources,
  type Edit,
} from './project';
import { ChapterControls } from './ChapterControls';
import { MaskControls } from './MaskControls';
import { ClipGain } from './ClipGain';
import { CursorControls, pickSidecar, readSidecar, showingClip } from './CursorControls';
import type { CursorTrack } from './cursor';
import { ZoomMotionControls } from './ZoomMotionControls';
import { moveZoom, resizeZoom, resolveZooms } from './zoom-generation';
import { screenTracks } from './cursor-render';
import { selectionOf, shows, type Block, type Selection } from './inspector-selection';
import {
  CORNERS,
  DEFAULT_PADDING,
  DEFAULT_PIP_SIZE,
  DEFAULT_SCREEN_SHARE,
  defaultMaskRect,
  maskRect,
  panelRadius,
  OUTPUT_SIZES,
  VERTICAL_OUTPUT,
  PADDING_MAX,
  PIP_SIZE_LIMITS,
  SCREEN_SHARE_LIMITS,
  STAGE,
  stageSize,
  stageValueFromText,
  withMaskBounds,
  type Layout,
  type Rect,
  type VideoTrack,
} from './stage';
import { useMediaDrawer } from './useMediaDrawer';
import { PanelResizeHandle, usePanelLayout } from './PanelResizeHandle';
import { AgentPanel } from './AgentPanel';
import { ImportProgressStrip, createImportStore, type ImportStore } from './ImportProgress';
import { cancelForOpen, timelineLines, useSession } from './agent';
import { Timecode, createFrameStore, useFrame, withFrame } from './frame-store';
import { mixAt, playSlices, stopSlices } from './scrub-audio';
import './styles.css';

const assistantToggle = () => document.querySelector<HTMLElement>('.assistant-toggle');

// Cmd+K cuts every unlocked track on a Mac; Alt+K does elsewhere, leaving Ctrl+K to the browser.
const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);

// A focused slider keeps its movement keys and ignores deletion; everything else is a shortcut.
const SLIDER_KEYS = [
  'delete',
  'backspace',
  'arrowleft',
  'arrowright',
  'arrowup',
  'arrowdown',
  'home',
  'end',
  'pageup',
  'pagedown',
];
// Saved track toggles compared as sets: their order carries no meaning.
const toggleTrack = (tracks: Track[], track: Track) =>
  tracks.includes(track) ? tracks.filter((t) => t !== track) : [...tracks, track];
const sameTracks = (a: Track[], b: Track[]) => [...a].sort().join() === [...b].sort().join();
// Why a sidecar read started at `request` cannot land, if it can: a newer read or a later cursor
// edit stamped its recording (`last`), or its source instance is gone.
function attachRefusal(request: number, stale: boolean, last = { at: 0, read: true }) {
  if (last.at > request) return last.read ? 'superseded' : 'changed';
  return stale ? 'changed' : undefined;
}

export const INITIAL_EDIT: Edit = {
  clips: [
    { id: 's1', assetId: 'landscape', track: 'screen', start: 0, duration: 180, offset: 0 },
    { id: 's2', assetId: 'landscape', track: 'screen', start: 180, duration: 180, offset: 210 },
    { id: 'c1', assetId: 'portrait', track: 'camera', start: 0, duration: 360, offset: 0 },
    { id: 'a1', assetId: 'voice', track: 'voice', start: 0, duration: 360, offset: 0 },
    { id: 'a2', assetId: 'music', track: 'music', start: 0, duration: 360, offset: 0 },
  ],
  zooms: [],
  // The camera crop sits high, so a tall source cropped into the PiP inset keeps the face. Side by
  // side's tall mask shows such a source's full height, so the anchor changes nothing there.
  layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 },
  tracks: DEFAULT_TRACKS,
};

// The status line for one import: the count of files read, then every failure by name.
// A picked file once read: the asset to add, or to put in place of `replaces`.
type Imported = { imported: Asset; replaces: Asset | null };

const importSummary = (added: number, relinked: string[], notes: (string | null)[]) =>
  [
    added ? `Imported ${added} local file${added === 1 ? '' : 's'}. Nothing uploaded.` : null,
    relinked.length ? `Relinked ${relinked.join(', ')}: its clips use the new file.` : null,
    ...notes,
  ]
    .filter(Boolean)
    .join(' ');

// (library, import) → the library with the import added, or swapped in for the asset it replaces
const placeAsset = (library: Asset[], { imported, replaces }: Imported): Asset[] =>
  replaces
    ? library.map((item) => (item.id === replaces.id ? imported : item))
    : [...library, imported];

// A file named like a source that can no longer be read replaces it and keeps its id, so the clips
// cut from it work again. It is refused when those clips would not fit the new file.
async function importOne(
  file: File,
  library: Asset[],
  edit: Edit,
  options: ReadOptions,
): Promise<Imported> {
  const replaces = (await unreadableNamesake(library, file.name)) ?? null;
  if (!replaces)
    return { imported: await readMedia(file, file.name, undefined, undefined, options), replaces };
  const imported = await readMedia(file, file.name, replaces.id, replaces.cursor, options);
  try {
    validateSources(edit, placeAsset(library, { imported, replaces }));
  } catch (error) {
    URL.revokeObjectURL(imported.url);
    throw error;
  }
  return { imported, replaces };
}

const reason = (error: unknown) => (error instanceof Error ? error.message : 'Unsupported file.');

// What one picked file came to: read, refused with a reason, or cut short by Cancel.
type Outcome = { done: Imported } | { failed: string } | 'cancelled';

async function importFile(
  file: File,
  position: number,
  library: Asset[],
  edit: Edit,
  importing: ImportStore,
  signal: AbortSignal,
): Promise<Outcome> {
  if (signal.aborted) return 'cancelled';
  importing.report(position, file.name, 0); // names the file before its first decoded buffer
  try {
    const onProgress = (ratio: number) => importing.report(position, file.name, ratio);
    return { done: await importOne(file, library, edit, { signal, onProgress }) };
  } catch (error) {
    if (signal.aborted) return 'cancelled';
    return { failed: `Could not import ${file.name}. ${reason(error)}` };
  }
}

/**
 * Reads the picked files one at a time, handing each to `onImported` as it lands. Cancel stops at
 * the file being read and keeps the ones before it.
 */
async function importAll(
  files: File[],
  io: {
    library: Asset[];
    edit: () => Edit;
    importing: ImportStore;
    onImported: (result: Imported) => void;
  },
) {
  const signal = io.importing.begin(files.length);
  const results: Imported[] = [];
  const failures: string[] = [];
  let library = io.library;
  let cancelled = false;
  for (const [position, file] of files.entries()) {
    const outcome = await importFile(file, position, library, io.edit(), io.importing, signal);
    if (outcome === 'cancelled') {
      cancelled = true;
      break;
    }
    if ('failed' in outcome) failures.push(outcome.failed);
    else {
      library = placeAsset(library, outcome.done);
      io.onImported(outcome.done);
      results.push(outcome.done);
    }
  }
  io.importing.end();
  return { results, failures, cancelled, library };
}

// A still owns timeline time, not a decoded source range. Match the portable 24-hour ceiling.
function stillFrames(value: string): number | null {
  const frames = Math.round(Number(value) * FPS);
  return frames >= 1 && frames <= 24 * 3600 * FPS ? frames : null;
}

// An unchanged value is not a commit: it reports nothing and records no step.
const commitIfChanged = (
  length: number,
  frames: number,
  onCommit: (frames: number) => string | null,
) => (length === frames ? null : onCommit(length));

function StillDuration({
  frames,
  max = 86400 * FPS,
  label,
  onCommit,
}: {
  frames: number;
  max?: number;
  label: string;
  onCommit: (frames: number) => string | null;
}) {
  const [draft, setDraft] = useState(String(Number((frames / FPS).toFixed(3))));
  const [previous, setPrevious] = useState(frames);
  const [error, setError] = useState<string | null>(null);
  if (previous !== frames) {
    setPrevious(frames);
    setDraft(String(Number((frames / FPS).toFixed(3))));
    setError(null);
  }
  return (
    <div className="source-range">
      <label>
        Duration{' '}
        <input
          aria-label={label}
          type="number"
          min={1 / FPS}
          max={max / FPS}
          step={1 / FPS}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={() => {
            const length = stillFrames(draft);
            const failure =
              length === null || length > max
                ? 'Still duration must be at least one frame and fit within the 24-hour timeline.'
                : commitIfChanged(length, frames, onCommit);
            setError(failure);
            setDraft(String(Number(((failure ? frames : length!) / FPS).toFixed(3))));
          }}
        />{' '}
        seconds
      </label>
      {error && (
        <span className="source-error" role="status">
          {error}
        </span>
      )}
    </div>
  );
}

function sourceRangeEnd(asset?: Asset): number {
  if (!asset) return 0;
  return asset.kind === 'image' ? DEFAULT_STILL_FRAMES : asset.duration;
}

// Tracks a source can be inserted onto: stills and audio keep to their kind, video goes anywhere.
// Display order: visual tracks front to back, then audio, the way the timeline lists them.
function sourceTracks(tracks: TrackDef[], kind?: Asset['kind']): TrackDef[] {
  const fits = tracks.filter(
    (t) => kind === 'video' || (t.kind === 'audio') === (kind === 'audio'),
  );
  return [
    ...fits.filter((t) => t.kind === 'visual').reverse(),
    ...fits.filter((t) => t.kind === 'audio'),
  ];
}

// A pointer on the mouse target → its percent of the screen mask, clamped to the mask.
const maskPoint = (event: ReactPointerEvent<HTMLElement>) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const percent = (value: number) => Math.max(0, Math.min(100, Math.round(value * 100)));
  return {
    x: percent((event.clientX - rect.left) / rect.width),
    y: percent((event.clientY - rect.top) / rect.height),
  };
};
const labelOf = (tracks: TrackDef[], id: Track) => tracks.find((t) => t.id === id)?.label ?? id;

function resizeStill(edit: Edit, clip: Clip, duration: number): Edit {
  const next = edit.clips.find(
    (c) => c.track === clip.track && c.start > clip.start && c.start < clip.start + duration,
  );
  if (next)
    throw new Error('Still duration would overlap the following clip. No clips were changed.');
  return { ...edit, clips: edit.clips.map((c) => (c.id === clip.id ? { ...c, duration } : c)) };
}

// What placement needs of a source: whole video and audio ranges, a still's default duration.
const placed = (asset: Asset) => ({
  assetId: asset.id,
  kind: asset.kind,
  hasAudio: asset.hasAudio,
  duration: sourceRangeEnd(asset),
});

const NO_TARGETS: Targets = { video: null, audio: null };

// Where a source can go: the lanes a drop could hover for one of its parts, then the tracks it
// could create.
function placeOptions(asset: Asset, tracks: TrackDef[]) {
  const creates: NewTrack[] = asset.kind === 'audio' ? ['audio'] : ['screen', 'background'];
  return [
    ...sourceTracks(tracks, asset.hasAudio ? asset.kind : 'image').map((t) => ({
      value: t.id,
      label: `${trackNumber(tracks, t.id)} · ${t.label}`,
    })),
    ...creates.map((kind) => ({ value: `new:${kind}`, label: CREATE[kind] })),
  ];
}

/** Keyboard placement of the selected pool source: the same command as a drop. */
function PlaceOnTimeline({
  asset,
  tracks,
  lane,
  onPlace,
}: {
  asset?: Asset;
  tracks: TrackDef[];
  /** The lane Insert would take first, the untouched choice here too. */
  lane: Track;
  onPlace: (target: DropTarget, seconds: number | null) => void;
}) {
  const [choice, setChoice] = useState('');
  const [seconds, setSeconds] = useState('');
  if (!asset) return null;
  const options = placeOptions(asset, tracks);
  // The lane Insert takes first, then the first option.
  const value = [choice, lane].find((v) => options.some((o) => o.value === v)) ?? options[0].value;
  return (
    <form
      className="place-control"
      onSubmit={(event) => {
        event.preventDefault();
        onPlace(
          value.startsWith('new:') ? { create: value.slice(4) as NewTrack } : { track: value },
          seconds === '' ? null : Number(seconds),
        );
      }}
    >
      <Choice label="Place onto" value={value} options={options} onChange={setChoice} />
      <input
        aria-label="Place at seconds"
        type="number"
        min={0}
        step="any"
        placeholder="Playhead"
        value={seconds}
        onChange={(e) => setSeconds(e.target.value)}
      />
      <button type="submit">Place on timeline</button>
    </form>
  );
}

function stillInsertionError(asset: Asset, edit: Edit, assets: Asset[]): string | null {
  if (asset.kind !== 'image') return null;
  try {
    validateSources(edit, assets);
  } catch (error) {
    return String(error);
  }
  return null;
}

type TranscriptionJob = { id: string; label: string; ratio: number; controller: AbortController };

// Why a source cannot be transcribed now, or undefined when it can.
const unavailable = (asset: Asset, running?: string) =>
  !asset.hasAudio
    ? 'This source has no audio track.'
    : running && running !== asset.id
      ? 'Another source is being transcribed.'
      : undefined;

// The footer status plus a toast: a success fades on its own, a failure stays until dismissed.
const announce = (setMessage: (text: string) => void, text: string, failed = false) => {
  setMessage(text);
  if (failed) toast.error(text, { duration: Infinity });
  else toast.success(text);
};
// The status line a finished, cancelled or failed transcription leaves.
const failure = (name: string, aborted: boolean, error: unknown) =>
  aborted
    ? 'Transcription cancelled.'
    : `Could not transcribe ${name}. ${error instanceof Error ? error.message : ''}`;
const success = (name: string, { segments }: Transcript) =>
  segments.length ? `Transcribed ${name}.` : `No speech found in ${name}.`;

// One source's transcript row, given the one transcription that may be running.
const transcriptRow = (
  asset: Asset,
  job: TranscriptionJob | null,
  start: (asset: Asset) => void,
): TranscriptProps => ({
  transcript: asset.transcript,
  job: job?.id === asset.id ? job : undefined,
  unavailable: unavailable(asset, job?.id),
  onTranscribe: () => start(asset),
  onCancel: () => job?.controller.abort(),
});

// One transcription at a time; its result lands on the source asset, as cursor data does.
function useTranscription(
  asset: Asset | undefined,
  setAssets: Dispatch<SetStateAction<Asset[]>>,
  setMessage: (message: string) => void,
): { row?: TranscriptProps; running: boolean; cancel: () => void } {
  const [job, setJob] = useState<TranscriptionJob | null>(null);
  const start = useCallback(
    async (target: Asset) => {
      const controller = new AbortController();
      const report = (label: string, ratio: number) =>
        setJob({ id: target.id, label, ratio, controller });
      report('Preparing audio', 0);
      try {
        const blob = await (await fetch(target.url)).blob();
        const transcript = await transcribe(blob, report, controller.signal);
        setAssets((all) => all.map((a) => (a.id === target.id ? { ...a, transcript } : a)));
        const done = success(target.name, transcript);
        announce(setMessage, done);
      } catch (error) {
        const text = failure(target.name, controller.signal.aborted, error);
        // A cancellation is status only; a failure also raises an error toast.
        if (controller.signal.aborted) setMessage(text);
        else announce(setMessage, text, true);
      } finally {
        setJob(null);
      }
    },
    [setAssets, setMessage],
  );
  const row = useMemo(
    () =>
      asset && asset.kind !== 'image' ? transcriptRow(asset, job, (a) => void start(a)) : undefined,
    [asset, job, start],
  );
  return { row, running: job !== null, cancel: () => job?.controller.abort() };
}

// A frame count as seconds to the millisecond, as the source range shows it.
const seconds = (frames: number) => Number((frames / FPS).toFixed(3));

type SourceRange = { start: number; end: number };

// The In point at a frame: never at or past the Out point.
const markIn = (range: SourceRange, frame: number): SourceRange => ({
  ...range,
  start: Math.max(0, Math.min(range.end - 1, frame)),
});

// The Out point includes the frame it is set on, so the end is the frame after it: the range
// keeps at least one frame and never runs past the source.
const markOut = (range: SourceRange, frame: number, length: number): SourceRange => ({
  ...range,
  end: Math.min(length, Math.max(range.start + 1, frame + 1)),
});

/** The source's mini playback bar: dragging it only seeks, and the In/Out range shows behind it. */
function SourceBar({
  duration,
  range,
  time,
  onTime,
}: {
  duration: number;
  range: SourceRange;
  /** The preview position and how to move it; without them the bar only shows the range. */
  time?: number;
  onTime?: (seconds: number) => void;
}) {
  const last = Math.max(1, duration - 1); // the slider stops a frame short of the end
  const at = (frame: number) => `${Math.min(100, (frame / last) * 100)}%`;
  return (
    <span className="source-bar">
      {onTime && (
        <input
          type="range"
          aria-label="Source preview position"
          min={0}
          max={(duration - 1) / FPS}
          step={1 / FPS}
          value={time}
          onChange={(e) => onTime(Number(e.target.value))}
        />
      )}
      <span
        className="source-bar-range"
        data-testid="source-bar-range"
        style={{ left: at(range.start), right: `calc(100% - ${at(range.end)})` }}
      />
    </span>
  );
}

// Attaches a cursor sidecar to the source video on show, whatever the timeline selects. It sits
// on the name row, so the Source panel keeps its height.
function SourceSidecar({ asset, onPick }: { asset?: Asset; onPick?: (file: File) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  if (asset?.kind !== 'video' || !onPick) return null;
  return (
    <>
      <button
        type="button"
        className="text-button source-sidecar"
        onClick={() => picker.current?.click()}
      >
        Attach cursor data…
      </button>
      <input
        ref={picker}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label="Cursor data for this source"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) onPick(file);
        }}
      />
    </>
  );
}

/** Source preview with explicit in/out points and track-targeted ripple insertion. */
export function SourceMonitor({
  asset,
  tracks,
  lane = asset ? (sourceLanes(tracks, asset, NO_TARGETS, true)[0]?.id ?? '') : '',
  onInsert,
  time,
  onTime,
  blocked = false,
  transcript,
  markRef,
  onSidecar,
}: {
  asset?: Asset;
  /** The preview position in seconds, owned by the caller so the library can move it too. */
  time: number;
  onTime: (seconds: number) => void;
  /** Filled with the in/out marking the Set buttons do, for the editor's `i` and `o` keys. */
  markRef?: { current: ((which: 'in' | 'out') => void) | null };
  /** The edit's registry, so the target list follows created and reordered tracks. */
  tracks: TrackDef[];
  /** The lane Insert puts the source's first part on, by `sourceLanes`; '' when none takes it. */
  lane?: Track;
  /** Inserts the marked range onto the targets. */
  onInsert: (offset: number, duration: number) => void;
  /** Pause source playback while workspace controls cannot be used. */
  blocked?: boolean;
  /** The source's transcript row; omitted for stills. */
  transcript?: TranscriptProps;
  /** A cursor sidecar picked for this source video, whatever the timeline selects. */
  onSidecar?: (file: File) => void;
}) {
  const [sourceUrl, setSourceUrl] = useState(() => asset?.url);
  const [range, setRange] = useState(() => ({ start: 0, end: sourceRangeEnd(asset) }));
  useEffect(() => {
    if (!markRef) return;
    markRef.current = (which) =>
      setRange((current) =>
        which === 'in'
          ? markIn(current, Math.round(time * FPS))
          : markOut(current, Math.round(time * FPS), asset?.duration ?? 0),
      );
    return () => {
      markRef.current = null;
    };
  }, [markRef, time, asset?.duration]);
  const [preview, setPreview] = useState({ playing: false, error: '' });
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const playRequest = useRef<symbol | null>(null);
  // The last position the media itself reported. A position that differs was moved from outside,
  // by the library or a drag, and reaches the media; playback's own updates never seek it back.
  const reported = useRef(0);
  const played = (seconds: number) => {
    reported.current = seconds;
    onTime(seconds);
  };
  useLayoutEffect(() => {
    const media = video.current ?? audio.current;
    if (!media || time === reported.current) return;
    reported.current = time;
    media.currentTime = time;
  }, [time, asset?.url]);
  useLayoutEffect(() => {
    playRequest.current = null;
    if (!blocked) return;
    video.current?.pause();
    audio.current?.pause();
  }, [blocked, asset?.url]);
  const reportPlaybackFailure = (request: symbol, error: unknown) => {
    if (
      playRequest.current !== request ||
      (error instanceof DOMException && error.name === 'AbortError')
    )
      return;
    setPreview((p) => ({
      ...p,
      error: 'Source playback failed. Try a supported codec.',
    }));
  };
  if (asset?.url !== sourceUrl) {
    setSourceUrl(asset?.url);
    setRange({ start: 0, end: sourceRangeEnd(asset) });
    setPreview({ playing: false, error: '' });
  }
  return (
    <section className="source-panel" id="source-pane">
      <div className="monitor-title">
        <span>Source</span>
        {asset?.kind === 'audio' && <span className="muted-text">AUDIO</span>}
      </div>
      <div className="source-preview">
        {asset?.kind === 'video' ? (
          <>
            <video
              ref={video}
              key={asset.id}
              src={asset.url}
              poster={asset.thumbnail}
              preload="auto"
              onPlay={() => setPreview((p) => ({ ...p, playing: true }))}
              onPause={() => setPreview((p) => ({ ...p, playing: false }))}
              onTimeUpdate={(e) => played(e.currentTarget.currentTime)}
            />
            <div className="source-controls">
              <IconButton
                label={preview.playing ? 'Pause source' : 'Play source'}
                onClick={() => {
                  const current = video.current;
                  if (!current || blocked) return;
                  if (current.paused) {
                    const request = Symbol();
                    playRequest.current = request;
                    setPreview((p) => ({ ...p, error: '' }));
                    void current
                      .play()
                      .catch((error: unknown) => reportPlaybackFailure(request, error));
                  } else {
                    playRequest.current = null;
                    current.pause();
                  }
                }}
              >
                {preview.playing ? <Pause size={13} /> : <Play size={13} />}
              </IconButton>
              <SourceBar duration={asset.duration} time={time} range={range} onTime={onTime} />
              <span data-testid="source-position">{clock(Math.round(time * FPS))}</span>
            </div>
            {preview.error && (
              <span className="source-error" role="status">
                {preview.error}
              </span>
            )}
          </>
        ) : asset?.kind === 'image' ? (
          <img src={asset.url} alt={asset.name} />
        ) : asset ? (
          <div className="source-audio">
            <Waveform peaks={asset.peaks} />
            <audio
              ref={audio}
              src={asset.url}
              controls
              onTimeUpdate={(e) => played(e.currentTarget.currentTime)}
            />
            <SourceBar duration={asset.duration} range={range} />
            <span className="source-position" data-testid="source-position">
              {clock(Math.round(time * FPS))}
            </span>
          </div>
        ) : (
          <span className="empty-preview">Import video, audio or a PNG, JPEG or WebP image</span>
        )}
      </div>
      <div className="source-description">
        <span title={asset?.name}>{asset?.name ?? 'No source selected'}</span>
        <SourceSidecar asset={asset} onPick={onSidecar} />
        <span>
          {asset?.kind === 'image' ? 'Still image' : asset ? timecode(asset.duration) : '00:00:00'}
        </span>
      </div>
      {asset?.kind === 'image' ? (
        <StillDuration
          key={asset.url}
          frames={range.end}
          label="Still duration seconds"
          onCommit={(duration) => {
            setRange({ start: 0, end: duration });
            return null;
          }}
        />
      ) : (
        <div className="source-range source-marks">
          <button
            type="button"
            className="text-button"
            disabled={!asset}
            onClick={() => setRange(markIn(range, Math.round(time * FPS)))}
          >
            Set in
          </button>
          <output aria-label="Source in" aria-live="off">
            {seconds(range.start)} s
          </output>
          <button
            type="button"
            className="text-button"
            disabled={!asset}
            onClick={() => setRange(markOut(range, Math.round(time * FPS), asset?.duration ?? 0))}
          >
            Set out
          </button>
          <output aria-label="Source out" aria-live="off">
            {seconds(range.end)} s
          </output>
        </div>
      )}
      <div className="source-insert">
        {/* Where Insert lands, set by the header targets; read only. */}
        <span className="source-lane" data-testid="source-lane">
          {lane
            ? `Onto ${trackNumber(tracks, lane)} · ${tracks.find((t) => t.id === lane)?.label}`
            : `No ${asset?.kind === 'audio' ? 'audio' : 'video'} track`}
        </span>
        <IconButton
          label="Insert source at playhead"
          disabled={!asset || !lane || range.end <= range.start}
          onClick={() => onInsert(range.start, range.end - range.start)}
        >
          <Plus size={15} />
        </IconButton>
      </div>
      {transcript && <TranscriptPanel {...transcript} onSeek={onTime} />}
    </section>
  );
}

// The Shortcuts dialog in order: an action a person can move, or a fixed key and what it does.
const SHORTCUT_ROWS: (ActionId | [string, string])[] = [
  'rewind',
  'pause',
  'play',
  ['Space', 'Play / pause · also from sliders, menus, checkboxes and file buttons'],
  ['Enter', 'Toggle a focused checkbox or open a focused menu'],
  ['← / →', 'Step one frame'],
  'select-tool',
  'razor-tool',
  [MAC ? '⌘ K' : 'Alt K', 'Cut every unlocked track at the playhead'],
  'zoom',
  ['↑ / ↓', 'Playhead to the previous / next edit point · from the timeline'],
  'select-clip',
  'trim-start',
  'trim-end',
  'chapter',
  'zoom-out',
  'zoom-in',
  'zoom-fit',
  'mark-in',
  'mark-out',
  ['Delete', 'Remove selected clip, zoom or track · only from the timeline'],
  ['⌘ / Ctrl Z', 'Undo last edit'],
];

// The Shortcuts dialog's rows. An action's key is a button: click it, then press the new key.
// Escape keeps the old one; a taken or modified key is refused with the reason.
function ShortcutRows({
  bindings,
  onBindings,
}: {
  bindings: Bindings;
  onBindings: (bindings: Bindings) => void;
}) {
  const [listening, setListening] = useState<ActionId>();
  const [message, setMessage] = useState('');
  const take = (id: ActionId, event: ReactKeyboardEvent) => {
    const result = press(bindings, id, event);
    if (!result) return;
    // Also keeps Escape from closing the dialog and Space or Enter from clicking the button.
    event.preventDefault();
    setMessage(result.message);
    if (result.bindings) onBindings(result.bindings);
    if (result.done) setListening(undefined);
  };
  return (
    <>
      {SHORTCUT_ROWS.map((row) => {
        if (typeof row !== 'string')
          return (
            <div className="shortcut-row" key={row[0]}>
              <kbd>{row[0]}</kbd>
              <span>{row[1]}</span>
            </div>
          );
        const waiting = listening === row;
        return (
          <div className="shortcut-row" key={row}>
            <button
              type="button"
              className="shortcut-key"
              aria-label={`Change key for ${actionName(row)}`}
              aria-pressed={waiting}
              onClick={() => {
                setListening(row);
                setMessage(`Press the new key for ${actionName(row)}, or Escape to keep it.`);
              }}
              onKeyDown={waiting ? (event) => take(row, event) : undefined}
              onBlur={() => waiting && setListening(undefined)}
            >
              <kbd>{waiting ? '…' : keyName(bindings[row])}</kbd>
            </button>
            <span>{ACTIONS.find((action) => action.id === row)!.label}</span>
          </div>
        );
      })}
      <div className="shortcut-reset">
        <p role="status">{message}</p>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            onBindings(DEFAULT_BINDINGS);
            setMessage('Every action is back on its default key.');
          }}
        >
          Reset all
        </button>
      </div>
    </>
  );
}

// Runs the clip key `key` names, once per press and not with Shift; false when it is not one.
function runClipKey(keys: Map<string, () => void>, event: KeyboardEvent, key: string): boolean {
  const run = keys.get(key);
  if (!run || event.repeat || event.shiftKey) return false;
  event.preventDefault();
  run();
  return true;
}

// Up steps back to the previous edit point and Down on to the next; Shift keeps its own meaning.
function editStep(event: KeyboardEvent, key: string): 1 | -1 | undefined {
  if (event.shiftKey) return undefined;
  return key === 'arrowup' ? -1 : key === 'arrowdown' ? 1 : undefined;
}

// An output rate as the Output FPS control and the export summary name it.
const fpsName = (fps: OutputFps) => (fps === 'auto' ? 'Auto' : `${fps} fps`);

// The composition layouts by stored mode; Side by side is stored as no mode.
const LAYOUTS = {
  side: { name: 'Side by side', detail: 'Landscape + portrait' },
  pip: { name: 'Picture in picture', detail: 'Camera inset over the screen' },
};

// What a clip's fit is called, and what its scale is a percent of.
const FITS = { contain: 'Fit', cover: 'Fill' };

// The selected visual clip's fit and scale. The slider is one gesture through change's grouping;
// the percent field commits on Enter or blur, and text that is not a number puts the scale back.
function ClipSize({
  clip,
  onSize,
}: {
  clip: Clip;
  onSize: (sizing: Pick<Clip, 'fit' | 'scale'>) => void;
}) {
  const percent = Math.round((clip.scale ?? 1) * 100);
  const [draft, setDraft] = useState(String(percent));
  const [previous, setPrevious] = useState(percent);
  if (previous !== percent) {
    setPrevious(percent);
    setDraft(String(percent));
  }
  const fit = clip.fit ?? 'cover';
  return (
    <div className="inspector-section" role="group" aria-label="Clip size">
      <h3>Clip size</h3>
      <label className="slider-label">
        Sizing
        <Choice
          label="Clip fit"
          value={fit}
          options={[
            { value: 'contain', label: FITS.contain },
            { value: 'cover', label: `${FITS.cover} (crop)` },
          ]}
          onChange={(next) => onSize({ fit: next })}
        />
      </label>
      <label className="slider-label">
        Scale{' '}
        <output>
          {percent}% of {FITS[fit]}
        </output>
        <input
          aria-label="Clip scale"
          type="range"
          min={SCALE_LIMITS.min * 100}
          max={SCALE_LIMITS.max * 100}
          value={percent}
          onChange={(e) => onSize({ scale: Number(e.target.value) / 100 })}
        />
      </label>
      <div className="crop-controls">
        <span>Scale (%)</span>
        <input
          aria-label="Clip scale percent"
          type="number"
          min={SCALE_LIMITS.min * 100}
          max={SCALE_LIMITS.max * 100}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={() => {
            const scale = scaleFromText(draft);
            if (scale !== undefined && Math.round(scale * 100) !== percent) onSize({ scale });
            setDraft(String(percent));
          }}
        />
      </div>
    </div>
  );
}

// The layout choice, and in Side by side the side swap; PiP keeps swapped but never applies it.
function LayoutChoice({
  layout,
  onLayout,
}: {
  layout: Layout;
  onLayout: (layout: Layout) => void;
}) {
  const mode = layout.mode ?? 'side';
  return (
    <>
      <label className="slider-label choice-row">
        Layout
        <Choice
          label="Composition layout"
          steady
          align="end"
          value={mode}
          options={(['side', 'pip'] as const).map((value) => ({
            value,
            label: LAYOUTS[value].name,
          }))}
          onChange={(next) => onLayout({ ...layout, mode: next === 'pip' ? 'pip' : undefined })}
        />
      </label>
      {mode === 'side' && (
        <button
          type="button"
          className="layout-swatch"
          aria-label="Composition: swap sides"
          title="Swap screen and portrait sides"
          onClick={() => onLayout({ ...layout, swapped: !layout.swapped })}
          style={{ flexDirection: layout.swapped ? 'row-reverse' : 'row' }}
        >
          <span />
          <span />
        </button>
      )}
    </>
  );
}

// Bounds of the 0 to 100 percent fields, which a label drag stays inside.
const PERCENT = { min: 0, max: 100, step: 1 };

// One Stage row field: the label scrubs live by dragging, while the number field types as a draft
// only while focused and commits on blur (Enter blurs), clamped then, so a multi-digit entry is
// not clamped per keystroke. Unfocused it derives from the committed value, so text naming no
// number restores on blur, and no draft can outlive the blur itself - a stale draft once survived
// a mid-reopen blur and showed the pre-open value. ClipGain's draft/commit split.
function StageField({
  label,
  aria,
  value,
  min,
  max,
  onCommit,
  drag,
}: {
  label: string;
  aria: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  drag: Record<string, unknown>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [previous, setPrevious] = useState(value);
  // A value changing under focus (undo, a reopened project) re-seeds the draft.
  if (draft !== null && previous !== value) {
    setPrevious(value);
    setDraft(String(value));
  }
  return (
    <label {...drag}>
      {label}
      <input
        aria-label={aria}
        type="number"
        min={min}
        max={max}
        value={draft ?? String(value)}
        onFocus={() => {
          setPrevious(value);
          setDraft(String(value));
        }}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        onBlur={() => {
          // An untouched blur seeds draft from value, so it can never commit a stale value.
          const next = draft === null ? undefined : stageValueFromText(draft, min, max);
          if (next !== undefined && next !== value) onCommit(next);
          setDraft(null);
        }}
      />
    </label>
  );
}

// The values the stage fields show: an absent field shows its default.
function stageFieldValues(layout: Layout) {
  return {
    padding: layout.padding ?? DEFAULT_PADDING,
    sharePercent: Math.round((layout.screenShare ?? DEFAULT_SCREEN_SHARE) * 100),
    pipPercent: Math.round((layout.pipSize ?? DEFAULT_PIP_SIZE) * 100),
  };
}

// The stage geometry fields: padding, screen share and PiP size. A value set back to the default
// removes the field, so the saved file keeps today's look (like mode above).
function StageGeometry({
  tracks,
  layout,
  onLayout,
  drag,
}: {
  /** The tracks whose mask bounds this selection shows. */
  tracks: readonly VideoTrack[];
  layout: Layout;
  onLayout: (layout: Layout) => void;
  drag: (
    value: number,
    range: StepRange,
    onScrub: (value: number) => void,
  ) => Record<string, unknown>;
}) {
  const defaultShare = Math.round(DEFAULT_SCREEN_SHARE * 100);
  const defaultPip = Math.round(DEFAULT_PIP_SIZE * 100);
  const setPadding = (px: number) =>
    onLayout({ ...layout, padding: px === DEFAULT_PADDING ? undefined : px });
  const setShare = (percent: number) =>
    onLayout({ ...layout, screenShare: percent === defaultShare ? undefined : percent / 100 });
  const setPip = (percent: number) =>
    onLayout({ ...layout, pipSize: percent === defaultPip ? undefined : percent / 100 });
  // A 9:16 stage names its split instead of a percentage measured against the wide default.
  const tall = layout.aspect === 'vertical';
  return (
    <>
      {tall && <PortraitSplit layout={layout} onLayout={onLayout} />}
      <StageRow
        {...stageFieldValues(layout)}
        setPadding={setPadding}
        setShare={tall ? undefined : setShare}
        setPip={setPip}
        drag={drag}
      />
      {tracks.map((track) => (
        <MaskBounds key={track} track={track} layout={layout} onLayout={onLayout} drag={drag} />
      ))}
    </>
  );
}

// How a 9:16 stage splits screen over camera: thirds, stored as no share so older files stay as
// they were, or halves. Any other saved share shows as a Custom option it cannot be set back to.
function PortraitSplit({
  layout,
  onLayout,
}: {
  layout: Layout;
  onLayout: (layout: Layout) => void;
}) {
  const share = layout.screenShare;
  const value = share === undefined ? 'thirds' : share === 0.5 ? 'halves' : 'custom';
  const options = [
    { value: 'thirds', label: 'Thirds' },
    { value: 'halves', label: 'Halves' },
    ...(value === 'custom'
      ? [{ value: 'custom', label: `Custom ${Math.round(share! * 100)}%`, disabled: true }]
      : []),
  ];
  return (
    <label className="slider-label choice-row">
      Split
      <Choice
        label="Portrait split"
        steady
        align="end"
        value={value}
        options={options}
        onChange={(next) =>
          onLayout({ ...layout, screenShare: next === 'halves' ? 0.5 : undefined })
        }
      />
    </label>
  );
}

// The proportional Stage row: padding, screen share (wide and square only) and PiP size.
function StageRow({
  padding,
  sharePercent,
  pipPercent,
  setPadding,
  setShare,
  setPip,
  drag,
}: {
  padding: number;
  sharePercent: number;
  pipPercent: number;
  setPadding: (px: number) => void;
  /** Absent on a 9:16 stage, where the Split choice replaces the Share field. */
  setShare?: (percent: number) => void;
  setPip: (percent: number) => void;
  drag: (
    value: number,
    range: StepRange,
    onScrub: (value: number) => void,
  ) => Record<string, unknown>;
}) {
  return (
    <div className="crop-controls">
      <span>Stage</span>
      <StageField
        label="Pad"
        aria="stage padding"
        value={padding}
        min={0}
        max={PADDING_MAX}
        onCommit={setPadding}
        drag={drag(padding, { min: 0, max: PADDING_MAX, step: 1 }, (value) =>
          setPadding(Math.round(value)),
        )}
      />
      {setShare && (
        <StageField
          label="Share"
          aria="screen share percent"
          value={sharePercent}
          min={SCREEN_SHARE_LIMITS.min * 100}
          max={SCREEN_SHARE_LIMITS.max * 100}
          onCommit={setShare}
          drag={drag(
            sharePercent,
            { min: SCREEN_SHARE_LIMITS.min * 100, max: SCREEN_SHARE_LIMITS.max * 100, step: 1 },
            (value) => setShare(Math.round(value)),
          )}
        />
      )}
      <StageField
        label="PiP"
        aria="pip size percent"
        value={pipPercent}
        min={PIP_SIZE_LIMITS.min * 100}
        max={PIP_SIZE_LIMITS.max * 100}
        onCommit={setPip}
        drag={drag(
          pipPercent,
          { min: PIP_SIZE_LIMITS.min * 100, max: PIP_SIZE_LIMITS.max * 100, step: 1 },
          (value) => setPip(Math.round(value)),
        )}
      />
    </div>
  );
}

// One mask's bounds row: X, Y, W and H in edit px, typing as drafts and scrubbing live like the
// Stage row. Committing the proportional geometry removes the custom bounds, so a mask set back
// to its place saves as if it was never moved.
function MaskBounds({
  track,
  layout,
  onLayout,
  drag,
}: {
  track: VideoTrack;
  layout: Layout;
  onLayout: (layout: Layout) => void;
  drag: (
    value: number,
    range: StepRange,
    onScrub: (value: number) => void,
  ) => Record<string, unknown>;
}) {
  const custom = track === 'screen' ? layout.screenMask : layout.cameraMask; // → bounds | undefined
  const current = custom ?? defaultMaskRect(track, layout); // → edit rect
  const shown = {
    x: Math.round(current.x),
    y: Math.round(current.y),
    width: Math.round(current.width),
    height: Math.round(current.height),
  };
  const setSide = (side: keyof Rect) => (value: number) =>
    onLayout(withMaskBounds(layout, track, { ...current, [side]: value }));
  const sides = [
    ['x', 'X', STAGE.width],
    ['y', 'Y', STAGE.height],
    ['width', 'W', STAGE.width],
    ['height', 'H', STAGE.height],
  ] as const;
  return (
    <div className="crop-controls">
      <span>{track === 'screen' ? 'Screen' : 'Camera'}</span>
      {sides.map(([side, label, max]) => (
        <StageField
          key={side}
          label={label}
          aria={`${track} mask ${side}`}
          value={shown[side]}
          min={0}
          max={max}
          onCommit={setSide(side)}
          drag={drag(shown[side], { min: 0, max, step: 1 }, setSide(side))}
        />
      ))}
    </div>
  );
}

// Kept outside Inspector so the aspect branch doesn't count against its complexity.
// The layout an Export resolution choice leaves: square and vertical are aspects, a wide width none.
function layoutFor(layout: Layout, value: string): Layout {
  const { aspect: _was, ...rest } = layout;
  if (value === '1080') return { ...rest, aspect: 'square' };
  return value === 'vertical' ? { ...rest, aspect: 'vertical' } : rest;
}

// The wide width a choice names, or the one already chosen when it names an aspect.
const wideFor = (value: string, current: 1920 | 3840): 1920 | 3840 =>
  value === '3840' ? 3840 : value === '1920' ? 1920 : current;

const ASPECT_LABELS = { square: '1:1', vertical: '9:16' };
const aspectLabel = ({ aspect }: Layout) => (aspect ? ASPECT_LABELS[aspect] : '16:9');

/** Editing controls for a selected zoom and the two composition masks. */
// What makes a field's label draggable, from the field's value, bounds and setter.
type Drag = (
  value: number,
  range: StepRange,
  onScrub: (value: number) => void,
) => Record<string, unknown>;

// The composition's name and what it does.
function LayoutHeading({ layout }: { layout: Layout }) {
  const mode = LAYOUTS[layout.mode ?? 'side'];
  return (
    <div className="inspector-heading">
      <span className="mini-icon">
        <Clapperboard size={17} />
      </span>
      <div>
        <strong>{mode.name}</strong>
        <small>{mode.detail}</small>
      </div>
      <Check size={14} />
    </div>
  );
}

// The camera's mirror switch; off removes the field, so the saved file keeps today's look.
function MirrorCamera({
  layout,
  onLayout,
}: {
  layout: Layout;
  onLayout: (layout: Layout) => void;
}) {
  return (
    <label className="slider-label">
      <span>
        <input
          type="checkbox"
          checked={layout.cameraMirrored === true}
          onChange={(event) =>
            onLayout({ ...layout, cameraMirrored: event.currentTarget.checked || undefined })
          }
        />{' '}
        Mirror camera
      </span>
    </label>
  );
}

// The crop rows of the tracks `framed`, under their heading.
function CropFraming({
  framed,
  layout,
  onLayout,
  drag,
}: {
  framed: readonly VideoTrack[];
  layout: Layout;
  onLayout: (layout: Layout) => void;
  drag: Drag;
}) {
  return (
    <>
      {framed.length > 0 && <h3>Crop & framing</h3>}
      {framed.map((track) => (
        <div key={track} className="crop-controls">
          <span>{track === 'screen' ? 'Landscape' : 'Talking head'}</span>
          <label
            {...drag(layout[`${track}X`], PERCENT, (value) =>
              onLayout({ ...layout, [`${track}X`]: value }),
            )}
          >
            X
            <input
              aria-label={`${track} horizontal crop`}
              type="number"
              min="0"
              max="100"
              value={layout[`${track}X`]}
              onChange={(e) =>
                onLayout({
                  ...layout,
                  [`${track}X`]: Math.max(0, Math.min(100, Number(e.target.value))),
                })
              }
            />
          </label>
          <label
            {...drag(layout[`${track}Y`], PERCENT, (value) =>
              onLayout({ ...layout, [`${track}Y`]: value }),
            )}
          >
            Y
            <input
              aria-label={`${track} vertical crop`}
              type="number"
              min="0"
              max="100"
              value={layout[`${track}Y`]}
              onChange={(e) =>
                onLayout({
                  ...layout,
                  [`${track}Y`]: Math.max(0, Math.min(100, Number(e.target.value))),
                })
              }
            />
          </label>
        </div>
      ))}
    </>
  );
}

// The composition: layout, stage and backdrop, and the crop and mask rows of the tracks `framed`.
function CompositionControls({
  layout,
  onLayout,
  drag,
  background,
  framed,
}: {
  layout: Layout;
  onLayout: (layout: Layout) => void;
  drag: Drag;
  background?: ReactNode;
  framed: readonly VideoTrack[];
}) {
  return (
    <>
      <LayoutHeading layout={layout} />
      <div className="inspector-section">
        <h3>
          Composition <span>{aspectLabel(layout)}</span>
        </h3>
        <LayoutChoice layout={layout} onLayout={onLayout} />
        {framed.includes('camera') && <MirrorCamera layout={layout} onLayout={onLayout} />}
        <label
          className="slider-label"
          {...drag(layout.radius, { min: 0, max: 60, step: 1 }, (radius) =>
            onLayout({ ...layout, radius }),
          )}
        >
          Corner radius <output>{layout.radius}px</output>
          <input
            aria-label="Corner radius"
            type="range"
            min="0"
            max="60"
            value={layout.radius}
            onChange={(e) => onLayout({ ...layout, radius: Number(e.target.value) })}
          />
        </label>
        {framed.includes('camera') && (
          <CameraRadius layout={layout} onLayout={onLayout} drag={drag} />
        )}
        <StageGeometry tracks={framed} layout={layout} onLayout={onLayout} drag={drag} />
        <BackdropControls layout={layout} onLayout={onLayout} />
        {background}
        <CropFraming framed={framed} layout={layout} onLayout={onLayout} drag={drag} />
      </div>
    </>
  );
}

// The selected zoom's timing, level and focus.
function ZoomEditor({
  zoom,
  onZoom,
  onRemoveZoom,
  duration,
  drag,
}: {
  zoom?: Zoom;
  onZoom: (zoom: Zoom) => void;
  onRemoveZoom: () => void;
  duration: number;
  drag: Drag;
}) {
  return (
    <>
      <div className="inspector-section">
        <h3>
          <span className="zoom-heading">
            <ZoomIn size={14} /> Animated zoom
          </span>
          <span className="tag">SCREEN</span>
        </h3>
        {zoom ? (
          <>
            <p className="inspector-copy">
              Press and drag on the screen video to mark the mouse focus. Editing a generated shot
              makes it manual.
            </p>
            <ZoomMotionControls zoom={zoom} onChange={onZoom} />
            <label
              className="slider-label"
              {...drag(
                zoom.scale,
                { min: ZOOM_LIMITS.minScale, max: ZOOM_LIMITS.maxScale, step: 0.1 },
                (scale) => onZoom({ ...zoom, scale }),
              )}
            >
              Zoom level <output>{zoom.scale.toFixed(1)}×</output>
              <input
                aria-label="Zoom level"
                type="range"
                min={ZOOM_LIMITS.minScale}
                max={ZOOM_LIMITS.maxScale}
                step="0.1"
                value={zoom.scale}
                onChange={(e) => onZoom({ ...zoom, scale: Number(e.target.value) })}
              />
            </label>
            <div className="numeric-pair">
              <label
                {...drag(
                  Number((zoom.start / FPS).toFixed(2)),
                  { min: 0, max: (duration - zoom.duration) / FPS, step: 0.1 },
                  (seconds) => onZoom({ ...zoom, start: Math.round(seconds * FPS) }),
                )}
              >
                Start (s)
                <input
                  aria-label="Zoom start seconds"
                  type="number"
                  min="0"
                  max={(duration - zoom.duration) / FPS}
                  step="0.1"
                  value={Number((zoom.start / FPS).toFixed(2))}
                  onChange={(e) =>
                    onZoom({
                      ...zoom,
                      start: Math.max(
                        0,
                        Math.min(
                          duration - zoom.duration,
                          Math.round(Number(e.target.value) * FPS),
                        ),
                      ),
                    })
                  }
                />
              </label>
              <label
                {...drag(
                  Number((zoom.duration / FPS).toFixed(2)),
                  {
                    min: ZOOM_LIMITS.minFrames / FPS,
                    max: (duration - zoom.start) / FPS,
                    step: 0.1,
                  },
                  (seconds) => onZoom({ ...zoom, duration: Math.round(seconds * FPS) }),
                )}
              >
                Length (s)
                <input
                  aria-label="Zoom duration seconds"
                  type="number"
                  min={ZOOM_LIMITS.minFrames / FPS}
                  max={(duration - zoom.start) / FPS}
                  step="0.1"
                  value={Number((zoom.duration / FPS).toFixed(2))}
                  onChange={(e) =>
                    onZoom({
                      ...zoom,
                      duration: Math.max(
                        ZOOM_LIMITS.minFrames,
                        Math.min(duration - zoom.start, Math.round(Number(e.target.value) * FPS)),
                      ),
                    })
                  }
                />
              </label>
            </div>
            <div className="numeric-pair">
              <label {...drag(zoom.x, PERCENT, (x) => onZoom({ ...zoom, x }))}>
                Focus X (%)
                <input
                  aria-label="Zoom focus X"
                  type="number"
                  min="0"
                  max="100"
                  value={zoom.x}
                  onChange={(e) =>
                    onZoom({ ...zoom, x: Math.max(0, Math.min(100, Number(e.target.value))) })
                  }
                />
              </label>
              <label {...drag(zoom.y, PERCENT, (y) => onZoom({ ...zoom, y }))}>
                Focus Y (%)
                <input
                  aria-label="Zoom focus Y"
                  type="number"
                  min="0"
                  max="100"
                  value={zoom.y}
                  onChange={(e) =>
                    onZoom({ ...zoom, y: Math.max(0, Math.min(100, Number(e.target.value))) })
                  }
                />
              </label>
            </div>
            <button className="text-button danger" onClick={onRemoveZoom}>
              <Trash2 size={13} /> Remove zoom
            </button>
          </>
        ) : (
          <p className="inspector-copy">
            Guide the eye to what matters. Add a zoom, then choose its timing and focus.
          </p>
        )}
      </div>
      <div className="inspector-tip">
        <span className="tip-marker">i</span>
        <p>Zooms ease in, hold your focus, then return to the full frame.</p>
      </div>
    </>
  );
}

export function Inspector({
  zoom,
  layout,
  onLayout,
  onZoom,
  onRemoveZoom,
  duration,
  onScrubStart,
  onScrubEnd,
  onScrubMove,
  background,
  cuts,
  selection,
  children,
}: {
  zoom?: Zoom;
  layout: Layout;
  onLayout: (layout: Layout) => void;
  onZoom: (zoom: Zoom) => void;
  onRemoveZoom: () => void;
  duration: number;
  /** A label drag starts and ends: its edits apply live and the app records them as one undo step. */
  onScrubStart?: (owner: Element, pointerId: number) => void;
  onScrubEnd?: (canceled: boolean, pointerId: number) => void;
  /** Runs a change from `owner`, so the app can tell the drag's own moves from other edits. */
  onScrubMove?: (apply: () => void, owner: Element, pointerId: number) => void;
  /** The background image control, shown under the backdrop colours. */
  background?: ReactNode;
  /** The suggested cuts section, shown under the selected clip's controls. */
  cuts?: ReactNode;
  /** What is selected, which decides the blocks the Inspector shows. */
  selection: Selection;
  children?: ReactNode;
}) {
  const has = (block: Block) => shows(selection, block);
  // The tracks whose crop, mask and framing rows this selection shows.
  const framed = (['screen', 'camera'] as const).filter((track) => has(`${track}Framing`));
  // Props that make a field's label draggable, from the field's value, bounds and setter.
  const drag = (value: number, range: StepRange, onScrub: (value: number) => void) =>
    scrub({
      ...range,
      value,
      onScrub,
      onStart: onScrubStart,
      onEnd: onScrubEnd,
      onMove: onScrubMove,
    });
  return (
    <aside id="inspector-pane" className="inspector">
      <div className="section-title">
        <span>Inspector</span>
        <Crop size={15} />
      </div>
      {children}
      {cuts}
      {has('composition') && (
        <CompositionControls
          layout={layout}
          onLayout={onLayout}
          drag={drag}
          background={background}
          framed={framed}
        />
      )}
      {has('background') && <div className="inspector-section">{background}</div>}
      {has('zoomEditor') && (
        <ZoomEditor
          zoom={zoom}
          onZoom={onZoom}
          onRemoveZoom={onRemoveZoom}
          duration={duration}
          drag={drag}
        />
      )}
    </aside>
  );
}

const LINKING_KEY = 'clipper.linking';

// An agent's cut, as the Razor makes it; → the new clips, or null at an edge or a gap.
// It cuts the clip's spanning link members with it while linking is on, as Razor and Cmd+K do.
function agentCut(clips: Clip[], id: string, at: number, linking: boolean): Clip[] | null {
  const next = splitLinked(clips, at, (c) => c.id === id, linking);
  return next === clips ? null : next;
}

// An agent's trim, as [ and ] make it; → the new clips, or null when it would not shorten the clip.
function agentTrim(clips: Clip[], target: Clip, action: 'trimStart' | 'trimEnd', at: number) {
  const next = trimTo(target, action === 'trimStart' ? 'left' : 'right', at);
  return next && overwrite(clips, next, (c) => c.track === next.track, 1, clipPiece);
}

/** @throws when this browser cannot write an image to the clipboard. */
function assertImageClipboard(): void {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
    throw new Error('This browser cannot copy images to the clipboard.');
}

const Infographics = lazy(() =>
  import('./Infographics').then(({ Infographics }) => ({ default: Infographics })),
);
// PUB-1: the Publish dialog and its xeet renderer load only when the owner opens it.
const PublishDialog = lazy(() =>
  import('./PublishDialog').then(({ PublishDialog }) => ({ default: PublishDialog })),
);
const AUTHOR_KEY = 'clipper.publish.author';
// PUB-2's post page on Netlify (project clipper-share); every preview link opens it.
const SHARE_PAGE = 'https://clipper-share.netlify.app/';

const PLACEHOLDER_AUTHOR = { name: 'Your name', handle: 'handle' };

// The name and handle last typed in the Publish dialog, on this machine only.
function savedAuthor(): { name: string; handle: string } {
  try {
    const saved = JSON.parse(localStorage.getItem(AUTHOR_KEY) ?? '{}');
    const { name, handle } = { ...PLACEHOLDER_AUTHOR, ...saved };
    return { name: String(name), handle: String(handle) };
  } catch {
    return PLACEHOLDER_AUTHOR; // → unreadable storage starts from the placeholder
  }
}

function saveAuthor(author: { name: string; handle: string }) {
  try {
    localStorage.setItem(AUTHOR_KEY, JSON.stringify(author));
  } catch {
    // Blocked storage only loses the memory.
  }
}

/**
 * Publish: pauses, then opens the dialog with the playhead frame as the poster. The dialog mounts
 * per opening, so each one starts from the current playhead.
 */
function PublishButton({
  disabled,
  frames,
  start,
  renderFrame,
}: {
  disabled: boolean;
  frames: number;
  /** Pauses playback and returns the playhead frame. */
  start: () => number;
  renderFrame: (frame: number) => Promise<Blob>;
}) {
  const [playhead, setPlayhead] = useState<number | null>(null);
  return (
    <>
      <button
        className="secondary-button"
        disabled={disabled}
        style={{ whiteSpace: 'nowrap' }}
        onClick={() => setPlayhead(start())}
      >
        <Send size={14} /> Publish
      </button>
      {playhead !== null && (
        <Suspense fallback={null}>
          <PublishDialog
            open
            onOpenChange={(open) => !open && setPlayhead(null)}
            author={savedAuthor()}
            onAuthorChange={saveAuthor}
            frames={frames}
            fps={FPS}
            playhead={playhead}
            renderFrame={renderFrame}
            pageUrl={SHARE_PAGE}
            onOpenComposer={(url) => window.open(url, '_blank', 'noopener')}
            onCopyLink={(link) => navigator.clipboard.writeText(link)}
          />
        </Suspense>
      )}
    </>
  );
}

// The transport's LED dB meter, reinstating the old L/R bar on the AnalyserNode tap: twelve LEDs
// over -60 to 0 dBFS of the preview mix, the loudest one held five seconds after the level drops.
// Paused playback freezes the tapped context's data, so silence is read as silence, not the last
// frame the analyser caught.
function TransportMeter({
  analyser,
  playing,
}: {
  analyser: RefObject<AnalyserNode | null>;
  playing: boolean;
}) {
  const level = useMeterLevel(() => analyser.current, playing);
  return (
    <div className="audio-meter" aria-label={`Audio level ${level.db} dB`}>
      <span>L</span>
      <MeterLeds level={level} />
      <span>R</span>
    </div>
  );
}

// The recording gain's horizontal surface: the transport and the timeline toolbar hold one
// instance each of the same control, never both in the toolbar's view at once. Its drags and its
// Alt+click reset to 0 dB are owned like the mixer master's, outside undo.
function MasterGainSlider({
  className,
  label,
  gain,
  onGain,
  scrub,
}: {
  className: string;
  label: string;
  gain: number;
  onGain: (db: number) => void;
  scrub: Scrub;
}) {
  return (
    <label className={className}>
      <Volume2 size={13} />
      <input
        aria-label={label}
        type="range"
        min={GAIN_LIMITS.min}
        max={GAIN_LIMITS.max}
        step={GAIN_LIMITS.step}
        value={gain}
        aria-valuetext={`${gain} dB`}
        {...gesture(false, onGain, scrub)}
      />
      <output>{gain} dB</output>
    </label>
  );
}

// The timeline reads the playhead frame from the store, so a play tick repaints it alone.
const PlayheadTimeline = withFrame(Timeline);
const PlayheadMaskControls = withFrame(MaskControls);

/** Local-first video editing workspace. The Remotion player is the single forward playback clock. */
export function App() {
  // Video stays mounted when switching modes so the edit and playhead survive the trip.
  const [mode, setMode] = useState<'video' | 'infographics'>('video');
  const deck = useSlides();
  const { open: openInDeck, remove: removeSlide } = deck;
  const [assets, setAssets] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(true);
  const [sourceId, setSourceId] = useState('landscape');
  // The source preview's position, kept with the source it belongs to so a new one starts at 0.
  const [sourceSeek, setSourceSeek] = useState({ url: '', time: 0 });
  // The pool item a pointer is dragging, for lanes to preview; drops read the drag's own data.
  const [dragAsset, setDragAsset] = useState<string | null>(null);
  const [edit, setEdit] = useState<Edit>(INITIAL_EDIT);
  const [history, setHistory] = useState<UndoStep[]>([]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const session = useSession();
  // The edit the last Save wrote, compared by identity: undoing back to it is saved again.
  const [savedEdit, setSavedEdit] = useState<Edit>(INITIAL_EDIT);
  // What is selected. Captions and chapters have IDs of their own, which a clip or zoom may also
  // carry, so the kind travels with the ID and one never reads as another that shares it.
  const [pick, setPick] = useState<{ kind: 'clip' | 'caption' | 'chapter'; id: string }>({
    kind: 'clip',
    id: 's1',
  });
  const ofKind = (kind: typeof pick.kind) => (pick.kind === kind ? pick.id : '');
  const selected = ofKind('clip'); // a clip or zoom
  const selectedCaption = ofKind('caption');
  const selectedChapterId = ofKind('chapter');
  const setSelected = (id: string) => setPick({ kind: 'clip', id });
  const selectCaption = (id: string) => setPick({ kind: 'caption', id });
  const selectChapter = (id: string) => setPick({ kind: 'chapter', id });
  // The playhead frame lives outside App state, so a play tick repaints only what reads it.
  const [frames] = useState(createFrameStore);
  const setFrame = frames.set;
  const [speed, setSpeed] = useState(0);
  const [muted, setMuted] = useState<Track[]>([]);
  const [solo, setSolo] = useState<Track[]>([]);
  // Mutes, solos, locks and Split's track targets are saved with the project, never undo steps.
  const [locked, setLocked] = useState<Track[]>([]);
  const [selectedTracks, setSelectedTracks] = useState<Track[]>([]);
  // Saved with the project like the track toggles, outside undo. Resolution is not saved.
  const [outputFps, setOutputFps] = useState<OutputFps>('auto');
  // The whole-recording gain in dB, saved with the project like outputFps, outside undo.
  const [recordingGain, setRecordingGain] = useState(0);
  const [savedTracks, setSavedTracks] = useState({
    muted,
    solo,
    locked,
    selectedTracks,
    outputFps,
    recordingGain,
  });
  // Transcripts live on assets, outside the edit history, so saving records which ones it held.
  const [savedTranscripts, setSavedTranscripts] = useState<Asset['transcript'][]>([]);
  // Cursor tracks live on assets too: each recording's track as last saved or opened, by identity.
  const [savedCursors, setSavedCursors] = useState<Record<string, CursorTrack | undefined>>({});
  const [tool, setTool] = useState<'select' | 'razor'>('select');
  // Linked clips move and cut together: a per-user preference on this machine, on by default, never
  // in the project.
  const [linking, setLinking] = useState(() => {
    try {
      return localStorage.getItem(LINKING_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const toggleLinking = () => {
    const next = !linking;
    setLinking(next);
    try {
      localStorage.setItem(LINKING_KEY, next ? 'on' : 'off');
    } catch {
      // Blocked storage only loses the memory, never the choice.
    }
  };
  // Source-insertion targets: session state, never saved or undone, checked against the registry.
  // None starts picked, so each part lands by `sourceLanes` until the user picks one.
  const [chosenTargets, setChosenTargets] = useState(NO_TARGETS);
  const targets = useMemo(
    () => liveTargets(edit.tracks, chosenTargets),
    [edit.tracks, chosenTargets],
  );
  const pickTarget = useCallback(
    (choice: Partial<Targets>) => setChosenTargets((chosen) => ({ ...chosen, ...choice })),
    [],
  );
  // A header chip picks its track, or turns its kind's target off when it is already the one.
  const toggleTarget = useCallback(
    (kind: keyof Targets, track: Track) =>
      pickTarget({ [kind]: targets[kind] === track ? null : track }),
    [targets, pickTarget],
  );
  // The sequence pane shows the timeline or the audio mixer; view state, never saved.
  const [mixer, setMixer] = useState(false);
  const [message, setMessage] = useState('Ready for your next story.');
  const [help, setHelp] = useState(false);
  const [bindings, setBindings] = useState(savedBindings);
  const [commandMenuOpen, setCommandMenuOpen] = useState(false);
  const commandOpener = useRef<HTMLElement | undefined>(undefined);
  const commandTrigger = useRef<HTMLButtonElement>(null);
  const exportAfterCommands = useRef(false);
  const projectPicker = useRef<HTMLInputElement>(null);
  // The mouse focus being dragged on the screen video, committed to its zoom on release.
  const [mark, setMark] = useState<{ id: string; x: number; y: number } | null>(null);
  const [wideWidth, setWideWidth] = useState<1920 | 3840>(1920);
  const [previewQuality, setPreviewQuality] = useState(savedPreviewQuality);
  // Fullscreen preview: the browser owns Esc; we mirror fullscreenchange and stage hover so the
  // "esc" pill renders only while the pointer is over the fullscreen video.
  const [stageFullscreen, setStageFullscreen] = useState(false);
  const [stageHover, setStageHover] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [exportFormat, setExportFormat] = useState<'mp4' | 'mov' | 'webm'>('mp4');
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  // A finished render waits for the user's own click to download: Chrome blocks and Safari asks
  // about a download that code starts long after the click that began the render.
  // It stays after Save, since a cancelled save dialog or a download prompt still needs the file.
  const [readyVideo, setReadyVideo] = useState<{
    url: string;
    name: string;
    size: number;
    saved: boolean;
  } | null>(null);
  const saveVideo = useRef<HTMLAnchorElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const sourceBlocked = busy || exportProgress !== null;
  const {
    mode: mediaMode,
    instant: mediaInstant,
    panel: mediaPanel,
    toggle: mediaToggle,
    onToggle: toggleMedia,
  } = useMediaDrawer(busy || help || exportProgress !== null);
  const {
    workspace: workspacePanel,
    open: timelineOpen,
    compact: compactPanels,
    handle: resizeHandle,
    toggleOpen: toggleTimeline,
    custom: customHeight,
    hasCustom: hasCustomHeight,
    toggleHeight: toggleTimelineHeight,
  } = usePanelLayout(mediaMode === 'pinned', busy || help || exportProgress !== null);
  const [copying, setCopying] = useState(false);
  const exportAbort = useRef<AbortController | null>(null);
  const exportDialog = useRef<HTMLDialogElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const player = useRef<PlayerRef>(null);
  const assetsRef = useRef<Asset[]>([]);
  const frameRef = useRef(0);
  const rewinding = useRef(false);
  const duration = Math.max(1, ...edit.clips.map((c) => c.start + c.duration));
  const asset = assets.find((a) => a.id === sourceId);
  // The lane Insert takes a source's first part to, and Place's untouched choice: one resolver.
  const sourceLane = asset ? (sourceLanes(edit.tracks, asset, targets, linking)[0]?.id ?? '') : '';
  const sourceTime = sourceSeek.url === asset?.url ? sourceSeek.time : 0;
  const seekSource = useCallback(
    (time: number) => setSourceSeek({ url: asset?.url ?? '', time }),
    [asset?.url],
  );
  const transcription = useTranscription(asset, setAssets, setMessage);
  const dragging = assets.find((a) => a.id === dragAsset);
  // A zoom past the sequence end is not drawn, so it is never the selected one either.
  const selectedZoom = shownZooms(edit.zooms, duration).find((z) => z.id === selected);
  const background = backgroundImage(
    edit.tracks,
    edit.clips,
    (id) => assets.find((a) => a.id === id)?.kind === 'image',
  );
  const markingMouse = mark !== null;
  const gainEdit = (db: number): Edit => ({
    ...edit,
    clips: edit.clips.map((c) => (c.id === selected ? setGain(c, db) : c)),
  });
  // A press on the screen video marks the selected zoom, else the one under the playhead.
  const underPlayhead = useFrame(
    frames,
    (frame) => edit.zooms.find((z) => frame >= z.start && frame < z.start + z.duration)?.id,
  );
  const markZoom = selectedZoom ?? edit.zooms.find((z) => z.id === underPlayhead);
  const stageGeometry = stageSize(edit.layout);
  const screenMask = maskRect('screen', edit.layout); // → stage rect the mouse target covers
  const selectedClip = edit.clips.find((c) => c.id === selected);
  // Chapters past the end of the sequence stay in the file but are neither drawn nor listed.
  const chapters = shownChapters(edit.chapters ?? [], duration);
  // Gain applies where audio plays: a clip on an audio track whose source has sound.
  const gainable =
    edit.tracks.find((t) => t.id === selectedClip?.track)?.kind === 'audio' &&
    !!assets.find((a) => a.id === selectedClip?.assetId)?.hasAudio;
  const selectedVisual = edit.tracks.find((t) => t.id === selectedClip?.track)?.kind === 'visual';
  const selectedChapter = chapters.find((chapter) => chapterId(chapter) === selectedChapterId);
  const selection = selectionOf({
    track: selectedClip && edit.tracks.find((t) => t.id === selectedClip.track),
    zoom: !!selectedZoom,
    chapter: !!selectedChapter,
    caption: !!edit.captions?.items.some((c) => c.id === selectedCaption),
  });
  const cursorAsset = selectedClip
    ? screenTracks(edit.tracks).includes(selectedClip.track)
      ? assets.find((source) => source.id === selectedClip.assetId)
      : undefined
    : selectedZoom
      ? undefined
      : asset;
  useEffect(() => {
    if (!markingMouse) return;
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setMark(null);
    };
    window.addEventListener('keydown', cancel);
    return () => window.removeEventListener('keydown', cancel);
  }, [markingMouse]);

  useEffect(() => {
    const sync = () => setStageFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useEffect(() => {
    if (!stageFullscreen) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Real browsers exit fullscreen on Esc themselves; where no browser UI handles it
      // (headless, embedded), the page asks instead. A double exit is a no-op.
      void document.exitFullscreen().catch(() => {});
    };
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [stageFullscreen]);

  // The transport meter's tap on the preview mix, set by the Composition's MeterTap.
  const meter = useRef<AnalyserNode | null>(null);
  const meterTap = useCallback((analyser: AnalyserNode | null) => {
    meter.current = analyser;
  }, []);
  // The mixer strips' per-track taps, pre-pan, set by the Composition's TrackBus meters.
  const trackMeters = useRef(new Map<Track, AnalyserNode>());
  const trackMeterTap = useCallback((track: Track, analyser: AnalyserNode | null) => {
    if (analyser) trackMeters.current.set(track, analyser);
    else trackMeters.current.delete(track);
  }, []);
  const compositionProps = useMemo(
    () => ({
      ...edit,
      clips: edit.clips.filter((clip) => !clip.hidden),
      zooms: markingMouse ? [] : edit.zooms,
      assets,
      muted,
      solo,
      gain: recordingGain,
      onMeter: meterTap,
      onTrackMeter: trackMeterTap,
    }),
    [edit, assets, muted, solo, markingMouse, recordingGain, meterTap, trackMeterTap],
  );

  useEffect(() => {
    if (help) helpDialog.current?.showModal();
    else helpDialog.current?.close();
  }, [help]);

  useEffect(() => {
    let cancelled = false;
    loadDemo()
      .then((demo) => {
        if (cancelled) {
          demo.forEach((a) => URL.revokeObjectURL(a.url));
          return;
        }
        setAssets(demo);
        setBusy(false);
      })
      .catch((error) => {
        if (!cancelled) {
          setMessage(`Demo unavailable. ${error.message}`);
          setBusy(false);
          const empty = { ...INITIAL_EDIT, clips: [] };
          setEdit(empty);
          setSavedEdit(empty);
        }
      });
    return () => {
      cancelled = true;
      assetsRef.current.forEach((a) => URL.revokeObjectURL(a.url));
    };
  }, []);
  // What an import started now works on, read when it runs: the memoized library holds one
  // importFiles for many edits.
  const editRef = useRef(edit);
  useEffect(() => {
    assetsRef.current = assets;
    editRef.current = edit;
  }, [assets, edit]);

  // Assets the Background image control imported, so only those are released when nothing uses them.
  const backgroundOwned = useRef(new Set<string>());
  // The undo step still open: a drag or a held key folds into it instead of adding steps.
  const gesture = useRef<Gesture | null>(null);
  // The committed clips and assets, for an assistant tool call that lands after later edits.
  // Published in a layout effect so no paint, timer or await sees the previous commit's values.
  const spoken = useRef({ clips: edit.clips, assets });
  useLayoutEffect(() => {
    spoken.current = { clips: edit.clips, assets };
  }, [edit.clips, assets]);
  // Returns false when a lock refused the edit, so callers report nothing else. Locks guard new
  // clip edits only, so zoom and layout edits always succeed: undo, open and demo loading
  // replace the edit without passing through here.
  const change = useCallback(
    (wanted: Edit, discrete = false): boolean => {
      const proposed = followCaptions(edit, wanted); // → captions ride with their voice clips
      const refused = lockedChange(edit.clips, proposed.clips, locked); // → Track | undefined
      if (refused) {
        setMessage(`${labelOf(edit.tracks, refused)} is locked.`);
        return false;
      }
      const { now } = endScrub(); // → the edit this change applies over
      const step = classifyChange(now, proposed, gesture.current, performance.now(), discrete); // → HistoryStep
      if (step.kind === 'none') return true;
      gesture.current = step.gesture;
      if (step.kind === 'push') setHistory((previous) => [...previous.slice(-49), now]);
      setEdit(proposed);
      return true;
    },
    [edit, locked],
  );
  // The assets as last committed, for a sidecar read that finishes after later changes.
  const latestAssets = useRef(assets);
  useLayoutEffect(() => {
    latestAssets.current = assets;
  }, [assets]);
  // Per live recording, when its cursor last changed: an inspector edit or Undo, or the newest
  // sidecar read that validated for it, equal or not. A read lands only on a recording stamped
  // before it started, so the newest read wins and later edits win over it; a failed read never
  // stamps. Cleared with the project, and per recording when it leaves the library.
  const clock = useRef(0);
  const stamps = useRef(new Map<string, { at: number; read: boolean }>());
  const stampEdit = (assetId: string) =>
    stamps.current.set(assetId, { at: ++clock.current, read: false });
  // One undo step setting a recording's cursor. `url` pins the source instance it was made for, so
  // a removed or replaced source takes nothing; an unchanged track adds no step.
  const commitCursor = (assetId: string, url: string, cursor: CursorTrack | undefined) => {
    const source = latestAssets.current.find((a) => a.id === assetId);
    if (!source || source.url !== url || sameCursor(source.cursor, cursor)) return false;
    endScrub();
    gesture.current = null;
    setHistory((previous) => [...previous.slice(-49), { assetId, cursor: source.cursor }]);
    setAssets((all) => all.map((a) => (a.id === assetId ? { ...a, cursor } : a)));
    return true;
  };
  // Starts a sidecar read for `target` and returns how its track lands when the read is done.
  const landing = (target: Asset) => {
    const request = ++clock.current;
    return (track: CursorTrack) => {
      const stale = latestAssets.current.find((a) => a.id === target.id)?.url !== target.url;
      const refused = attachRefusal(request, stale, stamps.current.get(target.id));
      if (refused) return refused;
      stamps.current.set(target.id, { at: request, read: true });
      return commitCursor(target.id, target.url, track) ? 'attached' : 'same';
    };
  };
  // Reads one sidecar for `target`, frozen when the read starts: selection never redirects it.
  // The newest read wins, whichever finishes first, a value-equal one too; an inspector edit, Undo
  // or another project made meanwhile wins over any of them. An equal track adds no step.
  // Throws why the files are not a sidecar it could attach.
  const attachSidecar = async (target: Asset, files: File[]) => {
    const land = landing(target);
    return land(await readSidecar(pickSidecar(files), target.duration ?? 0));
  };
  const reportAttach = (target: Asset, outcome: Awaited<ReturnType<typeof attachSidecar>>) => {
    if (outcome === 'attached')
      announce(
        setMessage,
        `Cursor attached to ${target.name}, for all its uses; offset and settings reset.`,
      );
    else if (outcome === 'same') setMessage(`${target.name} already has this cursor data.`);
    else if (outcome === 'changed')
      setMessage(
        `Cursor data for ${target.name} changed while the sidecar was read, so it was not attached.`,
      );
  };
  // A sidecar dropped on a recording, or on something that is not one.
  const dropSidecar = (target: Asset | undefined, files: File[]) => {
    if (target?.kind !== 'video')
      return announce(setMessage, 'Drop cursor data on a screen recording.', true);
    setMessage(`Reading cursor data for ${target.name}…`);
    attachSidecar(target, files).then(
      (outcome) => reportAttach(target, outcome),
      (error: unknown) =>
        announce(
          setMessage,
          `Could not attach cursor. ${error instanceof Error ? error.message : 'Invalid sidecar.'}`,
          true,
        ),
    );
  };
  // A desktop file dropped anywhere no target takes it would make the browser open it and leave the
  // editor, so it is refused here instead.
  useEffect(() => {
    const stray = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes('Files') || event.defaultPrevented) return;
      event.preventDefault();
      if (event.type === 'drop')
        announce(setMessage, 'Drop cursor data on a screen recording.', true);
    };
    window.addEventListener('dragover', stray);
    window.addEventListener('drop', stray);
    return () => {
      window.removeEventListener('dragover', stray);
      window.removeEventListener('drop', stray);
    };
  }, []);
  // The timeline clip with this id, if it plays on a screen track.
  const screenClip = (id?: string) =>
    edit.clips.find((c) => c.id === id && screenTracks(edit.tracks).includes(c.track));
  // The screen recording under a composition drop: the topmost thing there, past the stage's own
  // wrappers marked data-hit-through="true" (an upper screen track with nothing showing), must be a
  // screen clip's media, and exactly one clip on the screen tracks under the pointer shows at the
  // player's own frame (the painted `frame` lags it while playing).
  const screenAt = (x: number, y: number) => {
    const hits = document.elementsFromPoint(x, y);
    const top = hits.find((el) => !el.matches('[data-hit-through="true"]'));
    if (!top?.matches('[data-role="screen"] :is(video, img)')) return undefined;
    const tracks = hits.map((el) =>
      el.closest<HTMLElement>('[data-role="screen"]')?.dataset.testid?.slice(0, -5),
    );
    // A hidden clip shows nothing, so it never counts as the recording under the pointer.
    const shown = edit.clips.filter((c) => !c.hidden);
    const clip = showingClip(shown, tracks, frameRef.current);
    return assets.find((a) => a.id === clip?.assetId);
  };
  // A label or fader drag edits live from the edit it started on: no history until it ends, then
  // one step, or the start edit back when it is cancelled. It owns only its own pointer moves: any
  // other edit, Undo included, ends it first, and it then ignores moves until release (`over`).
  // `latest` is the last edit it made. No merging or rebasing: what ended it stays its own step.
  // A drag owns one control (`owner`) and the pointer that pressed it.
  const scrubbing = useRef<{
    from: Edit;
    latest: Edit;
    over: boolean;
    owner: Element;
    pointerId: number;
  } | null>(null);
  // Pointers whose drag ended, by another edit or a newer press, or that a held control refused:
  // their moves change nothing until that pointer releases, whatever other pointers do.
  const ignored = useRef(new Set<number>());
  // True while one of the drag's own moves runs.
  const moving = useRef(false);
  // Runs `done` once on this pointer's release or cancel anywhere, even after its control
  // unmounted mid-drag; another pointer's release runs nothing. A capture lost with no release
  // before it runs `lost` instead. Either settles the wait, and a newer wait on the same pointer
  // replaces the older one.
  const releases = useRef(new Map<number, AbortController>());
  const onRelease = (pointerId: number, done: () => void, lost?: () => void) => {
    releases.current.get(pointerId)?.abort();
    const off = new AbortController();
    releases.current.set(pointerId, off);
    const settle = (run?: () => void) => (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return;
      off.abort();
      releases.current.delete(pointerId);
      run?.();
    };
    window.addEventListener('pointerup', settle(done), { signal: off.signal });
    window.addEventListener('pointercancel', settle(done), { signal: off.signal });
    window.addEventListener('lostpointercapture', settle(lost), { signal: off.signal });
  };
  // This pointer's changes count for nothing until its release.
  const ignore = (pointerId: number) => {
    ignored.current.add(pointerId);
    onRelease(pointerId, () => ignored.current.delete(pointerId));
  };
  const held = (owner: Element) => {
    const live = scrubbing.current;
    return live?.owner === owner && !live.over;
  };
  const scrubStart = (owner: Element, pointerId: number, reset?: () => void) => {
    // A press means this pointer's earlier press is over, even when neither its release nor a
    // capture loss arrived: end what that press left first.
    scrubEnd(false, pointerId);
    ignored.current.delete(pointerId);
    // A control a live drag holds refuses any other pointer: its press, moves and release, and an
    // Alt reset too.
    if (held(owner)) return ignore(pointerId);
    // An Alt press is one discrete edit, which commits any open drag first; its pointer then
    // changes nothing more.
    if (reset) {
      ignore(pointerId);
      return reset();
    }
    // A press while another drag is open commits that drag first, never replacing it silently.
    const { now } = endScrub(); // → the edit the new drag starts from
    const session = { from: now, latest: now, over: false, owner, pointerId };
    scrubbing.current = session;
    // A lost capture ends the drag too, but its pointer stays ignored until its next press.
    onRelease(
      pointerId,
      () => {
        if (scrubbing.current === session) scrubEnd(false, pointerId);
        ignored.current.delete(pointerId);
      },
      () => scrubEnd(false, pointerId),
    );
  };
  // Ends a live drag: one step from its start value, or at net zero none and the start edit back,
  // so the project reads as saved. `now` is the edit after it and `step` the step it made.
  function endScrub(): { now: Edit; step?: Edit } {
    const drag = scrubbing.current;
    if (!drag || drag.over) return { now: editRef.current };
    drag.over = true;
    ignored.current.add(drag.pointerId);
    gesture.current = null;
    if (classifyChange(drag.from, drag.latest, null, 0).kind === 'none') {
      setEdit(drag.from);
      return { now: drag.from };
    }
    setHistory((previous) => [...previous.slice(-49), drag.from]);
    return { now: drag.latest, step: drag.from };
  }
  const scrubEnd = (canceled: boolean, pointerId: number) => {
    const drag = scrubbing.current;
    if (drag?.pointerId !== pointerId) return;
    // A cancelled drag ends at its start value: no step, and the start edit back.
    if (canceled) drag.latest = drag.from;
    endScrub();
    scrubbing.current = null;
  };
  // The recording's master gain, on the transport, toolbar and master strip: outside undo, but
  // still an edit that ends a drag, unless it is the master strip's own drag moving. That drag is
  // owned like any other and leaves no step, since the edit never changes under it.
  const setMasterGain = (db: number) => {
    if (!moving.current) endScrub();
    setRecordingGain(db);
  };
  // A change from the open drag's control is its move; an ignored pointer's changes nothing until
  // its release; any other control's change is an edit of its own. `pointerId` is the pointer
  // that last acted on `owner`, NaN when none did (a value set by code).
  const scrubMove = (apply: () => void, owner: Element, pointerId: number) => {
    if (ignored.current.has(pointerId)) return;
    if (scrubbing.current?.owner !== owner) return apply();
    moving.current = true;
    try {
      apply();
    } finally {
      moving.current = false;
    }
  };
  const scrub: Scrub = { onScrubStart: scrubStart, onScrubMove: scrubMove };
  // A dirty drag is a step waiting to happen, so Undo is ready: it ends the drag, then takes it back.
  const openDrag = scrubbing.current;
  const canUndo =
    history.length > 0 ||
    (!!openDrag &&
      !openDrag.over &&
      classifyChange(openDrag.from, openDrag.latest, null, 0).kind !== 'none');
  // Inspector edits: a drag's own moves go live, anything else through history.
  const inspect = (proposed: Edit) => {
    const drag = scrubbing.current;
    if (!drag || !moving.current) return change(proposed);
    drag.latest = proposed;
    setEdit(proposed);
  };
  // A mixer fader sets its track's registry gain in dB, live during a drag, one undo step after.
  const trackGainAt = (id: Track, db: number) =>
    inspect({
      ...edit,
      tracks: edit.tracks.map((t) =>
        t.id === id && t.kind === 'audio' ? { ...t, gain: trackGain(db) } : t,
      ),
    });
  // A strip's pan control sets its track's registry pan the same way; centre drops the field so
  // projects never touched by pan stay byte-identical.
  const trackPanAt = (id: Track, pan: number) =>
    inspect({
      ...edit,
      tracks: edit.tracks.map((t) => {
        if (t.id !== id || t.kind !== 'audio') return t;
        const { pan: _previous, ...rest } = t;
        return pan === 0 ? rest : { ...rest, pan };
      }),
    });
  // The Clip gain label drags like the layout fields, except on a locked lane: a drag edits live,
  // past the lock that change() enforces.
  const gainScrub =
    selectedClip && !locked.includes(selectedClip.track)
      ? {
          onScrub: (db: number) => inspect(gainEdit(db)),
          onStart: scrubStart,
          onEnd: scrubEnd,
          onMove: scrubMove,
        }
      : undefined;
  // Saved state is the identity of the saved edit and cursor tracks, never the undo history, which
  // keeps only 50 steps: undo restores earlier edits by identity, so undoing back reads as saved.
  const unsaved =
    edit !== savedEdit ||
    assets.some((a) => a.cursor !== savedCursors[a.id]) ||
    !sameTracks(muted, savedTracks.muted) ||
    !sameTracks(solo, savedTracks.solo) ||
    !sameTracks(locked, savedTracks.locked) ||
    !sameTracks(selectedTracks, savedTracks.selectedTracks) ||
    outputFps !== savedTracks.outputFps ||
    recordingGain !== savedTracks.recordingGain ||
    assets.some((a) => a.transcript && !savedTranscripts.includes(a.transcript)) ||
    transcription.running;
  const working = unsaved || exportProgress !== null || (readyVideo !== null && !readyVideo.saved);
  const readyUrl = readyVideo?.url;
  useEffect(() => {
    if (!readyUrl) return;
    saveVideo.current?.focus();
    // Released only on Discard, a new export or unmount, a task later than the bar closing.
    return () => void setTimeout(() => URL.revokeObjectURL(readyUrl), 0);
  }, [readyUrl]);
  useEffect(() => {
    if (!working) return;
    // The browser shows its own "leave site?" prompt; the text cannot be customised.
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [working]);
  const undo = useCallback(() => {
    // A live drag ends first, as its own step that this Undo then takes back.
    const { step } = endScrub();
    const steps = step ? [...history, step] : history;
    const previous = steps.at(-1);
    if (!previous) return;
    if (isCursorStep(previous)) {
      gesture.current = null;
      // An attachment still reading would land on top of what Undo restores, so it is dropped.
      stampEdit(previous.assetId);
      setAssets((all) =>
        all.map((a) => (a.id === previous.assetId ? { ...a, cursor: previous.cursor } : a)),
      );
    } else setEdit(previous);
    setHistory(steps.slice(0, -1));
    setMessage('Undid last edit.');
  }, [history]);
  // A paused seek sounds a short slice of the mix, so edit points can be found by ear. Seeks that
  // playback follows at once (L or Play at the end) or that no gesture drives (reopening a
  // project) pass sound: false - a 90 ms chirp there would read as a bug.
  const seek = useCallback(
    (next: number, sound = true) => {
      const target = Math.max(0, Math.min(duration - 1, Math.round(next)));
      setSpeed(0);
      player.current?.pause();
      player.current?.seekTo(target);
      frameRef.current = target;
      setFrame(target);
      if (sound)
        playSlices(
          mixAt(
            target,
            editRef.current.clips.filter((clip) => !clip.hidden),
            editRef.current.tracks,
            muted,
            assetsRef.current,
            recordingGain,
            solo,
          ),
        );
    },
    [duration, muted, solo, recordingGain, setFrame],
  );
  // Cut every unlocked clip `target` accepts at the playhead as one undo step; none is no step.
  const cutAt = useCallback(
    (target: (clip: Clip) => boolean) => {
      const next = splitLinked(
        edit.clips,
        frameRef.current,
        (c) => !locked.includes(c.track) && target(c),
        linking,
      );
      if (next === edit.clips) {
        setMessage('No unlocked clip crosses the playhead there. Nothing was split.');
        return;
      }
      const cuts = next.length - edit.clips.length;
      if (change({ ...edit, clips: next }))
        setMessage(`Split ${cuts} clip${cuts === 1 ? '' : 's'}. Source timing preserved.`);
    },
    [edit, locked, change, linking],
  );
  const split = useCallback(
    () => cutAt((c) => c.id === selected || selectedTracks.includes(c.track)),
    [cutAt, selected, selectedTracks],
  );
  const splitAll = useCallback(() => cutAt(() => true), [cutAt]);
  // Hovering a cuttable frame seeks the real playhead there; it is no edit, and playback is not fought.
  const razorHover = useCallback(
    (at: number) => {
      if (speed === 0 && at !== frameRef.current) seek(at);
    },
    [speed, seek],
  );
  const razor = useCallback(
    (id: string, at: number) => {
      const next = splitLinked(edit.clips, at, (c) => c.id === id, linking);
      if (next === edit.clips) return; // a clip edge or a gap is no cut
      if (!change({ ...edit, clips: next })) return;
      setMessage('Razor cut. Source timing preserved.');
      seek(at); // the playhead stays on the cut frame
    },
    [edit, change, seek, linking],
  );
  // One command for pool drops and keyboard placement. It reads the source and the edit as they
  // are at release, and a lock refuses it through change().
  const place = useCallback(
    (assetId: string, target: DropTarget, at: number) => {
      const source = assets.find((a) => a.id === assetId);
      if (!source) return;
      const rule = { targets, linking };
      const result = placeMedia(edit.tracks, edit.clips, placed(source), target, at, rule);
      if ('refused' in result) {
        setMessage(`${result.refused} Nothing was placed.`);
        return;
      }
      if (!change({ ...edit, tracks: result.tracks, clips: result.clips })) return;
      const [first] = result.placed;
      setSelected(first.id);
      const onto = result.placed.map((c) => labelOf(result.tracks, c.track)).join(' and ');
      setMessage(`Placed ${source.name} on ${onto} at ${(first.start / FPS).toFixed(1)} seconds.`);
    },
    [assets, edit, change, targets, linking],
  );
  // A trimmed or moved clip, released: it overwrites what it lands on as one undo step, and a move
  // with linking on takes its link's members along, refused whole when any member's lane is
  // locked. A pointer release or a key command passes `discrete`, so it never folds into an edit
  // made within the same 800 ms.
  const putClip = useCallback(
    (clip: Clip, discrete = false) => {
      setSpeed(0);
      const held = lockedMember(edit.clips, clip, linking, locked);
      if (held) return setMessage(`${labelOf(edit.tracks, held)} is locked.`);
      const clash = memberClash(edit.clips, clip, linking);
      if (clash)
        return setMessage(
          `Linked clips would overlap on ${labelOf(edit.tracks, clash)}. Nothing moved.`,
        );
      change({ ...edit, clips: placeClip(edit.clips, clip, linking) }, discrete);
    },
    [edit, change, linking, locked],
  );
  // Hide or show one whole clip as one undo step; change() refuses it on a locked lane.
  const toggleHidden = useCallback(
    (id: string) =>
      change(
        {
          ...edit,
          clips: edit.clips.map((clip) => {
            if (clip.id !== id) return clip;
            const { hidden, ...shown } = clip;
            return hidden ? shown : { ...shown, hidden: true };
          }),
        },
        true,
      ),
    [edit, change],
  );
  // Chapters are one undo step per change; none left means the edit carries no list at all.
  const setChapters = useCallback(
    (next: Chapter[]) => change({ ...edit, chapters: next.length ? next : undefined }),
    [edit, change],
  );
  const markChapter = useCallback(() => {
    const at = frameRef.current;
    const next = addChapter(edit.chapters ?? [], at);
    if (!next) return setMessage('A chapter already sits at this frame.');
    if (setChapters(next)) {
      selectChapter(chapterId({ frame: at, title: '' }));
      setMessage(`Chapter added at ${timecode(at)}.`);
    }
  }, [edit, setChapters]);
  // X selects the clip under the playhead; [ and ] trim the selected clip's start or end to it.
  const selectUnder = useCallback(() => {
    const clip = clipAt(edit.clips, edit.tracks, selectedTracks, frameRef.current);
    if (clip) setSelected(clip.id);
  }, [edit, selectedTracks]);
  const trimSelected = useCallback(
    (side: 'left' | 'right') => {
      const next = selectedClip && trimTo(selectedClip, side, frameRef.current);
      if (next) putClip(next, true);
    },
    [selectedClip, putClip],
  );
  // An agent's trim or cut (CLIP-49): the [ ] and Razor model functions, one discrete undo step
  // each, so two agent edits in a row never fold into one. False when nothing changed.
  const agentEdit = useCallback(
    (id: string, action: 'trimStart' | 'trimEnd' | 'split', at: number) => {
      const target = edit.clips.find((c) => c.id === id && !locked.includes(c.track));
      if (!target) return false;
      const clips =
        action === 'split'
          ? agentCut(edit.clips, id, at, linking)
          : agentTrim(edit.clips, target, action, at);
      if (!clips) return false;
      setSpeed(0);
      return change({ ...edit, clips }, true);
    },
    [edit, locked, change, linking],
  );
  // Up and Down step the playhead to the previous and next edit point.
  const jumpEdit = useCallback(
    (step: 1 | -1) => {
      const to = editPoint(edit.clips, locked, duration, frameRef.current, step);
      if (to !== undefined) seek(to);
    },
    [edit.clips, locked, duration, seek],
  );
  const copyChapters = useCallback(() => {
    navigator.clipboard.writeText(chapterList(edit.chapters ?? [], duration)).then(
      () => setMessage(`Copied ${chapters.length} chapter${chapters.length === 1 ? '' : 's'}.`),
      () => setMessage('Could not copy chapters. The browser refused clipboard access.'),
    );
  }, [edit, duration, chapters.length]);
  const removeMarked = useCallback(() => {
    if (selectedChapter) setChapters(removeChapter(edit.chapters ?? [], selectedChapter.frame));
  }, [edit, selectedChapter, setChapters]);
  // Releases a background image this control imported once no edit, current or in history, uses it:
  // dropped from the library, its object URL revoked after React has swapped it out. A source the
  // user imported themselves is never in the set, so it stays.
  useEffect(() => {
    const edits = [edit, ...history.filter((step): step is Edit => !isCursorStep(step))];
    const gone = assets.filter(
      (a) => backgroundOwned.current.has(a.id) && !isReferenced(a.id, edits),
    );
    if (!gone.length) return;
    gone.forEach((a) => {
      backgroundOwned.current.delete(a.id);
      stamps.current.delete(a.id);
    });
    const ids = new Set(gone.map((a) => a.id));
    setAssets((previous) => previous.filter((a) => !ids.has(a.id)));
    setSourceId((current) =>
      ids.has(current) ? (assets.find((a) => !ids.has(a.id))?.id ?? '') : current,
    );
    setTimeout(() => gone.forEach((a) => URL.revokeObjectURL(a.url)), 0);
  }, [assets, edit, history]);
  // Choose or replace the background image: read the file first, so a corrupt one changes nothing.
  const chooseBackground = async (file: File) => {
    setBusy(true);
    try {
      const imported = await readBackgroundImage(file);
      const next = setBackgroundImage(edit.tracks, edit.clips, background, imported.id, duration);
      if (!change({ ...edit, ...next })) {
        URL.revokeObjectURL(imported.url);
        return;
      }
      backgroundOwned.current.add(imported.id);
      setAssets((previous) => [...previous, imported]);
      setMessage(`Background image ${imported.name} set.`);
    } catch (error) {
      setMessage(
        `Could not use ${file.name}. ${error instanceof Error ? error.message : 'Unsupported file.'}`,
      );
    } finally {
      setBusy(false);
    }
  };
  const removeBackground = () => {
    if (background.kind !== 'image') return;
    const next = { ...edit, clips: removeBackgroundImage(edit.clips, background.clip) };
    if (!change(next)) return;
    setMessage('Background image removed.');
  };
  // Selected tracks go with their clips as one undo step; change() refuses a locked lane, as ever.
  const removeSelectedTracks = useCallback(() => {
    const removed = {
      ...edit,
      tracks: edit.tracks.filter((t) => !selectedTracks.includes(t.id)),
      clips: edit.clips.filter((c) => !selectedTracks.includes(c.track)),
    };
    if (!change(removed)) return;
    setSelectedTracks([]);
    const labels = selectedTracks.map((id) => edit.tracks.find((t) => t.id === id)?.label ?? id);
    setMessage(
      labels.length === 1
        ? `${labels[0]} and its clips removed.`
        : `${labels.length} tracks and their clips removed.`,
    );
  }, [edit, selectedTracks, change]);
  const removeSelected = useCallback(() => {
    // A selected track owns Delete, finer selections included: Split keeps both alive at once.
    if (selectedTracks.length) {
      removeSelectedTracks();
      return;
    }
    if (selectedZoom) {
      change({ ...edit, zooms: edit.zooms.filter((z) => z.id !== selected) });
      return;
    }
    if (selectedClip) {
      change({ ...edit, clips: edit.clips.filter((c) => c.id !== selected) });
      return;
    }
    removeMarked();
  }, [
    edit,
    selected,
    selectedZoom,
    selectedClip,
    selectedTracks,
    change,
    removeMarked,
    removeSelectedTracks,
  ]);

  const hasAssets = assets.length > 0;
  useEffect(() => {
    const ref = player.current;
    if (!ref) return;
    let lastPaint = 0;
    const update = ({ detail }: { detail: { frame: number } }) => {
      // Rewind owns its seek clock; delayed player events must not move it backwards or forwards.
      if (rewinding.current) return;
      frameRef.current = detail.frame;
      const now = performance.now();
      if (!ref.isPlaying() || now - lastPaint >= 100) {
        setFrame(detail.frame);
        lastPaint = now;
      }
    };
    const ended = () => setSpeed(0);
    // Painting is throttled while playing, so a pause shows the frame the player really holds.
    const paused = () => setFrame(frameRef.current);
    ref.addEventListener('frameupdate', update);
    ref.addEventListener('ended', ended);
    ref.addEventListener('pause', paused);
    return () => {
      ref.removeEventListener('frameupdate', update);
      ref.removeEventListener('ended', ended);
      ref.removeEventListener('pause', paused);
    };
  }, [hasAssets, setFrame]);
  // Flush the last rewind seek before a paused or changed-speed readout can paint.
  useLayoutEffect(() => {
    rewinding.current = speed < 0;
    // Shuttle or rewind owns the transport's sound; no scrub slice may ring over it.
    if (speed !== 0) stopSlices();
    if (speed > 0) {
      player.current?.play();
      return;
    }
    player.current?.pause();
    if (speed === 0) return;
    // Undo can shorten the timeline while the player has already clamped its held media.
    frameRef.current = Math.min(frameRef.current, duration - 1);
    setFrame(frameRef.current);
    // Browsers cannot play media backwards. Rewind seeks video silently at 30fps.
    let last = performance.now();
    let lastPaint = last;
    let remainder = 0;
    let animation: number;
    const tick = (now: number) => {
      // A queued rAF timestamp can precede the layout effect that started this clock.
      remainder += (Math.max(0, now - last) / 1000) * FPS * Math.abs(speed);
      last = now;
      const steps = Math.floor(remainder);
      remainder -= steps;
      if (steps) {
        const target = Math.max(0, frameRef.current - steps);
        frameRef.current = target;
        player.current?.seekTo(target);
        if (now - lastPaint >= 100) {
          setFrame(target);
          lastPaint = now;
        }
        if (!target) {
          setSpeed(0);
          return;
        }
      }
      animation = requestAnimationFrame(tick);
    };
    const visibilitychange = () => {
      if (document.hidden) setSpeed(0);
    };
    document.addEventListener('visibilitychange', visibilitychange);
    animation = requestAnimationFrame(tick);
    return () => {
      document.removeEventListener('visibilitychange', visibilitychange);
      cancelAnimationFrame(animation);
      rewinding.current = false;
      setFrame(frameRef.current);
    };
  }, [speed, duration, setFrame]);

  const addZoom = useCallback(() => {
    const start = frameRef.current;
    const length = Math.min(4 * FPS, duration - start);
    if (length < ZOOM_LIMITS.minFrames) {
      setMessage('Move the playhead earlier to leave at least 0.2 seconds for a zoom.');
      return;
    }
    const zoom: Zoom = {
      id: crypto.randomUUID(),
      start,
      duration: length,
      scale: 1.8,
      x: 50,
      y: 50,
      follow: 'focused',
    };
    if (zoomsOverlap(edit.zooms, zoom)) {
      setMessage('Zooms cannot overlap. Choose another time or edit the existing zoom.');
      return;
    }
    change({ ...edit, zooms: [...edit.zooms, zoom] });
    setSelected(zoom.id);
    setMessage(
      length < 4 * FPS
        ? `Zoom shortened to ${Number((length / FPS).toFixed(2))} seconds at the sequence end. Adjust it in the inspector.`
        : '4-second zoom added at the playhead. Adjust its timing and focus in the inspector.',
    );
  }, [duration, edit, change]);

  // Delete follows the last panel the user pressed or focused, not document.activeElement, which
  // drops to the body whenever the app removes or disables the focused control.
  const inTimeline = useRef(false);
  const inSource = useRef(false);
  const timelineZoom = useRef<((command: 1 | -1 | 'fit') => void) | null>(null);
  const sourceMark = useRef<((which: 'in' | 'out') => void) | null>(null);
  // The timeline's in/out points: in memory, not saved, no undo; Save range reads them. Setting a
  // point again moves it.
  const [points, setPoints] = useState<{ in: number | null; out: number | null }>({
    in: null,
    out: null,
  });
  useEffect(() => {
    const track = (event: Event) => {
      const element = event.target instanceof Element ? event.target : null;
      inTimeline.current = !!element?.closest('#sequence-pane');
      inSource.current = !!element?.closest('#source-pane');
    };
    // A pool drop lands in the timeline, so it hands Delete to the clip it selects.
    const events = ['pointerdown', 'focusin', 'drop'];
    for (const name of events) window.addEventListener(name, track, true);
    return () => {
      for (const name of events) window.removeEventListener(name, track, true);
    };
  }, []);

  useLayoutEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (commandMenuOpen) return;
      if (help || busy || exportProgress !== null || markingMouse || exportDialog.current?.open)
        return;
      // A label drag owns the edit until it ends: a shortcut now would be overwritten by the next
      // move or leave a stray undo step. Escape still cancels it, through bindDrag.
      if (scrubbing.current) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      // A modal dialog (Publish, or any native one such as Sync) owns its keys; the timeline
      // behind it must not move.
      if (target?.closest('[role="dialog"][aria-modal="true"]')) return;
      if (document.querySelector('dialog:modal')) return;
      let key = event.key.toLowerCase();
      // Checkboxes and menus keep their own keys but give Space to transport. Enter replaces
      // their Space action: it toggles a checkbox and opens a menu, whose arrow keys still work
      // where showPicker is unavailable. A slider keeps only its movement keys, so a scrubbed
      // playhead still takes every shortcut. Text and number entry keep every key.
      const slider = target instanceof HTMLInputElement && target.type === 'range';
      if (slider && (key === 'enter' || SLIDER_KEYS.includes(key))) return;
      // A file input gives only Space to transport, so it never opens the chooser; Enter and
      // clicks still do.
      const file = target instanceof HTMLInputElement && target.type === 'file';
      if (file && key !== ' ') return;
      // An open list or clip menu keeps every key, Space included, so nothing acts on the selection
      // behind it. A closed menu trigger keeps Enter, arrows and typing; Space there still plays.
      if (target?.closest('[data-slot="select-content"], [role="menu"]')) return;
      if (target?.closest('[data-slot="select-trigger"]') && key !== ' ') return;
      if (target instanceof HTMLInputElement && !slider && !file && target.type !== 'checkbox')
        return;
      if (target instanceof HTMLSelectElement || target instanceof HTMLInputElement) {
        if (key === 'enter' && target.type !== 'range') {
          event.preventDefault();
          if (target instanceof HTMLSelectElement) {
            try {
              target.showPicker();
            } catch {
              // Arrow keys still change a closed select.
            }
          } else if (!event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
            // One toggle (and one undo step) per press, never per auto-repeat or browser chord.
            target.click();
          }
        }
        if (key !== ' ' && !slider) return;
      } else if (target?.tagName === 'TEXTAREA' || target?.isContentEditable) return;
      if (
        key === '?' &&
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        target?.closest('#sequence-pane')
      ) {
        if (event.repeat) return;
        event.preventDefault();
        commandOpener.current = target;
        setCommandMenuOpen(true);
        return;
      }
      // Physical K, so Option+K's dead key still matches; only the platform's one modifier.
      if (
        event.code === 'KeyK' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        (MAC ? event.metaKey && !event.altKey : event.altKey && !event.metaKey)
      ) {
        event.preventDefault();
        if (!event.repeat) splitAll();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) {
        // Chords belong to the browser. Undo is the only one the editor takes; there is no redo.
        if (key === 'z' && !event.altKey && !event.shiftKey) {
          event.preventDefault();
          undo();
        }
        return;
      }
      // From here on a key stands for the default of the action it holds; see shortcuts.ts.
      key = defaultKey(bindings, key);
      if (key === 'b') {
        if (event.repeat || event.shiftKey) return;
        event.preventDefault();
        addZoom();
        return;
      }
      const clipKeys = new Map([
        ['x', selectUnder],
        ['[', () => trimSelected('left')],
        [']', () => trimSelected('right')],
      ]);
      if (runClipKey(clipKeys, event, key)) return;
      // Like Delete, only once the timeline has been pressed or focused: a button elsewhere keeps
      // its panel's native scrolling.
      const step = editStep(event, key);
      if (step && inTimeline.current) {
        event.preventDefault();
        jumpEdit(step);
        return;
      }
      if (key === 'm') {
        if (event.repeat || event.shiftKey) return;
        event.preventDefault();
        markChapter();
        return;
      }
      // Display only: the scale changes how long the timeline looks, never a clip. Matched by the
      // typed character, so the keys follow the user's layout.
      if (key === '-' || key === '=') {
        event.preventDefault();
        timelineZoom.current?.(key === '=' ? 1 : -1);
        return;
      }
      if (key === '\\') {
        event.preventDefault();
        timelineZoom.current?.('fit');
        return;
      }
      // In and out points follow the panel that owns the keys, like Delete: the source's drive
      // insertion; the timeline's mark the range Save range cuts.
      if (key === 'i' || key === 'o') {
        if (event.repeat || event.shiftKey) return;
        const which = key === 'i' ? ('in' as const) : ('out' as const);
        if (inSource.current) {
          event.preventDefault();
          sourceMark.current?.(which);
        } else if (inTimeline.current) {
          event.preventDefault();
          setPoints((points) => ({ ...points, [which]: frameRef.current }));
        }
        return;
      }
      // Deletion belongs to the timeline: after a press or focus anywhere else the keys are left alone.
      const deletion = key === 'delete' || key === 'backspace';
      if (deletion && !inTimeline.current) return;
      if (['j', 'k', 'l', ' ', 'arrowleft', 'arrowright', 'delete', 'backspace'].includes(key))
        event.preventDefault();
      if (key === 'j') setSpeed((s) => (s < 0 ? Math.max(-4, s * 2) : -1));
      if (key === 'k') setSpeed(0);
      if (key === 'l') {
        if (frameRef.current >= duration - 1) seek(0, false);
        setSpeed((s) => (s > 0 ? Math.min(4, s * 2) : 1));
      }
      if (key === ' ' && !event.repeat) setSpeed((s) => (s ? 0 : 1));
      // Shift steps ten frames at a time, but only when the timeline owns the keys, like Delete.
      const arrowStep = event.shiftKey && inTimeline.current ? 10 : 1;
      if (key === 'arrowleft') seek(frameRef.current - arrowStep);
      if (key === 'arrowright') seek(frameRef.current + arrowStep);
      if (key === 'c' && !event.shiftKey) setTool('razor');
      if (key === 'v' && !event.shiftKey) setTool('select');
      if (deletion) removeSelected();
    };
    if (mode !== 'video') return; // Video's shortcuts must not edit a hidden timeline
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [
    mode,
    duration,
    seek,
    splitAll,
    removeSelected,
    undo,
    help,
    bindings,
    commandMenuOpen,
    busy,
    exportProgress,
    markingMouse,
    addZoom,
    markChapter,
    selectUnder,
    trimSelected,
    jumpEdit,
  ]);
  const [importing] = useState(createImportStore);
  const importFiles = useCallback(
    async (picked: FileList) => {
      setBusy(true);
      const files = Array.from(picked);
      const { results, failures, cancelled, library } = await importAll(files, {
        library: assetsRef.current, // the library as it will be once the state updates below land
        edit: () => editRef.current,
        importing,
        onImported: (result) => {
          setAssets((previous) => placeAsset(previous, result));
          setSourceId(result.imported.id);
        },
      });
      const relinked = results.flatMap(({ replaces }) => (replaces ? [replaces] : [])); // → Asset[]
      // The old URLs go once React has swapped the new assets in.
      setTimeout(() => relinked.forEach((old) => URL.revokeObjectURL(old.url)), 0);
      // One message after the loop, so a success cannot overwrite the failures before them.
      const summary = importSummary(
        results.length - relinked.length,
        relinked.map((old) => old.name),
        [
          ...failures,
          cancelled ? `Import cancelled. ${results.length} of ${files.length} imported.` : null,
          librarySizeWarning(library),
        ],
      );
      if (summary) setMessage(summary);
      setBusy(false);
    },
    [importing],
  );
  // The source range onto the header targets as one undo step; a picture and its sound inserted
  // together are one link.
  const insert = useCallback(
    (offset: number, duration: number) => {
      if (!asset) return;
      const at = frameRef.current;
      const lanes = sourceLanes(edit.tracks, asset, targets, linking);
      const clips = targetClips(asset.id, lanes, { offset, duration }).map((clip) => ({
        ...clip,
        start: at,
      }));
      if (!clips.length) {
        setMessage(`No ${asset.kind === 'audio' ? 'audio' : 'video'} track takes ${asset.name}.`);
        return;
      }
      const next = { ...edit, clips: clips.reduce((all, c) => insertClip(all, c, at), edit.clips) };
      const failure = stillInsertionError(asset, next, assets);
      if (failure) {
        setMessage(failure);
        return;
      }
      if (!change(next)) return;
      setSelected(clips[0].id);
      const onto = clips.map((c) => labelOf(edit.tracks, c.track)).join(' and ');
      setMessage(`Inserted ${asset.name} onto ${onto}.`);
    },
    [asset, assets, edit, change, targets, linking],
  );
  const downloadBlob = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const saveProject = async () => {
    setBusy(true);
    setSpeed(0);
    try {
      const tracks = { solo, locked, selectedTracks, outputFps, gain: recordingGain };
      const { file, omitted } = await serializeProject(edit, assets, muted, tracks);
      downloadBlob(file, 'developer-walkthrough.clipper.json');
      setSavedEdit(edit);
      setSavedTracks({ muted, solo, locked, selectedTracks, outputFps, recordingGain });
      setSavedTranscripts(assets.map((a) => a.transcript));
      setSavedCursors(Object.fromEntries(assets.map((a) => [a.id, a.cursor])));
      // The next change starts a new step, so Undo can return to exactly what was saved.
      gesture.current = null;
      const done = omitted.length
        ? `Portable project saved. Left out unused media: ${omitted.join(', ')}. ` +
          'It could not be read or did not fit in the file.'
        : 'Portable project saved with source media included. No relinking needed.';
      announce(setMessage, done);
    } catch (error) {
      const text = `Could not save project. ${error instanceof Error ? error.message : 'Unknown error.'}`;
      announce(setMessage, text, true);
    } finally {
      setBusy(false);
    }
  };
  // The In/Out range of the timeline, null until both make one.
  const range = useMemo(() => rangeOfPoints(points, duration), [points, duration]);
  // The teaser's ranges in the order added: tray state only, outside undo and the saved project.
  const [teaser, setTeaser] = useState<FrameRange[]>([]);
  // Saves `ranges` joined as a project of its own with only the media they use. This project, its
  // undo history, its saved state, the In/Out points and the tray are left as they are.
  const saveDerived = async (
    what: 'range' | 'teaser',
    ranges: FrameRange[],
    name: string,
    done: string,
  ) => {
    setBusy(true);
    setSpeed(0);
    try {
      const derived = teaserOf(edit, ranges);
      const tracks = { solo, locked, selectedTracks, outputFps, gain: recordingGain };
      const { file } = await serializeProject(derived, usedAssets(derived, assets), muted, tracks);
      downloadBlob(file, `developer-walkthrough-${name}.clipper.json`);
      announce(setMessage, done);
    } catch (error) {
      const text = `Could not save ${what}. ${error instanceof Error ? error.message : 'Unknown error.'}`;
      announce(setMessage, text, true);
    } finally {
      setBusy(false);
    }
  };
  // Builds captions from the dialogue of the audible voice tracks, in the In/Out range when there
  // is one, as one undo step.
  // A point set but no range (In after Out) is not "no marks": nothing is built then.
  const badMarks = !range && (points.in !== null || points.out !== null);
  const captionsMade = useMemo(
    () => (badMarks ? { edit, count: 0 } : createCaptions(edit, muted, solo, assets, range)),
    [edit, muted, solo, assets, range, badMarks],
  );
  const makeCaptions = () => {
    if (!captionsMade.count)
      return announce(setMessage, 'No dialogue to caption. Transcribe a voice source first.', true);
    if (change(captionsMade.edit, true))
      announce(
        setMessage,
        `Created ${captionsMade.count} caption${captionsMade.count === 1 ? '' : 's'}.`,
      );
  };
  // The fillers and silences of the audible dialogue, derived live from the edit and transcripts.
  const suggested = useMemo(
    () => suggestedCuts(edit.clips, edit.tracks, muted, solo, assets),
    [edit.clips, edit.tracks, muted, solo, assets],
  );
  // Takes the given cuts out of every track as one undo step; a locked track refuses it whole.
  const applyCuts = (cuts: FrameRange[]) => {
    if (!cuts.length) return;
    const frames = cuts.reduce((sum, { start, end }) => sum + end - start, 0);
    if (change(rippleRemove(edit, cuts), true))
      announce(
        setMessage,
        `Removed ${cuts.length} cut${cuts.length === 1 ? '' : 's'}, ${frames} frames.`,
      );
  };
  const sync = useTimecodeSync({
    selected,
    edit,
    editRef,
    assets,
    locked,
    change,
    setMessage,
    announce: (text, failed) => announce(setMessage, text, failed),
  });
  // Cut to active speaker: the dialog's pairing, then one Undo adding the planned top track and
  // hiding the angles. Planned again on apply, so it reads the timeline as it is then.
  const [speaker, setSpeaker] = useState<SpeakerView | null>(null);
  const peaks = () => Object.fromEntries(assets.map((a) => [a.id, a.peaks]));
  // The plan over the timeline as it is now, or undefined after saying why there is none. Its
  // angles are `hide`: a plan over the whole timeline hides exactly the angles it cut between.
  const planSpeaker = (options?: { pairs: Record<Track, Track>; angles: Track[] }) => {
    try {
      const plan = planActiveSpeaker({ ...edit, peaks: peaks(), options });
      if (plan.hide.length >= 2) return plan;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
    announce(setMessage, 'Cut to active speaker needs two camera angles with clips.', true);
  };
  const startSpeaker = () => {
    const plan = planSpeaker();
    if (plan) setSpeaker(speakerView(plan, edit.tracks));
  };
  // Cut checks the timeline again first: a pairing planned before it changed is reviewed, never cut.
  const applySpeaker = (view: SpeakerView) => {
    const now = planSpeaker();
    if (!now) return setSpeaker(null);
    const review = reviewSpeakers(view, speakerView(now, edit.tracks));
    setSpeaker(review);
    if (review)
      return announce(setMessage, 'The timeline changed. Review the pairing, then Cut.', true);
    // Unchanged since it was planned, so the reviewed angles still plan.
    const options = { pairs: view.pairs, angles: Object.keys(view.pairs) };
    const plan = planActiveSpeaker({ ...edit, peaks: peaks(), options });
    if (change(speakerEdit(edit, plan), true))
      announce(setMessage, `Cut to active speaker: ${plan.clips.length} shots.`);
  };
  const saveRange = () =>
    range &&
    saveDerived(
      'range',
      [range],
      `range-${range.start}-${range.end}`,
      `Range saved: ${range.end - range.start} frames from ${range.start}.`,
    );
  const saveTeaser = () => {
    const frames = teaser.reduce((sum, { start, end }) => sum + end - start, 0);
    const count = `${teaser.length} range${teaser.length === 1 ? '' : 's'}`;
    return saveDerived(
      'teaser',
      teaser,
      `teaser-${teaser.length}-${teaser.length === 1 ? 'range' : 'ranges'}`,
      `Teaser saved: ${count}, ${frames} frames.`,
    );
  };
  // Opening replaces the whole edit and its undo history, so unsaved work needs a yes first.
  const mayDiscard = () =>
    !unsaved || window.confirm('Open this project and discard your unsaved edits?');
  const openProject = async (file: File) => {
    // The new project replaces the sources, so a running transcription has nowhere to land.
    transcription.cancel();
    setBusy(true);
    setSpeed(0);
    const imported: Asset[] = [];
    try {
      const project = parseProject(await file.text());
      for (const media of project.media) {
        const response = await fetch(media.data);
        const read = await readMedia(await response.blob(), media.name, media.id, media.cursor);
        imported.push({ ...read, transcript: media.transcript });
        if ((imported[imported.length - 1].kind === 'image') !== (media.kind === 'image'))
          throw new Error(`Image kind does not match embedded media ${media.name}.`);
      }
      validateSources(project.edit, imported);
      // Synchronously, before the new edit and assets commit: no tool of a request started in this
      // project may read the next one. A failed or declined open leaves the request running.
      cancelForOpen();
      setSpeaker(null); // → its angles belong to the project being replaced
      const previous = assets;
      setAssets(imported);
      const opened = {
        ...project.edit,
        zooms: resolveZooms(
          project.edit.zooms,
          project.edit.clips,
          imported,
          project.edit.layout,
          project.edit.tracks,
        ),
      };
      endScrub();
      setEdit(opened);
      setSavedEdit(opened);
      setMuted(project.muted);
      setSolo(project.solo);
      setLocked(project.locked);
      setSelectedTracks(project.selectedTracks);
      setOutputFps(project.outputFps);
      setRecordingGain(project.gain);
      setSavedTranscripts(imported.map((a) => a.transcript));
      setSavedCursors(Object.fromEntries(imported.map((a) => [a.id, a.cursor])));
      // A sidecar still reading belongs to the replaced project: its source URL is gone.
      stamps.current.clear();
      setSavedTracks({
        muted: project.muted,
        solo: project.solo,
        locked: project.locked,
        selectedTracks: project.selectedTracks,
        outputFps: project.outputFps,
        recordingGain: project.gain,
      });
      setHistory([]);
      setTeaser([]); // → its ranges were taken from the project that is gone
      setSelected(project.edit.clips[0]?.id ?? '');
      setSourceId(imported[0]?.id ?? '');
      seek(0, false);
      setTimeout(() => previous.forEach((a) => URL.revokeObjectURL(a.url)), 0);
      const done = 'Project reopened. Embedded media restored locally; no relinking or upload.';
      announce(setMessage, done);
    } catch (error) {
      imported.forEach((a) => URL.revokeObjectURL(a.url));
      const text = `Could not open project. ${error instanceof Error ? error.message : 'Invalid project.'}`;
      announce(setMessage, text, true);
    } finally {
      setBusy(false);
    }
  };
  const { aspect } = edit.layout;
  const output =
    aspect === 'vertical' ? VERTICAL_OUTPUT : OUTPUT_SIZES[aspect === 'square' ? 1080 : wideWidth];
  const exportBasename = `developer-walkthrough-${output.suffix}`;
  const exportVideo = async () => {
    setSpeed(0);
    setExportProgress(0);
    setReadyVideo(null);
    const controller = new AbortController();
    exportAbort.current = controller;
    let progress = 0;
    try {
      const { renderVideo } = await import('./export');
      const blob = await renderVideo({
        ...edit,
        assets,
        muted,
        solo,
        width: output.width,
        format: exportFormat,
        fps: outputFps,
        gain: recordingGain,
        onProgress: (value) => {
          const next = Math.round(value * 100) / 100;
          if (next === progress) return;
          progress = next;
          setExportProgress(next);
        },
        signal: controller.signal,
      });
      setReadyVideo({
        url: URL.createObjectURL(blob),
        name: `${exportBasename}.${blob.type.slice('video/'.length).replace('quicktime', 'mov')}`,
        size: blob.size,
        saved: false,
      });
      const done = `Video exported at ${output.width} × ${output.height}, ${fpsName(outputFps)}. Rendered locally.`;
      announce(setMessage, done);
    } catch (error) {
      if (controller.signal.aborted) setMessage('Export cancelled.');
      else {
        const text = `Export failed. ${error instanceof Error ? error.message : 'Unknown error.'}`;
        announce(setMessage, text, true);
      }
    } finally {
      setExportProgress(null);
      exportAbort.current = null;
    }
  };
  // The Publish dialog's poster frames, through the same renderer as Copy frame.
  const renderPublishFrame = useCallback(
    (frame: number) =>
      import('./export').then(({ renderFrameImage }) =>
        renderFrameImage({ ...edit, assets, width: output.width, frame }),
      ),
    [edit, assets, output.width],
  );
  const startPublish = () => {
    setSpeed(0);
    player.current?.pause();
    return Math.min(Math.max(0, frameRef.current), duration - 1);
  };
  const copyFrame = async () => {
    // Not disabled while copying: a disabled button drops keyboard focus.
    if (copying) return;
    setSpeed(0);
    player.current?.pause();
    // Everything the image needs is captured now, so a later seek or edit cannot change it.
    const snapshot = {
      ...edit,
      assets,
      width: output.width,
      frame: Math.min(Math.max(0, frameRef.current), duration - 1),
    };
    setCopying(true);
    try {
      assertImageClipboard();
      // The promise goes straight into the item so the write starts inside the click.
      const png = import('./export').then(({ renderFrameImage }) => renderFrameImage(snapshot));
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      const done = `Frame ${snapshot.frame} copied as ${output.width} × ${output.height} PNG. Rendered locally.`;
      announce(setMessage, done);
    } catch (error) {
      const text = `Could not copy frame. ${error instanceof Error ? error.message : 'Unknown error.'}`;
      announce(setMessage, text, true);
    } finally {
      setCopying(false);
    }
  };
  // Stable across playback frames, so the memoized track headers skip those renders.
  const trackToggles = useMemo(
    () => ({ muted, solo, locked, selected: selectedTracks }),
    [muted, solo, locked, selectedTracks],
  );
  const toggleTrackIn = useCallback((list: keyof typeof trackToggles, track: Track) => {
    endScrub(); // outside undo, but still an edit that ends a drag
    ({ muted: setMuted, solo: setSolo, locked: setLocked, selected: setSelectedTracks })[list](
      (previous) => toggleTrack(previous, track),
    );
  }, []);
  const moveTrackBy = useCallback(
    (id: Track, step: 1 | -1) => change({ ...edit, tracks: moveTrack(edit.tracks, id, step) }),
    [change, edit],
  );
  // The eye: a registry edit, so Undo restores it and Save keeps it; painting skips the layer.
  const hideTrack = useCallback(
    (id: Track) => change({ ...edit, tracks: toggleTrackHidden(edit.tracks, id) }, true),
    [change, edit],
  );
  // A double-click on a pool slide: Infographics opens on it, and the video edit stays as it is.
  const openSlide = useCallback(
    (id: string) => {
      openInDeck(id);
      setSpeed(0);
      setMode('infographics');
    },
    [openInDeck],
  );
  const libraryView = useMemo(
    () => (
      <MediaLibrary
        assets={assets}
        selected={sourceId}
        onSelect={(id, seconds) => {
          setSourceId(id);
          setSelected('');
          // A scrubbed card's position is adopted into the source preview on this deliberate
          // click; hovering the pool never moves it.
          const chosen = assets.find((a) => a.id === id);
          if (seconds !== undefined && chosen) setSourceSeek({ url: chosen.url, time: seconds });
        }}
        onImport={importFiles}
        renderSlides={(thumbnail) =>
          deck.slides.map((slide) => (
            <SlideCard
              key={slide.id}
              slide={slide}
              thumbnail={thumbnail}
              onOpen={() => openSlide(slide.id)}
              onRemove={() => removeSlide(slide)}
            />
          ))
        }
        onDrag={setDragAsset}
        onSidecar={(id, files) =>
          dropSidecar(
            assets.find((a) => a.id === id),
            files,
          )
        }
        busy={busy}
      >
        {mode === 'video' && (
          <PlaceOnTimeline
            asset={asset}
            tracks={edit.tracks}
            lane={sourceLane}
            onPlace={(target, seconds) =>
              place(sourceId, target, seconds === null ? frameRef.current : seconds * FPS)
            }
          />
        )}
      </MediaLibrary>
    ),
    [
      assets,
      asset,
      sourceId,
      busy,
      edit.tracks,
      place,
      sourceLane,
      importFiles,
      mode,
      deck.slides,
      openSlide,
      removeSlide,
    ],
  );
  const sourceView = useMemo(
    () => (
      <SourceMonitor
        asset={asset}
        tracks={edit.tracks}
        lane={sourceLane}
        onInsert={insert}
        time={sourceTime}
        onTime={seekSource}
        blocked={sourceBlocked}
        transcript={transcription.row}
        markRef={sourceMark}
        onSidecar={(file) => dropSidecar(asset, [file])}
      />
    ),
    [
      asset,
      edit.tracks,
      sourceLane,
      insert,
      sourceTime,
      seekSource,
      sourceBlocked,
      transcription.row,
    ],
  );
  // The preview canvas is backed at the output size divided by the quality (CLIP-52), then
  // stretched to the pane. Copy frame and export always render the full output.
  const previewWidth = output.width / PREVIEW_DIVISORS[previewQuality];
  const previewHeight = output.height / PREVIEW_DIVISORS[previewQuality];
  const playerView = useMemo(
    () => (
      <Player
        ref={player}
        component={Composition}
        inputProps={compositionProps}
        durationInFrames={duration}
        compositionWidth={previewWidth}
        compositionHeight={previewHeight}
        fps={FPS}
        playbackRate={Math.max(1, speed)}
        controls={false}
        clickToPlay={false}
        moveToBeginningWhenEnded={false}
        numberOfSharedAudioTags={8}
        style={{ width: '100%', aspectRatio: `${previewWidth} / ${previewHeight}` }}
      />
    ),
    [compositionProps, duration, speed, previewWidth, previewHeight],
  );

  const projectActionsBlocked = busy || exportProgress !== null;
  const exportBlocked = projectActionsBlocked || !edit.clips.length;
  const openExport = () => {
    setSpeed(0);
    exportDialog.current?.showModal();
  };

  return (
    <main className="editor" data-mode={mode}>
      <header className="app-header">
        <div className="mode-switch">
          <Segmented
            label="Mode"
            value={mode}
            onValueChange={(next) => {
              setSpeed(0);
              setMode(next);
            }}
            items={[
              { value: 'video', label: 'Video' },
              { value: 'infographics', label: 'Infographics' },
            ]}
          />
        </div>
        <button
          ref={mediaToggle}
          className="text-button media-toggle"
          aria-label={mediaMode === 'pinned' ? 'Hide media pool pane' : 'Show media pool pane'}
          aria-expanded={mediaMode !== 'closed'}
          aria-controls="media-drawer"
          onClick={toggleMedia}
          onKeyDown={(event) => {
            if (event.key === ' ') event.preventDefault();
          }}
        >
          {mediaMode === 'pinned' ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          Media
        </button>
        <button
          className="save-button"
          onClick={() => void saveProject()}
          disabled={projectActionsBlocked}
        >
          <ArrowDownToLine size={14} /> Save project
        </button>
        <label className="save-button project-open">
          <FolderOpen size={14} /> Open project
          <input
            ref={projectPicker}
            aria-label="Open local project"
            type="file"
            accept=".json,.clipper"
            disabled={projectActionsBlocked}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file && mayDiscard()) void openProject(file);
              event.target.value = '';
            }}
          />
        </label>
        <div className="header-actions">
          <button
            className="save-button"
            onClick={() => void saveRange()}
            disabled={projectActionsBlocked || !range}
            title={range ? 'Save range' : 'Set In and Out first'}
          >
            <Clapperboard size={14} aria-hidden="true" />
            <span className="header-action-label">Save range</span>
          </button>
          {session ? (
            <PresenceChip
              name={session.name}
              calls={session.calls}
              onOpenAssistant={() => setAssistantOpen(true)}
            />
          ) : (
            <button
              className="text-button assistant-toggle"
              aria-expanded={assistantOpen}
              aria-controls="assistant-pane"
              title="Assistant"
              onClick={() => setAssistantOpen((v) => !v)}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span className="header-action-label">Assistant</span>
            </button>
          )}
          <div className="export-controls">
            <Choice
              label="Export resolution"
              value={aspect === 'vertical' ? 'vertical' : String(output.width)}
              disabled={exportProgress !== null}
              options={[
                ...Object.values(OUTPUT_SIZES).map(({ width, height }) => ({
                  value: String(width),
                  label: `${width} × ${height}`,
                })),
                {
                  value: 'vertical',
                  label: `${VERTICAL_OUTPUT.width} × ${VERTICAL_OUTPUT.height}`,
                },
              ]}
              onChange={(value) => {
                setWideWidth(wideFor(value, wideWidth));
                const layout = layoutFor(edit.layout, value);
                if (layout.aspect !== aspect) change({ ...edit, layout }, true);
              }}
            />
            <Choice
              label="Output FPS"
              value={outputFps}
              disabled={exportProgress !== null}
              describedBy={outputFps === 'auto' ? 'output-fps-auto' : undefined}
              options={OUTPUT_FPS.map((value) => ({ value, label: fpsName(value) }))}
              onChange={(fps) => {
                endScrub();
                setOutputFps(fps);
              }}
            />
            <button
              className="secondary-button"
              disabled={busy || !edit.clips.length || exportProgress !== null}
              aria-busy={copying}
              style={{ whiteSpace: 'nowrap' }}
              onClick={() => void copyFrame()}
            >
              <Copy size={14} /> Copy frame
            </button>
            <PublishButton
              disabled={busy || !edit.clips.length || exportProgress !== null}
              frames={duration}
              start={startPublish}
              renderFrame={renderPublishFrame}
            />
            <button
              ref={exportButton}
              className="secondary-button"
              disabled={exportBlocked}
              style={{ whiteSpace: 'nowrap' }}
              onClick={openExport}
            >
              Export video
            </button>
          </div>
        </div>
      </header>
      {mode === 'infographics' && (
        <Suspense fallback={null}>
          <Infographics deck={deck} library={libraryView} />
        </Suspense>
      )}
      <div className="workspace-bar">
        <TeaserTray
          ranges={teaser}
          canAdd={!!range}
          busy={projectActionsBlocked}
          onAdd={() => range && setTeaser([...teaser, range])}
          onRemove={(index) => setTeaser(teaser.filter((_, i) => i !== index))}
          onSave={() => void saveTeaser()}
        />
        <button
          className="text-button"
          onClick={() => {
            setSpeed(0);
            setHelp(!help);
          }}
        >
          <CircleHelp size={14} /> Shortcuts
        </button>
        <span>
          <CommandMenu
            triggerRef={commandTrigger}
            open={commandMenuOpen}
            disabled={projectActionsBlocked}
            onOpenChange={(next) => {
              if (next) {
                if (projectActionsBlocked) return;
                commandOpener.current = undefined;
              }
              setCommandMenuOpen(next);
            }}
            returnFocus={() => commandOpener.current}
            onClosed={() => {
              if (!exportAfterCommands.current) return;
              exportAfterCommands.current = false;
              if (exportBlocked) return;
              // Native dialogs restore the focus that is active at showModal().
              (commandOpener.current ?? commandTrigger.current)?.focus();
              openExport();
            }}
            commands={[
              {
                id: 'undo',
                label: 'Undo',
                key: MAC ? '⌘ Z' : 'Ctrl Z',
                disabled: !canUndo,
                run: undo,
              },
              {
                id: 'split',
                label: 'Split selected clip',
                disabled: !selectedClip && !selectedTracks.length,
                run: split,
              },
              {
                id: 'save',
                label: 'Save project',
                disabled: projectActionsBlocked,
                run: () => void saveProject(),
              },
              {
                id: 'create-captions',
                label: 'Create captions',
                disabled: !captionsMade.count,
                run: makeCaptions,
              },
              {
                id: 'apply-cuts',
                label: 'Apply all suggested cuts',
                disabled: !suggested.cuts.length,
                run: () => applyCuts(suggested.cuts),
              },
              {
                id: 'save-range',
                label: 'Save range',
                disabled: projectActionsBlocked || !range,
                run: () => void saveRange(),
              },
              {
                id: 'teaser-add',
                label: 'Add range to teaser',
                disabled: projectActionsBlocked || !range,
                run: () => range && setTeaser([...teaser, range]),
              },
              {
                id: 'teaser-save',
                label: 'Save teaser',
                disabled: projectActionsBlocked || !teaser.length,
                run: () => void saveTeaser(),
              },
              {
                id: 'active-speaker',
                label: 'Cut to active speaker',
                run: startSpeaker,
              },
              {
                id: 'open',
                label: 'Open project',
                disabled: projectActionsBlocked,
                run: () => projectPicker.current?.click(),
              },
              {
                id: 'export',
                label: 'Export video',
                disabled: exportBlocked,
                run: () => {
                  exportAfterCommands.current = true;
                },
              },
              {
                id: 'razor-tool',
                label: 'Razor tool',
                key: keyName(bindings['razor-tool']),
                run: () => setTool('razor'),
              },
              {
                id: 'select-tool',
                label: 'Selection tool',
                key: keyName(bindings['select-tool']),
                run: () => setTool('select'),
              },
            ]}
          />
        </span>
      </div>
      {exportProgress !== null && (
        <div className="export-progress" role="status">
          Rendering locally · {Math.round(exportProgress * 100)}%
          <progress aria-label="Video export progress" max="1" value={exportProgress} />
          <button className="text-button" onClick={() => exportAbort.current?.abort()}>
            Cancel export
          </button>
        </div>
      )}
      <ImportProgressStrip importing={importing} />
      {readyVideo && (
        <div className="export-progress export-ready" role="status">
          <Check size={14} className="export-ready-check" />
          <span className="export-ready-label">
            {readyVideo.saved ? 'Saved' : 'Video ready'} · {readyVideo.name} ·{' '}
            {(readyVideo.size / 1e6).toFixed(1)} MB
          </span>
          <a
            ref={saveVideo}
            className={readyVideo.saved ? 'secondary-button' : 'save-button'}
            href={readyVideo.url}
            download={readyVideo.name}
            onClick={() => setReadyVideo({ ...readyVideo, saved: true })}
          >
            <ArrowDownToLine size={14} /> {readyVideo.saved ? 'Save again' : 'Save video'}
          </a>
          <button
            className="text-button"
            aria-label="Discard video"
            onClick={() => {
              setReadyVideo(null);
              exportButton.current?.focus();
            }}
          >
            Discard
          </button>
        </div>
      )}
      <div
        ref={workspacePanel}
        className={`workspace${mediaMode === 'pinned' ? '' : ' media-hidden'}`}
        data-timeline-hidden={!timelineOpen || undefined}
        data-compact={compactPanels || undefined}
        inert={sourceBlocked}
      >
        <div className="media-hot-zone" aria-hidden="true" />
        <div
          ref={mediaPanel}
          id="media-drawer"
          className="media-drawer"
          data-mode={mediaMode}
          data-instant={mediaInstant || undefined}
          inert={mediaMode === 'closed'}
          aria-hidden={mediaMode === 'closed'}
        >
          {mode === 'video' && libraryView}
        </div>
        <section className="editing-area">
          <div className="monitors">
            {sourceView}
            <section className="compose-panel">
              <div className="monitor-title">
                <span>
                  Composition <span className="active-pill">LIVE</span>
                </span>
              </div>
              <div
                ref={stage}
                className="compose-stage"
                data-aspect={edit.layout.aspect}
                data-testid="compose-monitor"
                onPointerEnter={() => setStageHover(true)}
                onPointerLeave={() => setStageHover(false)}
              >
                <FileDrop
                  className="compose-frame"
                  onFiles={(files, _, x, y) => dropSidecar(screenAt(x, y), files)}
                >
                  {assets.length > 0 ? (
                    playerView
                  ) : (
                    <div className="loading-preview">
                      {busy ? 'Preparing your cutting room…' : 'Import media to start composing'}
                    </div>
                  )}
                  {edit.layout.mode === 'pip' && !markZoom && (
                    // Editor-only corner targets over the live preview; Copy frame and export draw the
                    // composition itself, so these never reach a frame.
                    <div className="pip-corners" role="group" aria-label="Camera corner">
                      {CORNERS.map((corner) => {
                        const slot = maskRect('camera', { ...edit.layout, corner }); // → stage rect
                        const radius = panelRadius('camera', edit.layout);
                        const current = (edit.layout.corner ?? 'bottom-right') === corner;
                        return (
                          <button
                            key={corner}
                            type="button"
                            aria-label={`Camera ${corner.replace('-', ' ')}`}
                            aria-pressed={current}
                            style={{
                              left: `${(slot.x / stageGeometry.width) * 100}%`,
                              top: `${(slot.y / stageGeometry.height) * 100}%`,
                              width: `${(slot.width / stageGeometry.width) * 100}%`,
                              height: `${(slot.height / stageGeometry.height) * 100}%`,
                              borderRadius: `${(radius / slot.width) * 100}% / ${(radius / slot.height) * 100}%`,
                            }}
                            onClick={() => {
                              if (current) return;
                              change({ ...edit, layout: { ...edit.layout, corner } });
                              setMessage(`Camera moved to the ${corner.replace('-', ' ')} corner.`);
                            }}
                          />
                        );
                      })}
                    </div>
                  )}
                  {markZoom && (
                    <div
                      className="mouse-target"
                      data-testid="mouse-target"
                      data-marking={markingMouse || undefined}
                      aria-hidden="true"
                      style={{
                        left: `${(screenMask.x / stageGeometry.width) * 100}%`,
                        top: `${(screenMask.y / stageGeometry.height) * 100}%`,
                        width: `${(screenMask.width / stageGeometry.width) * 100}%`,
                        height: `${(screenMask.height / stageGeometry.height) * 100}%`,
                        borderRadius: `${(edit.layout.radius / screenMask.width) * 100}% / ${(edit.layout.radius / screenMask.height) * 100}%`,
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setSpeed(0);
                        setSelected(markZoom.id);
                        setMark({ id: markZoom.id, ...maskPoint(event) });
                        // Each mark is its own undo step, never merged into the previous edit.
                        gesture.current = null;
                      }}
                      onPointerMove={(event) => mark && setMark({ ...mark, ...maskPoint(event) })}
                      onPointerUp={(event) => {
                        if (!mark) return;
                        const { x, y } = maskPoint(event);
                        setMark(null);
                        change({
                          ...edit,
                          zooms: edit.zooms.map((z) => (z.id === mark.id ? { ...z, x, y } : z)),
                        });
                        setMessage(`Mouse focus marked at ${x}%, ${y}%. Preview the zoom hold.`);
                      }}
                      // Cancelled or interrupted gestures leave the focus as it was, with no undo step.
                      onPointerCancel={() => setMark(null)}
                      onLostPointerCapture={() => setMark(null)}
                    >
                      {mark && <span style={{ left: `${mark.x}%`, top: `${mark.y}%` }} />}
                    </div>
                  )}
                </FileDrop>
                {stageFullscreen && stageHover && <span className="esc-pill">esc</span>}
              </div>
              <div className="compose-caption">
                <span>
                  <span className="status-dot" /> {LAYOUTS[edit.layout.mode ?? 'side'].name}
                </span>
                <span
                  className="preview-quality"
                  title="Lays the preview out smaller so it plays lighter. Copy frame and export are unaffected."
                >
                  Preview
                  <Choice
                    label="Preview quality"
                    value={previewQuality}
                    options={[
                      { value: 'full', label: 'Full' },
                      { value: 'half', label: 'Half' },
                      { value: 'quarter', label: 'Quarter' },
                    ]}
                    onChange={(quality) => {
                      setPreviewQuality(quality);
                      savePreviewQuality(quality);
                    }}
                  />
                </span>
                {typeof document.documentElement.requestFullscreen === 'function' ? (
                  <button
                    type="button"
                    className="fit-fullscreen"
                    title="Play the composition fullscreen (Esc exits)"
                    aria-pressed={stageFullscreen}
                    onClick={() => {
                      const target = stage.current;
                      if (!target) return;
                      if (document.fullscreenElement === target) void document.exitFullscreen();
                      else void target.requestFullscreen();
                    }}
                  >
                    Fit <Maximize2 size={12} />
                  </button>
                ) : (
                  <span>
                    Fit <Maximize2 size={12} />
                  </span>
                )}
              </div>
            </section>
          </div>
        </section>
        <PanelResizeHandle {...resizeHandle('left')} />
        <PanelResizeHandle {...resizeHandle('right')} />
        <PanelResizeHandle {...resizeHandle('timeline')} />
        <FileDrop
          as="section"
          id="sequence-pane"
          className="sequence-area"
          aria-label="Main sequence"
          aria-hidden={!timelineOpen || undefined}
          inert={!timelineOpen}
          // Only a screen clip takes a sidecar; anywhere else the drop is refused as stray.
          pick={(event) => {
            const el = (event.target as HTMLElement).closest<HTMLElement>('[data-clip]');
            return screenClip(el?.dataset.clip) ? el : null;
          }}
          onFiles={(files, el) =>
            dropSidecar(
              assets.find((a) => a.id === screenClip(el.dataset.clip)?.assetId),
              files,
            )
          }
        >
          <div className="transport">
            <div className="transport-readout">
              <IconButton
                label="Hide timeline"
                aria-controls="sequence-pane"
                aria-expanded={true}
                onClick={toggleTimeline}
              >
                <PanelBottomClose size={16} />
              </IconButton>
              <IconButton
                label={
                  customHeight ? 'Use default timeline height' : 'Restore custom timeline height'
                }
                aria-controls="sequence-pane"
                aria-pressed={customHeight}
                disabled={!hasCustomHeight}
                onClick={toggleTimelineHeight}
              >
                <Rows2 size={16} />
              </IconButton>
              <Timecode frames={frames} />
              <span>/ {timecode(duration)}</span>
            </div>
            <div className="transport-buttons">
              <IconButton label="Go to start" onClick={() => seek(0)}>
                <SkipBack size={16} />
              </IconButton>
              <IconButton label="Previous frame" onClick={() => seek(frameRef.current - 1)}>
                <ArrowLeft size={15} />
              </IconButton>
              <button
                className="play-button"
                aria-label={speed ? 'Pause playback' : 'Play composition'}
                onClick={() => {
                  if (frames.get() >= duration - 1) seek(0, false);
                  setSpeed(speed ? 0 : 1);
                }}
              >
                {speed ? (
                  <Pause size={17} fill="currentColor" />
                ) : (
                  <Play size={17} fill="currentColor" />
                )}
              </button>
              <IconButton label="Next frame" onClick={() => seek(frameRef.current + 1)}>
                <ArrowRight size={15} />
              </IconButton>
              <IconButton label="Go to end" onClick={() => seek(duration - 1)}>
                <SkipForward size={16} />
              </IconButton>
              <span
                className={speed ? 'playback-state' : 'playback-state idle'}
                data-testid="transport-state"
              >
                {speed > 0
                  ? `Playing · ${speed}×`
                  : speed < 0
                    ? `Rewinding · ${-speed}×`
                    : 'Paused'}
              </span>
            </div>
            <div className="transport-audio">
              <TransportMeter analyser={meter} playing={speed > 0} />
              <MasterGainSlider
                className="master-gain"
                label="Master gain"
                gain={recordingGain}
                onGain={setMasterGain}
                scrub={scrub}
              />
              <IconButton
                label="Audio mixer"
                aria-pressed={mixer}
                aria-controls="sequence-pane"
                onClick={() => setMixer((open) => !open)}
              >
                <SlidersHorizontal size={15} />
              </IconButton>
            </div>
          </div>
          <div className="timeline-toolbar">
            <div>
              <span className="timeline-name">Main sequence</span>
              <span className="timeline-badge">01</span>
            </div>
            <div className="edit-tools">
              <IconButton label="Undo" disabled={!canUndo} onClick={undo}>
                <CornerUpLeft size={15} />
              </IconButton>
              <span className="divider" />
              <span className="tool-toggles" role="group" aria-label="Timeline tool">
                <IconButton
                  label="Selection tool"
                  aria-pressed={tool === 'select'}
                  aria-keyshortcuts={keyName(bindings['select-tool'])}
                  onClick={() => setTool('select')}
                >
                  <MousePointer2 size={14} />
                </IconButton>
                <IconButton
                  label="Razor tool"
                  aria-pressed={tool === 'razor'}
                  aria-keyshortcuts={keyName(bindings['razor-tool'])}
                  onClick={() => setTool('razor')}
                >
                  <Slice size={14} />
                </IconButton>
              </span>
              <button
                className="text-button"
                aria-label="Split selected clip"
                title="Cut the selected clip and selected tracks at the playhead"
                onClick={split}
                disabled={!selectedClip && !selectedTracks.length}
              >
                <Scissors size={15} /> Split
              </button>
              <IconButton
                label="Delete selected clip, zoom or track"
                disabled={
                  !selectedClip && !selectedZoom && !selectedChapter && !selectedTracks.length
                }
                onClick={removeSelected}
              >
                <Trash2 size={14} />
              </IconButton>
              <span className="divider" />
              <button
                className="text-button zoom-action"
                aria-label="Add zoom at playhead"
                title={`Create a 4-second cursor zoom at the playhead (${keyName(bindings.zoom)})`}
                onClick={addZoom}
              >
                <ZoomIn size={15} /> Add zoom <kbd>{keyName(bindings.zoom)}</kbd>
              </button>
              <button
                className="text-button caption-action"
                aria-label="Create captions"
                title={
                  badMarks
                    ? 'In must come before Out'
                    : 'Build captions from the transcript of the voice tracks'
                }
                disabled={!captionsMade.count}
                onClick={makeCaptions}
              >
                <Captions size={15} /> <span className="caption-action-label">Create captions</span>
              </button>
            </div>
            {/* The recording gain's timeline surface, under the transport's meter; the mixer's
                master strip takes over when the pane is swapped. */}
            {!mixer && (
              <MasterGainSlider
                className="toolbar-master"
                label="Master output gain"
                gain={recordingGain}
                onGain={setMasterGain}
                scrub={scrub}
              />
            )}
          </div>
          {mixer ? (
            <Mixer
              tracks={edit.tracks}
              toggles={trackToggles}
              locked={locked}
              playing={speed > 0}
              meters={trackMeters}
              masterMeter={meter}
              masterGain={recordingGain}
              onToggleTrack={toggleTrackIn}
              onGain={trackGainAt}
              onPan={trackPanAt}
              onMasterGain={setMasterGain}
              onScrubStart={scrubStart}
              onScrubMove={scrubMove}
            />
          ) : (
            <ClipEditContext value={agentEdit}>
              <ClipHideMenu
                onToggle={toggleHidden}
                onSync={(id, mode) => void sync.start(id, mode)}
                onActiveSpeaker={startSpeaker}
              >
                <PlayheadTimeline
                  headers={{
                    registry: edit.tracks,
                    tracks: trackToggles,
                    onToggleTrack: toggleTrackIn,
                    onMoveTrack: moveTrackBy,
                    link: { on: linking, toggle: toggleLinking },
                    targets,
                    onTarget: toggleTarget,
                    onHideTrack: hideTrack,
                  }}
                  drop={
                    dragging && {
                      media: placed(dragging),
                      rule: { targets, linking },
                      onDrop: place,
                    }
                  }
                  clips={edit.clips}
                  assets={assets}
                  zooms={edit.zooms}
                  frames={frames}
                  duration={duration}
                  selected={selected}
                  onSelect={(id) => {
                    setSelected(id);
                    sync.clearPicks();
                  }}
                  multi={sync.multi}
                  onSeek={seek}
                  zoomRef={timelineZoom}
                  ruler={{
                    chapters,
                    points,
                    cuts: suggested.cuts,
                    chapterPick: {
                      selected: selectedChapterId,
                      onSelect: (id) => {
                        selectChapter(id);
                        sync.clearPicks();
                      },
                    },
                  }}
                  onTrim={putClip}
                  razor={tool === 'razor' ? { cut: razor, hover: razorHover } : undefined}
                  captions={
                    edit.captions && {
                      items: edit.captions.items,
                      selected: selectedCaption,
                      onSelect: (id) => {
                        selectCaption(id);
                        sync.clearPicks();
                      },
                      edits: {
                        move: (id, start) =>
                          change(
                            withCaptionItems(
                              edit,
                              moveCaption(edit.captions!.items, id, start, duration),
                            ),
                            true,
                          ),
                        resize: (id, edge, frame) =>
                          change(
                            withCaptionItems(
                              edit,
                              resizeCaption(edit.captions!.items, id, edge, frame, duration),
                            ),
                            true,
                          ),
                        split: (id, frame) =>
                          change(
                            withCaptionItems(edit, splitCaptionAt(edit.captions!.items, id, frame)),
                            true,
                          ),
                      },
                    }
                  }
                  zoomEdits={{
                    move: (id, start) =>
                      change({ ...edit, zooms: moveZoom(edit.zooms, id, start, duration) }),
                    resize: (id, edge, frame) =>
                      change({ ...edit, zooms: resizeZoom(edit.zooms, id, edge, frame, duration) }),
                    ramp: (zoom) =>
                      change(
                        { ...edit, zooms: edit.zooms.map((z) => (z.id === zoom.id ? zoom : z)) },
                        true,
                      ),
                  }}
                />
              </ClipHideMenu>
            </ClipEditContext>
          )}
          <div className="sequence-footer">
            <span>
              <kbd>{keyName(bindings.rewind)}</kbd> Rewind <kbd>{keyName(bindings.pause)}</kbd>{' '}
              Pause <kbd>{keyName(bindings.play)}</kbd> Play / faster
            </span>
            <span>Frame-accurate</span>
          </div>
        </FileDrop>
        <Inspector
          zoom={selectedZoom}
          layout={edit.layout}
          selection={selection}
          duration={duration}
          onLayout={(layout) => inspect({ ...edit, layout })}
          onScrubStart={scrubStart}
          onScrubEnd={scrubEnd}
          onScrubMove={scrubMove}
          background={
            <BackgroundImageControl
              current={background}
              asset={
                background.kind === 'image'
                  ? assets.find((a) => a.id === background.clip.assetId)
                  : undefined
              }
              busy={busy}
              onChoose={(file) => void chooseBackground(file)}
              onRemove={removeBackground}
            />
          }
          cuts={
            shows(selection, 'cuts') && (
              <SuggestedCuts
                cuts={suggested.cuts}
                state={suggested.state}
                onSeek={seek}
                onApply={(index) => applyCuts([suggested.cuts[index]])}
                onApplyAll={() => applyCuts(suggested.cuts)}
              />
            )
          }
          onRemoveZoom={removeSelected}
          onZoom={(zoom) => {
            if (zoomsOverlap(edit.zooms, zoom)) {
              // The same text again, so a drag against a neighbour announces it once.
              setMessage('Zooms cannot overlap.');
              return;
            }
            inspect({
              ...edit,
              zooms: edit.zooms.map((z) => (z.id === zoom.id ? zoom : z)),
            });
          }}
        >
          {selectedClip && assets.find((a) => a.id === selectedClip.assetId)?.kind === 'image' && (
            <section className="cursor-controls" aria-label="Still image clip">
              <h3>Still image</h3>
              <StillDuration
                key={selectedClip.id}
                frames={selectedClip.duration}
                max={86400 * FPS - selectedClip.start}
                label="Selected still duration seconds"
                onCommit={(duration) => {
                  try {
                    if (!change(resizeStill(edit, selectedClip, duration)))
                      return 'This track is locked. Unlock it to change the duration.';
                  } catch (error) {
                    return error instanceof Error ? error.message : String(error);
                  }
                  setMessage('Still duration updated.');
                  return null;
                }}
              />
            </section>
          )}
          {selectedClip && selectedVisual && (
            <ClipSize
              clip={selectedClip}
              onSize={(sizing) =>
                change({
                  ...edit,
                  clips: edit.clips.map((c) =>
                    c.id === selectedClip.id ? setSizing(c, sizing) : c,
                  ),
                })
              }
            />
          )}
          {selectedClip && gainable && (
            <ClipGain
              gain={selectedClip.gain ?? 0}
              onGain={(db) => change(gainEdit(db))}
              drag={gainScrub}
            />
          )}
          {shows(selection, 'chapters') && (
            <ChapterControls
              chapters={chapters}
              selected={selectedChapter}
              onRename={(frame, title) =>
                setChapters(retitleChapter(edit.chapters ?? [], frame, title))
              }
              onCopy={copyChapters}
            />
          )}
          {shows(selection, 'masks') && (
            <PlayheadMaskControls
              masks={edit.masks ?? []}
              frames={frames}
              timelineFrames={duration}
              onMasks={(masks) => inspect({ ...edit, masks })}
              onScrubStart={scrubStart}
              onScrubEnd={scrubEnd}
              onScrubMove={scrubMove}
            />
          )}
          {shows(selection, 'cursor') && (
            <CursorControls
              key={cursorAsset?.id}
              asset={cursorAsset}
              onChange={(cursor) => {
                if (cursorAsset && commitCursor(cursorAsset.id, cursorAsset.url, cursor))
                  stampEdit(cursorAsset.id);
              }}
              onAttach={async (file) => {
                if (cursorAsset)
                  reportAttach(cursorAsset, await attachSidecar(cursorAsset, [file]));
              }}
            />
          )}
          {shows(selection, 'addZoom') && (
            <section className="cursor-controls" aria-label="Zoom creation">
              <button
                className="secondary-button"
                aria-label="Add zoom"
                title={`Create a 4-second cursor zoom at the playhead (${keyName(bindings.zoom)})`}
                onClick={addZoom}
              >
                Add zoom <kbd>{keyName(bindings.zoom)}</kbd>
              </button>
              <p className="cursor-note">
                Create one 4-second zoom at the playhead. No tracking required.
              </p>
            </section>
          )}
        </Inspector>
        {/* Inside the workspace: fixed, so out of flow, and not counted as chrome when the
            panes measure the height left for them. */}
        <AgentPanel
          open={assistantOpen}
          onClose={() => {
            setAssistantOpen(false);
            assistantToggle()?.focus();
          }}
          lines={() =>
            // Read when the model calls for it, from the timeline as it is then. A hidden clip says
            // nothing on the timeline; its source transcript stays as it is.
            timelineLines(
              spoken.current.clips.filter((c) => !c.hidden),
              spoken.current.assets,
              (c) => {
                const name =
                  spoken.current.assets.find((a) => a.id === c.assetId)?.name ?? 'Missing media';
                return `${name} at ${(c.start / FPS).toFixed(1)} seconds`;
              },
            )
          }
        />
      </div>
      <footer className="app-footer">
        {!timelineOpen && (
          <IconButton
            label="Show timeline"
            aria-controls="sequence-pane"
            aria-expanded={false}
            onClick={toggleTimeline}
          >
            <PanelBottomOpen size={16} />
          </IconButton>
        )}
        <span role="status">
          <span className="status-dot" /> {message}
        </span>
        <span>
          REMOTION × MEDIABUNNY <span className="footer-version">STEEL THREAD 0.1</span>
        </span>
      </footer>
      <dialog ref={exportDialog} aria-labelledby="export-title" className="export-dialog">
        <h2 id="export-title">Export video</h2>
        <p>Rendered on this device. Your media stays local.</p>
        <dl>
          <dt>Resolution</dt>
          <dd>
            {output.width} × {output.height}
          </dd>
          <dt>Frame rate</dt>
          <dd id="output-fps-auto">
            {outputFps === 'auto' ? 'Auto uses project cadence (30 fps)' : fpsName(outputFps)}
          </dd>
        </dl>
        <label htmlFor="export-format">Format</label>
        <Choice
          id="export-format"
          value={exportFormat}
          describedBy="export-format-description"
          options={[
            { value: 'mp4', label: 'MP4 · H.264 / AAC' },
            { value: 'mov', label: 'MOV · H.264 / PCM' },
            { value: 'webm', label: 'WebM · VP9 / Opus' },
          ]}
          onChange={setExportFormat}
        />
        <p id="export-format-description">
          {exportFormat === 'mov'
            ? 'Uncompressed PCM audio adds about 11.5 MB per minute at stereo 48 kHz. Playback support varies by app.'
            : exportFormat === 'mp4'
              ? 'H.264 video with AAC audio. A local encoder is used when native AAC is unavailable. Your browser must support H.264 encoding.'
              : 'VP9 video with Opus audio. Your browser must support these encoders.'}
        </p>
        <p>
          Filename:{' '}
          <strong>
            {exportBasename}.{exportFormat}
          </strong>
          <br />
          The save dialog may hide the extension. The saved file includes it.
        </p>
        <a href="/licenses/mediabunny-aac-encoder.txt" target="_blank" rel="noreferrer">
          Encoder licenses and source
        </a>
        <form method="dialog" className="export-dialog-actions">
          <button className="secondary-button">Cancel</button>
          <button
            className="save-button"
            type="button"
            onClick={() => {
              exportDialog.current?.close();
              void exportVideo();
            }}
          >
            Render video
          </button>
        </form>
      </dialog>
      <SyncDialog {...sync.dialog} assets={assets} tracks={edit.tracks} />
      <ActiveSpeakerDialog
        view={speaker}
        tracks={edit.tracks}
        onPair={(angle, voice) =>
          speaker && setSpeaker({ ...speaker, pairs: { ...speaker.pairs, [angle]: voice } })
        }
        onApply={applySpeaker}
        onClose={() => setSpeaker(null)}
      />
      <dialog
        ref={helpDialog}
        aria-label="Keyboard shortcuts"
        className="help-dialog"
        onCancel={() => setHelp(false)}
      >
        <h2>Stay in the flow.</h2>
        <p>Keyboard shortcuts for the cutting room.</p>
        <ShortcutRows
          bindings={bindings}
          onBindings={(next) => {
            setBindings(next);
            saveBindings(next);
          }}
        />
        <button className="save-button" onClick={() => setHelp(false)}>
          Back to editing
        </button>
      </dialog>
    </main>
  );
}
