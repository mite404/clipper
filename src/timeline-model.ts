import {
  retimeClip,
  sourceAt,
  sourceWindow,
  splitOffset,
  timelineAt,
  validateSpeed,
} from './retime';

/** A track's stable ID. Its kind, role and gain come from the edit's track registry. */
export type Track = string;
/** Where a visual track paints: the full stage beneath everything, or one of the two masks. */
export type VisualRole = 'background' | 'screen' | 'camera';
/** One registry entry. Visual tracks are listed back to front, audio tracks in A order. */
export type TrackDef =
  | {
      id: Track;
      label: string;
      kind: 'visual';
      role: VisualRole;
      /** The header's eye: the layer paints nothing. Written only when set. */
      hidden?: true;
    }
  | {
      id: Track;
      label: string;
      kind: 'audio';
      gain: number;
      /** Stereo pan within PAN_LIMITS; absent means centre. */
      pan?: number;
      voice?: true;
    };
/**
 * Whether a track carries dialogue, so its transcribed clips become captions: an audio track
 * flagged `voice`, or the legacy Voiceover track, which files saved before the flag name `voice`.
 * The flag is written only when set, so those files stay as they are.
 */
export const isVoice = (track: TrackDef): boolean =>
  track.kind === 'audio' && (track.voice === true || track.id === 'voice');
export type Clip = {
  id: string;
  assetId: string;
  track: Track;
  start: number;
  duration: number;
  offset: number;
  originId?: string;
  /** Members of one link share this ID: video and the source audio inserted with it. Only a
   * simultaneous insertion creates one; nothing infers it from assets or starts. */
  linkId?: string;
  /** Clip gain in dB, 0.5 dB steps within GAIN_LIMITS; absent means 0. */
  gain?: number;
  /** Fit shows the whole source in its mask, cover fills and crops; absent is legacy cover. */
  fit?: 'contain' | 'cover';
  /** Size relative to the fit, within SCALE_LIMITS in 0.01 steps; absent means 1. */
  scale?: number;
  /** Kept on the timeline but left out of preview, Copy frame and export; absent means shown. */
  hidden?: true;
  /** Source frames per timeline frame within SPEED_LIMITS; absent means 1. See `retime.ts`. */
  speed?: number;
  /** The source frame just past the clip's out point, when it is not `offset + duration * speed`. */
  sourceEnd?: number;
};
export type Zoom = {
  id: string;
  start: number;
  duration: number;
  scale: number;
  x: number;
  y: number;
  follow?: 'focused' | 'smooth';
  instant?: boolean;
  /** How the ramp eases; without one it eases on the Smooth curve. */
  curve?: ZoomCurve;
  /** Authored durations in frames. Omitted sides use the legacy ramp where room permits. */
  rampIn?: number;
  rampOut?: number;
};
/** A ramp's cubic-bezier control points `[x1, y1, x2, y2]`, each 0..1, like CSS `cubic-bezier()`. */
export type ZoomCurve = [number, number, number, number];
/** The Inspector's named ramp curves. Smooth is exactly the smoothstep every zoom had before. */
export const ZOOM_CURVES = {
  Smooth: [1 / 3, 0, 2 / 3, 1],
  'Ease in': [0.42, 0, 1, 1],
  'Ease out': [0, 0, 0.58, 1],
  'S-curve': [0.65, 0, 0.35, 1],
  'Fast then settle': [0.16, 1, 0.3, 1],
  Linear: [0, 0, 1, 1],
} satisfies Record<string, ZoomCurve>;
export const FPS = 30;
/** No clip or zoom may end later than this: 24 hours of timeline. */
export const MAX_FRAMES = 24 * 60 * 60 * FPS;

/** Export frame-rate choices in menu order. Output only: the edit grid stays at FPS. */
export const OUTPUT_FPS = ['24', '29.97', '60', '100', '120', 'auto'] as const;
export type OutputFps = (typeof OUTPUT_FPS)[number];
/** An exact frame rate, p/q frames per second. */
export type Rate = { p: number; q: number };

/** The exact rate of a choice: 29.97 is NTSC 30000/1001, and Auto is the project cadence. */
export function outputRate(choice: OutputFps): Rate {
  if (choice === '29.97') return { p: 30000, q: 1001 };
  return { p: choice === 'auto' ? FPS : Number(choice), q: 1 };
}

/** Output samples that cover `ticks` edit frames: ceil(ticks·p / (FPS·q)), in whole numbers. */
export function outputFrames(ticks: number, { p, q }: Rate): number {
  return Math.floor((ticks * p + FPS * q - 1) / (FPS * q));
}

/** The composition tick output sample `index` shows, computed afresh rather than accumulated. */
export function outputTick(index: number, { p, q }: Rate): number {
  return (index * FPS * q) / p;
}

const two = (n: number) => String(n).padStart(2, '0');

// Minutes and seconds, then frames when asked. From one hour up the hours lead, unpadded, so a
// reading never carries more than two minute digits and a long sequence cannot be misread.
function format(frame: number, withFrames: boolean, nominalFps: number): string {
  const seconds = Math.floor(frame / nominalFps);
  const hours = Math.floor(seconds / 3600);
  const fields = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (withFrames) fields.push(Math.floor(frame) % nominalFps);
  return [...(hours ? [String(hours)] : []), ...fields.map(two)].join(':');
}

/** Non-drop composition timecode at its nominal (integer) rate. */
export function timecode(frame: number, nominalFps: number = FPS): string {
  return format(frame, true, nominalFps);
}

/** The same frame to the second: mm:ss, or h:mm:ss from one hour up. */
export function clock(frame: number, nominalFps: number = FPS): string {
  return format(frame, false, nominalFps);
}

/** The clip gain range and step, in dB. */
export const GAIN_LIMITS = { min: -24, max: 12, step: 0.5 };

/** The track pan range and step: full left to full right, centre at 0. */
export const PAN_LIMITS = { min: -1, max: 1, step: 0.05 };

/** The linear amplitude factor for a gain in dB; no gain is 1. */
export const gainFactor = (db = 0): number => 10 ** (db / 20);

/**
 * Whether a track sounds in the mix: any solo narrows the mix to the solo tracks, and mute always
 * wins, on a solo track too.
 */
export function audible(track: Track, muted: Track[], solo: Track[]): boolean {
  return !muted.includes(track) && (solo.length === 0 || solo.includes(track));
}

/** A gain snapped to 0.5 dB and held inside the limits. */
const snapGain = (db: number): number =>
  Math.min(
    GAIN_LIMITS.max,
    Math.max(GAIN_LIMITS.min, Math.round(db / GAIN_LIMITS.step) * GAIN_LIMITS.step),
  );

/** The gain a field's text names, snapped and held inside the limits; undefined if it names none. */
export function gainFromText(text: string): number | undefined {
  const db = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(db) ? snapGain(db) : undefined;
}

/** A track fader's -inf stop, one step below the finite floor: gain 0, silent. */
export const SILENT_DB = GAIN_LIMITS.min - GAIN_LIMITS.step;

/** The dB a linear track gain shows on a fader; silence sits at the -inf stop. */
export const gainDb = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : SILENT_DB);

/**
 * The linear track gain a fader position in dB sets, snapped to the 0.5 dB grid. Below the finite
 * floor is the -inf stop: gain 0, silent.
 */
export const trackGain = (db: number): number =>
  db < GAIN_LIMITS.min ? 0 : Math.round(gainFactor(snapGain(db)) * 1e4) / 1e4;

/** The clip with its gain set to `db`, snapped and held inside the limits. 0 drops it. */
export function setGain(clip: Clip, db: number): Clip {
  const { gain: _previous, ...rest } = clip;
  const snapped = snapGain(db);
  return snapped === 0 ? rest : { ...rest, gain: snapped };
}

/** The clip scale range and step, as a factor of the fit: 10% to 400% in 1% steps. */
export const SCALE_LIMITS = { min: 0.1, max: 4, step: 0.01 };

/** Sizing a new clip takes from its track: masked roles fit, Background fills, audio has none. */
export function initialSizing(track: TrackDef): Pick<Clip, 'fit'> {
  if (track.kind === 'audio') return {};
  return { fit: track.role === 'background' ? 'cover' : 'contain' };
}

/** The clip scale a percent field's text names; undefined when it names no number. */
export function scaleFromText(text: string): number | undefined {
  const percent = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(percent) ? percent / 100 : undefined;
}

/** The clip with new sizing; scale snaps to 1% within the limits, and 100% is stored as none. */
export function setSizing(clip: Clip, sizing: Pick<Clip, 'fit' | 'scale'>): Clip {
  const { scale: _previous, ...rest } = { ...clip, ...sizing };
  const factor = sizing.scale ?? clip.scale ?? 1;
  const snapped = Math.min(
    SCALE_LIMITS.max,
    Math.max(SCALE_LIMITS.min, Math.round(factor * 100) / 100),
  );
  return snapped === 1 ? rest : { ...rest, scale: snapped };
}

/** A named point on the timeline, listed in order and never two at one frame. */
export type Chapter = { frame: number; title: string };
export const MAX_CHAPTER_TITLE = 200;
/** The selection ID of the chapter at a frame, in the namespace clips and zooms share. */
export const chapterId = (chapter: Chapter) => `chapter-${chapter.frame}`;
/**
 * The chapters with one added at `frame`, in order. Titled "Chapter N", N the first count past the
 * number of chapters that no other chapter already carries. Null when one already sits there.
 */
export function addChapter(chapters: Chapter[], frame: number): Chapter[] | null {
  if (chapters.some((chapter) => chapter.frame === frame)) return null;
  let n = chapters.length + 1;
  while (chapters.some((chapter) => chapter.title === `Chapter ${n}`)) n++;
  return [...chapters, { frame, title: `Chapter ${n}` }].sort((a, b) => a.frame - b.frame);
}

/** The chapters without the one at `frame`. */
export function removeChapter(chapters: Chapter[], frame: number): Chapter[] {
  return chapters.filter((chapter) => chapter.frame !== frame);
}

/** The chapters with the title at `frame` replaced by `title`, trimmed and cut to 200 characters. */
export function retitleChapter(chapters: Chapter[], frame: number, title: string): Chapter[] {
  return chapters.map((chapter) =>
    chapter.frame === frame
      ? { ...chapter, title: title.trim().slice(0, MAX_CHAPTER_TITLE) }
      : chapter,
  );
}

/** The chapters a sequence of `duration` frames shows: those past its end stay in the file. */
export function shownChapters(chapters: Chapter[], duration: number): Chapter[] {
  return chapters.filter((chapter) => chapter.frame < duration);
}

/** The zooms a sequence of `duration` frames shows: those that start past its end stay in the file. */
export function shownZooms(zooms: Zoom[], duration: number): Zoom[] {
  return zooms.filter((zoom) => zoom.start < duration);
}

/**
 * The shown chapters as a YouTube-style list, one `mm:ss Title` per line. The first chapter must
 * start at 00:00 there, so a list that does not begins with `00:00 Start`. Empty without chapters.
 */
export function chapterList(chapters: Chapter[], duration: number): string {
  const shown = shownChapters(chapters, duration);
  if (!shown.length) return '';
  const lines = shown.map((chapter) => `${clock(chapter.frame)} ${chapter.title}`);
  return (shown[0].frame === 0 ? lines : [`${clock(0)} Start`, ...lines]).join('\n');
}

// Music's linear amplitude in playback and export.
const MUSIC_GAIN = 0.22;
/** The four lanes every project had before the registry, and every version 2 or 3 file opens with. */
export const DEFAULT_TRACKS: TrackDef[] = [
  { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
  { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
  { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
  { id: 'music', label: 'Music', kind: 'audio', gain: MUSIC_GAIN },
];
/** What a creation target makes: a full-frame background, a masked screen, or an audio track. */
export type NewTrack = 'background' | 'screen' | 'audio';
const NEW_LABELS = { background: 'Background', screen: 'Screen', audio: 'Audio' };
const NEW_SUFFIX = { background: ' · Full frame', screen: ' · Masked', audio: '' };
/** Limits every zoom obeys, whether drawn in the inspector, opened from a file or generated. */
export const ZOOM_LIMITS = { minFrames: 6, minScale: 1, maxScale: 3 };

/** Whether a clip or zoom is live at a timeline frame. */
export function covers(span: { start: number; duration: number }, frame: number): boolean {
  return frame >= span.start && frame < span.start + span.duration;
}

/**
 * Retime a clip, and with `linking` on the members of its link, to a speed. Each keeps its source
 * range and takes the length that speed gives it, a slowdown growing only as far as the nearest
 * following clip on its track and the 24-hour cap allow. Members that ended together take the
 * earliest of their new ends, so they keep ending together. A member already at the speed is not
 * rewritten: it constrains the others' shared end but is never shortened itself. Returns the same
 * list for no such clip or when every member is already at the speed. Locked lanes and stills are
 * the caller's to refuse, and the lock check must cover every member that would change.
 * @throws {RangeError} When the speed is outside `SPEED_LIMITS`.
 */
export function retimeClips(clips: Clip[], id: string, speed: number, linking = true): Clip[] {
  validateSpeed(speed);
  const target = clips.find((c) => c.id === id);
  if (!target) return clips;
  const group = linking ? members(clips, target) : [target];
  // Only members not already at the speed change; the rest stay as they are, but still count
  // toward the ends the others share.
  const changing = group.filter((c) => (c.speed ?? 1) !== speed);
  if (!changing.length) return clips;
  // Room to the next clip on the member's own track, a sibling of the same link included.
  const room = (member: Clip) =>
    Math.min(
      MAX_FRAMES - member.start,
      ...clips
        .filter((c) => c !== member && c.track === member.track && c.start > member.start)
        .map((c) => c.start - member.start),
    );
  // Where each member would end on its own, held to its room; a member already at the speed
  // keeps its end. Members that ended together take the earliest of those ends, one boundary for
  // the lot, not a rounding apiece. Starts never move, so none runs into what follows it.
  const own = new Map(
    group.map((m) => [
      m,
      changing.includes(m)
        ? m.start + retimeClip(m, speed, room(m)).duration
        : m.start + m.duration,
    ]),
  );
  const shared = (m: Clip) =>
    Math.min(
      ...group.filter((o) => o.start + o.duration === m.start + m.duration).map((o) => own.get(o)!),
    );
  // A shared end that falls before a member even starts is out of reach for it: it keeps its own.
  const endOf = (m: Clip) => (shared(m) > m.start ? shared(m) : own.get(m)!);
  return clips.map((c) =>
    changing.includes(c) ? retimeClip(c, speed, Math.min(room(c), endOf(c) - c.start)) : c,
  );
}

/** Source frame a clip shows at a timeline frame, fractional at a speed; unchanged by splits and
 * left trims. */
export function sourceFrame(clip: Clip, frame: number): number {
  return sourceAt(clip, frame);
}

/** Split at a timeline frame, preserving the original source offsets. */
export function splitClip(clips: Clip[], id: string, frame: number): Clip[] {
  // A ripple insert moves clips, so an earlier split may already own `${id}-${frame}`.
  const taken = new Set(clips.map((clip) => clip.id));
  let rightId = `${id}-${frame}`;
  for (let n = 2; taken.has(rightId); n++) rightId = `${id}-${frame}.${n}`;
  return clips.flatMap((clip) => {
    if (clip.id !== id || frame <= clip.start || frame >= clip.start + clip.duration) return [clip];
    const elapsed = frame - clip.start;
    // The left half's out point is its natural one, so it drops the whole's; the right keeps it.
    const { sourceEnd: _end, ...whole } = clip;
    return [
      { ...whole, originId: clip.originId ?? clip.id, duration: elapsed },
      {
        ...clip,
        originId: clip.originId ?? clip.id,
        id: rightId,
        start: frame,
        duration: clip.duration - elapsed,
        offset: splitOffset(clip, elapsed),
      },
    ];
  });
}

/**
 * Cut every clip `target` accepts that strictly crosses a frame, as one new clip list. Returns the
 * same list when nothing crosses, so a boundary or gap is no edit.
 */
export function splitWhere(clips: Clip[], frame: number, target: (clip: Clip) => boolean): Clip[] {
  return clips
    .filter((c) => target(c) && c.start < frame && frame < c.start + c.duration)
    .reduce((next, c) => splitClip(next, c.id, frame), clips);
}

// The clips sharing `clip`'s link, itself included; alone when it carries none.
const members = (clips: Clip[], clip: Clip) =>
  clip.linkId ? clips.filter((c) => c.linkId === clip.linkId) : [clip];

/**
 * The frame delta a moved clip takes its link along by: its own move, held so no member leaves
 * the timeline.
 */
export function linkDelta(clips: Clip[], moved: Clip): number {
  const from = clips.find((c) => c.id === moved.id) ?? moved;
  const group = members(clips, from);
  const low = -Math.min(...group.map((c) => c.start));
  const high = MAX_FRAMES - Math.max(...group.map((c) => c.start + c.duration));
  return Math.max(low, Math.min(high, moved.start - from.start));
}

/**
 * Place a moved clip and move every other member of its link by the same delta, each on its own
 * lane: only the moved clip may change lane. Each overwrites what it lands on in its lane.
 */
export function moveLinked(clips: Clip[], moved: Clip): Clip[] {
  const placed = landed(clips, moved);
  const moving = new Set(placed.map((c) => c.id));
  // Members never cut each other: only what lies at the destination is overwritten.
  return placed.reduce(
    (next, p) => overwrite(next, p, (o) => o.track === p.track && !moving.has(o.id), 1, clipPiece),
    clips,
  );
}

// Every member of a moved clip's link where the move lands it, the moved clip on its new lane.
function landed(clips: Clip[], moved: Clip): Clip[] {
  const delta = linkDelta(clips, moved);
  const from = clips.find((c) => c.id === moved.id) ?? moved;
  return members(clips, from).map((c) =>
    c.id === moved.id ? { ...moved, start: from.start + delta } : { ...c, start: c.start + delta },
  );
}

// The original members a release moves together: undefined unless it is a linked move.
function linkedMove(clips: Clip[], clip: Clip, linking: boolean): Clip[] | undefined {
  const now = clips.find((c) => c.id === clip.id);
  return linking && now?.linkId && isMove(now, clip) ? members(clips, now) : undefined;
}

/**
 * The locked lane of any member a linked move would take along, which refuses the whole move
 * before anything is placed, even when the frame does not change.
 */
export function lockedMember(
  clips: Clip[],
  clip: Clip,
  linking: boolean,
  locked: Track[],
): Track | undefined {
  return linkedMove(clips, clip, linking)?.find((c) => locked.includes(c.track))?.track;
}

/**
 * The lane where two members of a linked move would land on each other, which refuses the whole
 * move: the dragged clip moved onto a lane another member travels on.
 */
export function memberClash(clips: Clip[], clip: Clip, linking: boolean): Track | undefined {
  if (!linkedMove(clips, clip, linking)) return undefined;
  const placed = landed(clips, clip);
  const overlap = (a: Clip, b: Clip) =>
    a.track === b.track && a.start < b.start + b.duration && b.start < a.start + a.duration;
  return placed.find((a, i) => placed.slice(i + 1).some((b) => overlap(a, b)))?.track;
}

// A release that keeps the clip's length and source offset moves it; anything else trims it.
const isMove = (now: Clip | undefined, clip: Clip) =>
  now?.duration === clip.duration && now.offset === clip.offset;

/**
 * Put a released clip back into the list, overwriting what it lands on in its lane. A move, which
 * keeps its length and source offset, takes its link's members along while `linking` is on; a
 * trim never does.
 */
export function placeClip(clips: Clip[], clip: Clip, linking: boolean): Clip[] {
  return linking &&
    isMove(
      clips.find((c) => c.id === clip.id),
      clip,
    )
    ? moveLinked(clips, clip)
    : overwrite(clips, clip, (c) => c.track === clip.track, 1, clipPiece);
}

/**
 * Cut the clips `target` accepts at a frame together with every member of their links that spans
 * it, as one list. Each cut link's right-hand pieces share a fresh link ID; members that do not
 * span the frame keep the left-hand one. The same list back when nothing spans the frame.
 */
export function splitLinked(
  clips: Clip[],
  frame: number,
  target: (clip: Clip) => boolean,
  linking: boolean,
): Clip[] {
  const spans = (c: Clip) => c.start < frame && frame < c.start + c.duration;
  const links = new Set(
    linking ? clips.flatMap((c) => (c.linkId && target(c) && spans(c) ? [c.linkId] : [])) : [],
  );
  const next = splitWhere(clips, frame, (c) => target(c) || links.has(c.linkId ?? ''));
  if (next === clips) return clips;
  const fresh = new Map([...links].map((link) => [link, crypto.randomUUID()]));
  const old = new Set(clips.map((c) => c.id));
  return next.map((c) =>
    old.has(c.id) || !c.linkId || !fresh.has(c.linkId) ? c : { ...c, linkId: fresh.get(c.linkId) },
  );
}

/**
 * Each linked clip's signed drift against its link's video member, in frames: how far its source
 * time sits from the video's, later positive. The video member lists its audio members' drifts.
 * Only non-zero drifts appear.
 */
export function linkDrifts(clips: Clip[], tracks: TrackDef[]): Map<string, number[]> {
  const visual = (c: Clip) => tracks.some((t) => t.id === c.track && t.kind === 'visual');
  const drifts = new Map<string, number[]>();
  for (const video of clips.filter((c) => c.linkId && visual(c))) {
    for (const audio of members(clips, video).filter((c) => !visual(c))) {
      if ((audio.speed ?? 1) !== (video.speed ?? 1)) continue; // a rate mismatch, not a drift
      // In timeline frames: where each clip's source frame 0 would play, so a speed counts.
      const drift = Math.round(timelineAt(audio, 0) - timelineAt(video, 0));
      if (!drift) continue;
      drifts.set(audio.id, [drift]);
      drifts.set(video.id, [...(drifts.get(video.id) ?? []), drift]);
    }
  }
  return drifts;
}

/**
 * The IDs of linked clips whose speed differs from their link's video member: they drift further
 * apart every frame, which no constant displacement describes, so `linkDrifts` leaves them out.
 */
export function linkRateMismatches(clips: Clip[], tracks: TrackDef[]): Set<string> {
  const visual = (c: Clip) => tracks.some((t) => t.id === c.track && t.kind === 'visual');
  const out = new Set<string>();
  for (const video of clips.filter((c) => c.linkId && visual(c)))
    for (const audio of members(clips, video).filter((c) => !visual(c)))
      if ((audio.speed ?? 1) !== (video.speed ?? 1))
        [video.id, audio.id].forEach((x) => out.add(x));
  return out;
}

/** A signed drift in frames as an editor reads it: "+5f" below a second, "-1s 3f" beyond. */
export function driftText(frames: number): string {
  const sign = frames < 0 ? '-' : '+';
  const whole = Math.floor(Math.abs(frames) / FPS);
  const rest = Math.abs(frames) % FPS;
  return `${sign}${whole ? `${whole}s ${rest}f` : `${rest}f`}`;
}

/** First locked track whose clips differ between two clip lists, regardless of their order. */
export function lockedChange(before: Clip[], after: Clip[], locked: Track[]): Track | undefined {
  const lane = (clips: Clip[], track: Track) =>
    JSON.stringify(clips.filter((c) => c.track === track).sort((a, b) => a.id.localeCompare(b.id)));
  return locked.find((track) => lane(before, track) !== lane(after, track));
}

/** The nearest target within `radius` frames, the first listed one on a tie, else the frame. */
export function snapFrame(frame: number, targets: number[], radius: number): number {
  const near = targets.filter((t) => Math.abs(t - frame) <= radius);
  return near.reduce(
    (best, t) => (Math.abs(t - frame) < Math.abs(best - frame) ? t : best),
    near[0] ?? frame,
  );
}

/** Source-insertion targets from the track headers: one video and one audio lane, null when unset. */
export type Targets = { video: Track | null; audio: Track | null };

/**
 * The picks the registry still has as lanes of their kind: a lane lost to an undo or a reopen, or
 * an ID a reopened file gives a lane of the other kind, is no target.
 */
export function liveTargets(tracks: TrackDef[], chosen: Targets): Targets {
  const live = (kind: keyof Targets) =>
    tracks.some((t) => t.id === chosen[kind] && laneKind(t) === kind) ? chosen[kind] : null;
  return { video: live('video'), audio: live('audio') };
}

const laneKind = (track: TrackDef): keyof Targets => (track.kind === 'audio' ? 'audio' : 'video');

/**
 * The lanes a source's parts land on, picture first (Mite's UI-9a rule): each kind's target, else
 * the hovered lane when it is of that kind, else the first lane of that kind (V1, A1). A video with
 * sound gives both parts while linking is on; while it is off, only the hovered kind's part, the
 * picture without a pointer. A kind with no lane at all gives no lane.
 */
export function sourceLanes(
  tracks: TrackDef[],
  source: { kind: 'video' | 'audio' | 'image'; hasAudio: boolean },
  targets: Targets,
  linking: boolean,
  hovered?: Track,
): TrackDef[] {
  const over = tracks.find((t) => t.id === hovered);
  const kinds: (keyof Targets)[] =
    source.kind === 'audio'
      ? ['audio']
      : !source.hasAudio
        ? ['video']
        : linking
          ? ['video', 'audio']
          : [over ? laneKind(over) : 'video'];
  return kinds.flatMap((kind) => {
    const lane =
      tracks.find((t) => t.id === targets[kind] && laneKind(t) === kind) ??
      (over && laneKind(over) === kind ? over : tracks.find((t) => laneKind(t) === kind));
    return lane ? [lane] : [];
  });
}

/**
 * A source range's clips on its lanes, start 0. Picture and sound together share one fresh link,
 * the only way a link is ever made; a single clip stands alone.
 */
export function targetClips(
  assetId: string,
  lanes: TrackDef[],
  range: { offset: number; duration: number },
): Clip[] {
  const link = lanes.length > 1 ? { linkId: crypto.randomUUID() } : {};
  return lanes.map((track) => ({
    id: crypto.randomUUID(),
    assetId,
    track: track.id,
    start: 0,
    ...range,
    ...initialSizing(track),
    ...link,
  }));
}

/** Insert on one track and ripple only that track's later material. */
export function insertClip(clips: Clip[], clip: Clip, frame: number): Clip[] {
  const crossing = clips.find(
    (c) => c.track === clip.track && c.start < frame && c.start + c.duration > frame,
  );
  const divided = crossing ? splitClip(clips, crossing.id, frame) : clips;
  return [
    ...divided.map((c) =>
      c.track === clip.track && c.start >= frame ? { ...c, start: c.start + clip.duration } : c,
    ),
    { ...clip, start: frame },
  ];
}

/** Whether a zoom's span collides with another zoom's; a zoom never collides with itself. */
export function zoomsOverlap(
  zooms: Zoom[],
  candidate: Pick<Zoom, 'id' | 'start' | 'duration'>,
): boolean {
  return zooms.some(
    (zoom) =>
      zoom.id !== candidate.id &&
      candidate.start < zoom.start + zoom.duration &&
      candidate.start + candidate.duration > zoom.start,
  );
}

// A cubic-bezier curve's progress at `x`, 0..1; its x(u) only rises, so bisection finds u.
export function curveAt([x1, y1, x2, y2]: ZoomCurve, x: number): number {
  if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
  if (x1 === y1 && x2 === y2) return x;
  const at = (a: number, b: number, u: number) =>
    3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 40; i++)
    [lo, hi] = at(x1, x2, (lo + hi) / 2) < x ? [(lo + hi) / 2, hi] : [lo, (lo + hi) / 2];
  return at(y1, y2, (lo + hi) / 2);
}

/** Effective ramp lengths in frames, retaining authored lengths when a trimmed zoom grows again. */
export function zoomRamps({ duration, rampIn, rampOut }: Zoom) {
  const auto = Math.min(24, duration / 2);
  const enter = rampIn ?? Math.min(auto, Math.max(0, duration - (rampOut ?? 0)));
  const exit = rampOut ?? Math.min(auto, Math.max(0, duration - enter));
  const total = enter + exit;
  return total > duration
    ? { rampIn: (enter / total) * duration, rampOut: (exit / total) * duration }
    : { rampIn: enter, rampOut: exit };
}

/** Set one ramp in frames without moving the other ramp or either edge of the region. */
export function withZoomRamp(zoom: Zoom, side: 'rampIn' | 'rampOut', frames: number): Zoom {
  const ramps = zoomRamps(zoom);
  const other = side === 'rampIn' ? 'rampOut' : 'rampIn';
  const next = Math.max(0, Math.min(zoom.duration - ramps[other], frames));
  if (next === ramps[side]) return zoom;
  const edited = { ...zoom, [side]: next };
  if (zoomRamps(edited)[other] !== ramps[other]) edited[other] = ramps[other];
  return edited;
}

/** Evaluate the eased scale at an absolute frame, with the same curve reversed on the way out. */
export function zoomAt(zooms: Zoom[], frame: number): number {
  const zoom = zooms.find((z) => covers(z, frame));
  if (!zoom) return 1;
  if (zoom.instant) return zoom.scale;
  const { rampIn, rampOut } = zoomRamps(zoom);
  const t = Math.min(
    rampIn ? (frame - zoom.start) / rampIn : 1,
    rampOut ? (zoom.start + zoom.duration - frame) / rampOut : 1,
    1,
  );
  // A zoom without a curve keeps the exact smoothstep it always had.
  const eased = zoom.curve ? curveAt(zoom.curve, t) : t * t * (3 - 2 * t);
  return 1 + (zoom.scale - 1) * eased;
}

/** The timeline frames a clip's edges may reach: `start` for its left edge, `end` for its right. */
export type TrimBounds = { start: number; end: number };

/**
 * How far a clip's edges can move: the head or tail of its source, frame 0 and the 24-hour cap. A
 * still has no `sourceFrames`. Neighbours do not stop an edge; the trim overwrites them on release.
 */
export function trimBounds(clip: Clip, sourceFrames?: number): TrimBounds {
  // A still has no source time to run out of, so only a clip with a source length has a head.
  if (sourceFrames === undefined) return { start: 0, end: MAX_FRAMES };
  // The source can begin or end between frames at a speed; an edge sits on a whole frame inside it.
  const { head, tail } = sourceWindow(clip, sourceFrames);
  return { start: Math.max(0, head), end: Math.min(MAX_FRAMES, tail) };
}

/** What the Background image control sees on the lowest Background track. */
export type BackgroundImage =
  | { kind: 'none'; track?: Track } // nothing there; the track, if one exists, is empty
  | { kind: 'image'; clip: Clip } // a lone still the control may replace or remove
  | { kind: 'busy' }; // a video or several clips: the timeline's own

/**
 * The control's view of the lowest Background track: a lone still clip is its image, anything else
 * on the track is left to the timeline, and no clip leaves the track (or none) to choose onto.
 */
export function backgroundImage(
  tracks: TrackDef[],
  clips: Clip[],
  isStill: (assetId: string) => boolean,
): BackgroundImage {
  const track = tracks.find((t) => t.kind === 'visual' && t.role === 'background');
  if (!track) return { kind: 'none' };
  const held = clips.filter((c) => c.track === track.id);
  if (!held.length) return { kind: 'none', track: track.id };
  return held.length === 1 && isStill(held[0].assetId)
    ? { kind: 'image', clip: held[0] }
    : { kind: 'busy' };
}

/**
 * Choose or replace the background image. Replacing swaps the clip's asset and keeps the rest of
 * it; choosing puts a cover clip over the whole timeline on the empty Background track, made
 * beneath the pair when there is none.
 */
export function setBackgroundImage(
  tracks: TrackDef[],
  clips: Clip[],
  current: BackgroundImage,
  assetId: string,
  duration: number,
): { tracks: TrackDef[]; clips: Clip[] } {
  if (current.kind === 'image')
    return {
      tracks,
      clips: clips.map((c) => (c.id === current.clip.id ? { ...c, assetId } : c)),
    };
  const made =
    current.kind === 'none' && current.track
      ? { tracks, id: current.track }
      : createTrack(tracks, 'background');
  const track = made.tracks.find((t) => t.id === made.id)!;
  const clip: Clip = {
    id: crypto.randomUUID(),
    assetId,
    track: made.id,
    start: 0,
    duration,
    offset: 0,
    ...initialSizing(track),
  };
  return { tracks: made.tracks, clips: [...clips, clip] };
}

/** The clips without the background image's. */
export const removeBackgroundImage = (clips: Clip[], image: Clip): Clip[] =>
  clips.filter((c) => c.id !== image.id);

/**
 * Whether an asset is in use by any of these edits' clips: the current edit and the history Undo
 * can still bring back.
 * ponytail: history keeps 50 edits, so an asset only an older, dropped edit used reads as
 * unreferenced and can be released; Undo past that ceiling cannot restore it anyway.
 */
export const isReferenced = (assetId: string, edits: { clips: Clip[] }[]): boolean =>
  edits.some((edit) => edit.clips.some((c) => c.assetId === assetId));

/**
 * Put `placed` into `items` and overwrite what it lands on among the items `onLane` accepts: an
 * item it covers goes, one it overlaps loses that part, and one it lands inside splits in two, the
 * right piece under a fresh unique ID. Touching edges are untouched, and a remnant shorter than
 * `minFrames` goes. An item with `placed`'s ID is replaced where it sits; otherwise `placed` is
 * appended. `piece` finishes each remnant from the item it came from, like a clip's source offset.
 */
export function overwrite<T extends { id: string; start: number; duration: number }>(
  items: T[],
  placed: T,
  onLane: (item: T) => boolean,
  minFrames: number,
  piece: (remnant: T, from: T) => T = (remnant) => remnant,
): T[] {
  const end = placed.start + placed.duration;
  const taken = new Set(items.map((item) => item.id));
  // A split's right piece takes `${id}-${frame}`, or the next free `.n` after it.
  const fresh = (id: string) => {
    let next = `${id}-${end}`;
    for (let n = 2; taken.has(next); n++) next = `${id}-${end}.${n}`;
    taken.add(next);
    return next;
  };
  const cut = (item: T): T[] => {
    const itemEnd = item.start + item.duration;
    if (!onLane(item) || item.start >= end || itemEnd <= placed.start) return [item];
    const left = { ...item, duration: placed.start - item.start }; // → T before `placed`
    const right = { ...item, start: end, duration: itemEnd - end }; // → T after `placed`
    const kept = [left, right].filter((p) => p.duration >= minFrames); // → T[] long enough
    if (kept.length === 2) right.id = fresh(item.id);
    return kept.map((p) => piece(p, item));
  };
  const next = items.flatMap((item) => (item.id === placed.id ? [placed] : cut(item)));
  return items.some((item) => item.id === placed.id) ? next : [...next, placed];
}

/**
 * Finish a clip remnant left by `overwrite`: it keeps the source frames it showed, and a split's
 * right piece remembers the clip it came from.
 */
export function clipPiece(piece: Clip, from: Clip): Clip {
  // A remnant that keeps the clip's head ends at its own cut; one that keeps its tail keeps the out.
  const { sourceEnd, ...rest } = piece;
  return {
    ...rest,
    ...(piece.start !== from.start && sourceEnd !== undefined && { sourceEnd }),
    offset: splitOffset(from, piece.start - from.start),
    ...(piece.id !== from.id && { originId: from.originId ?? from.id }),
  };
}

/** Move a clip edge by a timeline delta, within `bounds` and leaving at least one frame. */
export function trimClip(
  clip: Clip,
  edge: 'left' | 'right',
  delta: number,
  bounds: TrimBounds,
): Clip {
  const end = clip.start + clip.duration;
  if (edge === 'right') {
    // A clip already past its bound (its length rounded up) is never pulled back by an outward trim.
    const to = Math.max(
      clip.start + 1,
      Math.min(Math.max(bounds.end, end), Math.round(end + delta)),
    );
    if (to === end) return clip; // nothing moved: its out point stays
    // The new length is the new out point, so a cut-back one no longer applies.
    const { sourceEnd: _end, ...rest } = clip;
    return { ...rest, duration: to - clip.start };
  }
  const start = Math.min(end - 1, Math.max(bounds.start, Math.round(clip.start + delta)));
  if (start === clip.start) return clip;
  return {
    ...clip,
    start,
    offset: Math.max(0, splitOffset(clip, start - clip.start)),
    duration: end - start,
  };
}

/**
 * The clip X selects at `frame`: one on a selected track if any lies under the playhead, else the
 * topmost video clip there. Undefined over a gap, and when only audio sits under the playhead.
 */
export function clipAt(
  clips: Clip[],
  tracks: TrackDef[],
  selectedTracks: Track[],
  frame: number,
): Clip | undefined {
  const live = clips.filter((clip) => covers(clip, frame));
  const onTrack = (id: Track) => live.find((clip) => clip.track === id);
  const chosen = tracks.find((t) => selectedTracks.includes(t.id) && onTrack(t.id));
  if (chosen) return onTrack(chosen.id);
  // Visual tracks paint back to front, so the last one with a clip is on top.
  return paintOrder(tracks)
    .map((t) => onTrack(t.id))
    .reverse()
    .find(Boolean);
}

/**
 * The clip with its start (`[`) or end (`]`) moved to `frame`: the clip then begins at the
 * playhead, or ends just before it, as a split there would. Undefined unless `frame` is inside the
 * clip, so a playhead outside it, or on its first frame, changes nothing. An inward trim cannot
 * reach the source or timeline limits, so none is passed.
 */
export function trimTo(clip: Clip, edge: 'left' | 'right', frame: number): Clip | undefined {
  if (frame <= clip.start || frame >= clip.start + clip.duration) return undefined;
  const from = edge === 'left' ? clip.start : clip.start + clip.duration;
  return trimClip(clip, edge, frame - from, { start: 0, end: MAX_FRAMES });
}

/**
 * The edit point `step` away from `frame` (-1 before it, 1 after): a start or end of a clip on an
 * unlocked track, frame 0, or the last frame. Undefined when there is none that way. A locked
 * track's edges are not edit points, though its clips still set the sequence's length.
 */
export function editPoint(
  clips: Clip[],
  locked: Track[],
  duration: number,
  frame: number,
  step: 1 | -1,
): number | undefined {
  const edges = clips.filter((clip) => !locked.includes(clip.track));
  const points = [0, duration, ...edges.flatMap((clip) => [clip.start, clip.start + clip.duration])]
    .map((point) => Math.min(point, duration - 1)) // the playhead's last stop is the last frame
    .filter((point) => (step > 0 ? point > frame : point < frame));
  return points.length ? (step > 0 ? Math.min(...points) : Math.max(...points)) : undefined;
}

/** Round gaps, in seconds, a ruler mark may sit apart. */
const RULER_STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 43200, 86400,
];
/** Closest two ruler marks may sit, and most a ruler carries. */
const RULER_GAP_PIXELS = 64;
const RULER_MAX_MARKS = 9;
/**
 * The mark cap counts marks over the whole sequence, so zoomed in it leaves one mark for hundreds of
 * pixels and a viewport can hold none. Past `RULER_SPARSE_PIXELS` between marks the cap is waived and
 * the ruler refines, to the smallest step at least `RULER_REFINED_PIXELS` apart. The refined steps
 * include sub-second ones, in frames that divide a second so every whole second keeps its mark.
 */
const RULER_SPARSE_PIXELS = 320;
const RULER_REFINED_PIXELS = 160;
const RULER_FRAME_STEPS = { 24: [1, 2, 3, 4, 6, 8, 12], 30: [1, 2, 3, 5, 10, 15] };
/** A last mark nearer the end than this is dropped: its label would overhang the ruler padding. */
const RULER_END_PIXELS = 20;

/** Widest a timeline may lay out: Chromium clamps element width at 33,554,428 px (measured). */
const MAX_TRACK_PIXELS = 33_000_000;

/**
 * The deepest timeline display scale: REF-60's 32x fit, or the frame-resolving scale when that is
 * deeper, never wider than the browser's layout cap allows. Below ~1.9 h the cap never binds and
 * the ruler always reaches one frame per mark; at the 24 h extreme the cap holds the deepest zoom
 * to ~12.7 px per frame.
 * @param seconds Sequence length in seconds.
 * @param minScale The fit scale: one sequence exactly fills the viewport.
 * @param fps The timeline's frame rate, used to resolve individual frames.
 */
export function maxTimelineScale(seconds: number, minScale: number, fps = FPS): number {
  return Math.max(minScale * 32, Math.min(fps * RULER_REFINED_PIXELS, MAX_TRACK_PIXELS / seconds));
}

/**
 * The display scale after one timeline zoom command: 'fit' goes all the way out so one sequence
 * exactly fills the viewport, 1 and -1 step by √2, always clamped to the scale's own bounds.
 * Returns the current scale when the command cannot move it, so the caller can skip the render.
 * @param command The zoom direction, or 'fit' for the whole-sequence view.
 * @param scale The current display scale in pixels per second.
 * @param minScale The fit scale: one sequence exactly fills the viewport.
 * @param maxScale The deepest scale from maxTimelineScale.
 */
export function nextTimelineScale(
  command: 1 | -1 | 'fit',
  scale: number,
  minScale: number,
  maxScale: number,
): number {
  const stepped = command === 'fit' ? minScale : scale * Math.SQRT2 ** command; // → number
  return Math.max(minScale, Math.min(maxScale, stepped)); // → number
}

/**
 * The frames a ruler labels: from frame 0 at the smallest round step that keeps the marks
 * `RULER_GAP_PIXELS` apart and at most `RULER_MAX_MARKS` of them, so no two labels read alike. Zoomed
 * in far enough that the marks would be sparse, the step refines to frames instead.
 * @param duration Sequence length in frames.
 * @param scale Timeline pixels per second.
 * @param visible When given, only marks inside this frame range are returned, so a frame-stepped
 * ruler over a long sequence stays a handful of nodes. Positions are unchanged: a mark keeps the
 * same frame whether or not its neighbors render.
 */
export function rulerMarks(
  duration: number,
  scale: number,
  visible?: { from: number; to: number },
  nominalFps: keyof typeof RULER_FRAME_STEPS = FPS,
): number[] {
  const step =
    RULER_STEPS.find(
      (seconds) =>
        seconds * scale >= RULER_GAP_PIXELS && duration / (seconds * nominalFps) < RULER_MAX_MARKS,
    ) ?? RULER_STEPS.at(-1)!; // → seconds between marks
  const sparse = step * scale > RULER_SPARSE_PIXELS;
  const frames = sparse
    ? [
        ...RULER_FRAME_STEPS[nominalFps],
        ...RULER_STEPS.map((seconds) => seconds * nominalFps),
      ].find((candidate) => (candidate / nominalFps) * scale >= RULER_REFINED_PIXELS)! // → frames between marks; the whole-second step above always qualifies
    : step * nominalFps;
  const last = Math.floor(duration / frames); // → highest mark index on the sequence
  const first = visible ? Math.max(0, Math.ceil(visible.from / frames)) : 0;
  const end = visible ? Math.min(last, Math.floor(visible.to / frames)) : last;
  const marks = Array.from(
    { length: Math.max(0, end - first + 1) },
    (_, i) => (first + i) * frames,
  );
  // The sequence anchors always render, windowed or not: the ruler never loses its ends.
  if (visible && first > 0) marks.unshift(0);
  if (visible && end < last) marks.push(last * frames);
  // The wider h:mm:ss labels overhang the ruler padding at fit scale and make the timeline
  // scroll, so a last mark that is not the end and sits close to it is left out.
  return marks.filter(
    (mark) =>
      mark === 0 ||
      mark === duration ||
      ((duration - mark) / nominalFps) * scale >= RULER_END_PIXELS,
  );
}

/** Camera translation percentages center a manually marked mouse position during the zoom hold. */
export function zoomCamera(zooms: Zoom[], frame: number): { scale: number; x: number; y: number } {
  const zoom = zooms.find((z) => covers(z, frame));
  const scale = zoomAt(zooms, frame);
  if (!zoom || scale === 1) return { scale: 1, x: 0, y: 0 };
  const weight = (scale - 1) / (zoom.scale - 1);
  return { scale, x: (50 - zoom.x) * scale * weight, y: (50 - zoom.y) * scale * weight };
}

/** Display number: visual tracks count V1 upward from the back, audio tracks A1 downward. */
export function trackNumber(tracks: TrackDef[], id: Track): string {
  const track = tracks.find((t) => t.id === id);
  if (!track) return '';
  const kin = tracks.filter((t) => t.kind === track.kind);
  return `${track.kind === 'visual' ? 'V' : 'A'}${kin.indexOf(track) + 1}`;
}

/**
 * A new unlocked track with a fresh random ID: a background goes beneath every visual track, a
 * masked screen in front of them, and audio after the last audio track.
 */
export function createTrack(tracks: TrackDef[], kind: NewTrack): { tracks: TrackDef[]; id: Track } {
  const id = `${kind}-${crypto.randomUUID().slice(0, 8)}`;
  const count = tracks.filter((t) =>
    kind === 'audio' ? t.kind === 'audio' : t.kind === 'visual' && t.role === kind,
  ).length;
  const label = `${NEW_LABELS[kind]}${count ? ` ${count + 1}` : ''}${NEW_SUFFIX[kind]}`;
  const track: TrackDef =
    kind === 'audio'
      ? { id, label, kind: 'audio', gain: 1 }
      : { id, label, kind: 'visual', role: kind };
  const at = {
    background: 0,
    screen: tracks.map((t) => t.kind).lastIndexOf('visual') + 1,
    audio: tracks.length,
  }[kind];
  return { tracks: [...tracks.slice(0, at), track, ...tracks.slice(at)], id };
}

/**
 * Swap a track with its nearest neighbour of the same kind, toward the front (+1) or back (-1).
 * Returns the same list at either end.
 */
export function moveTrack(tracks: TrackDef[], id: Track, step: 1 | -1): TrackDef[] {
  const from = tracks.findIndex((t) => t.id === id);
  const kin = tracks.map((t, i) => (t.kind === tracks[from]?.kind ? i : -1)).filter((i) => i >= 0);
  const to = kin[kin.indexOf(from) + step];
  if (from < 0 || to === undefined) return tracks;
  const next = [...tracks];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** The registry without hidden layers: what preview, Copy frame, export and the cursor paint. */
export const shownTracks = (tracks: TrackDef[]) =>
  tracks.filter((t) => t.kind !== 'visual' || !t.hidden);

/** The registry with a visual track's eye flipped; the flag drops out when shown. */
export function toggleTrackHidden(tracks: TrackDef[], id: Track): TrackDef[] {
  return tracks.map((t) => {
    if (t.id !== id || t.kind !== 'visual') return t;
    const { hidden, ...shown } = t;
    return hidden ? shown : { ...shown, hidden: true };
  });
}

/**
 * Visual tracks in paint order, back to front. Only the lowest screen and camera track paints its
 * role's empty mask, so a masked track stacked above another never hides it. Picture in picture
 * paints by role instead, so the full-frame screen never covers the camera inset.
 */
export function paintOrder(
  tracks: TrackDef[],
  pip = false,
): { id: Track; role: VisualRole; placeholder: boolean }[] {
  const listed = tracks.flatMap((t) => (t.kind === 'visual' ? [t] : [])); // → registry order
  const rank = (role: VisualRole) => ['background', 'screen', 'camera'].indexOf(role);
  const visual = pip ? [...listed].sort((a, b) => rank(a.role) - rank(b.role)) : listed;
  return visual.map(({ id, role }) => ({
    id,
    role,
    placeholder: role !== 'background' && visual.find((t) => t.role === role)?.id === id,
  }));
}

/** Where a pool drop or keyboard placement goes: an existing track, or a track it creates. */
export type DropTarget = { track: Track } | { create: NewTrack };

/** A pool source as placement needs it: its whole range, and which parts it has. */
export type PlaceMedia = {
  assetId: string;
  kind: 'video' | 'audio' | 'image';
  hasAudio: boolean;
  duration: number;
};

/**
 * Place a whole source at a frame on the lanes `sourceLanes` picks with the drop lane hovered,
 * overwriting what each part lands on. A creation row makes a track for the part of its kind, an
 * audio row a screen for a silent picture, and that new lane takes its part before any target.
 * `track` is the lane dropped on or made. A refusal names the reason.
 */
export function placeMedia(
  tracks: TrackDef[],
  clips: Clip[],
  media: PlaceMedia,
  target: DropTarget,
  frame: number,
  { targets, linking }: { targets: Targets; linking: boolean },
):
  | { tracks: TrackDef[]; clips: Clip[]; placed: Clip[]; track: Track }
  | { refused: string; reason: 'missing' | 'kind' | 'occupied' } {
  const make = (row: NewTrack): NewTrack =>
    media.kind === 'audio' ? 'audio' : row === 'audio' && !media.hasAudio ? 'screen' : row;
  const created =
    'create' in target ? createTrack(tracks, make(target.create)) : { tracks, id: target.track };
  const track = created.tracks.find((t) => t.id === created.id);
  if (!track) return { refused: 'That track no longer exists.', reason: 'missing' };
  const chosen = 'create' in target ? { ...targets, [laneKind(track)]: track.id } : targets;
  const lanes = sourceLanes(created.tracks, media, chosen, linking, track.id);
  if (!lanes.length)
    return {
      refused: `No ${media.kind === 'audio' ? 'audio' : 'video'} track takes it.`,
      reason: 'kind',
    };
  const start = Math.max(0, Math.round(frame));
  // Save refuses an edit past the cap, so placement never reports success for one.
  if (start + media.duration > MAX_FRAMES)
    return { refused: 'That would pass the 24-hour timeline.', reason: 'occupied' };
  const placed = targetClips(media.assetId, lanes, { offset: 0, duration: media.duration }).map(
    (clip) => ({ ...clip, start }),
  );
  const next = placed.reduce(
    (all, clip) => overwrite(all, clip, (c) => c.track === clip.track, 1, clipPiece),
    clips,
  );
  return { tracks: created.tracks, clips: next, placed, track: track.id };
}
