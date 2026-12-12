// CLIP-26: Cut to active speaker. From a stringout of synced camera angles, plan a new visual
// track that shows, frame by frame, the angle of whoever is talking, judged from each speaker's
// audio. Pure: it reads the 1 ms peaks every source already keeps (media.ts) and returns the
// track, its clips and the angle tracks to hide, for the App to apply as one undo step. Audio is
// never touched, so the mix stays exactly as it was.
import { WAVE_RATE } from './media';
import {
  FPS,
  gainFactor,
  sourceFrame,
  splitWhere,
  type Clip,
  type Track,
  type TrackDef,
  type VisualRole,
} from './timeline-model';

/** The owner-tunable choices; each defaults to the proposal Mite was asked about. */
export type ActiveSpeakerOptions = {
  /** Visual tracks to cut between. Default: every shown visual track holding a clip. */
  angles?: Track[];
  /** Speaker audio track per angle. Default: link-mates, then registry order. The App shows them for correction. */
  pairs?: Record<Track, Track>;
  /** Fewest frames a shot lasts before the next cut. Default 60 (2 s). */
  minShot?: number;
  /** Frames a new speaker must be loudest before the cut moves to them. Default 15 (0.5 s). */
  hold?: number;
  /** A frame quieter than this, in dBFS, has nobody talking and keeps the shot. Default -45. */
  gateDb?: number;
  /** Angle shown over silence and crosstalk. Default none: crosstalk goes to the loudest. */
  wide?: Track;
  /** Two speakers within this many dB of each other are talking over each other. Default 6. */
  crosstalkDb?: number;
  /** Timeline frames to cut, `[from, to)`. Default: the whole span of the angles' clips. */
  range?: { from: number; to: number };
  /** Hide the angle tracks once cut. Default true; never with a `range`, as the angles still show
   * outside it. */
  hideSources?: boolean;
  /** An earlier result track to plan into again, keeping its ID and label. Default: a new track. */
  replace?: Track;
};

/** What the App applies: the new track on top, its clips, and the angle tracks to hide. */
export type ActiveSpeakerPlan = {
  track: TrackDef;
  clips: Clip[];
  hide: Track[];
  pairs: Record<Track, Track>;
};

const LABEL = 'Active speaker';
const on = (clip: Clip, frame: number) => clip.start <= frame && frame < clip.start + clip.duration;

// Which audio track speaks for each angle: the audio track holding most link-mates of the angle's
// clips, then, for angles without links, the remaining audio tracks in registry order.
function pairSpeakers(tracks: TrackDef[], clips: Clip[], angles: Track[]): Record<Track, Track> {
  const audio = tracks.flatMap((t) => (t.kind === 'audio' ? [t.id] : [])); // → registry order
  // The audio track holding most of the angle's link-mates; the first in registry order on a tie.
  const mate = (angle: Track) => {
    const links = new Set(clips.filter((c) => c.track === angle).map((c) => c.linkId));
    const held = audio.map(
      (t) => clips.filter((c) => c.track === t && c.linkId && links.has(c.linkId)).length,
    );
    const most = Math.max(0, ...held);
    return most ? audio[held.indexOf(most)] : undefined;
  };
  const linked = angles.map(mate);
  const left = audio.filter((t) => !linked.includes(t));
  return Object.fromEntries(
    angles.flatMap((angle, i) => {
      const speaker = linked[i] ?? left.shift();
      return speaker ? [[angle, speaker]] : [];
    }),
  );
}

// The mean 1 ms peak a speaker track holds over one timeline frame, after clip gain.
function level(clips: Clip[], peaks: Record<string, ArrayLike<number>>, frame: number): number {
  let sum = 0;
  for (const c of clips.filter((c) => on(c, frame))) {
    const own = peaks[c.assetId] ?? [];
    const [from, to] = [frame, frame + 1].map((f) =>
      Math.round((sourceFrame(c, f) / FPS) * WAVE_RATE),
    );
    let total = 0;
    for (let i = from; i < Math.max(to, from + 1); i++) total += own[i] ?? 0;
    sum += (total / Math.max(1, to - from)) * gainFactor(c.gain);
  }
  return sum;
}

// Who each frame belongs to among the angles with picture there: the loudest over the gate, the
// wide angle over crosstalk or silence when there is one, or undefined for nobody.
function votes(
  frames: { from: number; to: number },
  levels: Map<Track, (frame: number) => number>,
  covered: (angle: Track, frame: number) => boolean,
  { gate, crosstalk, wide }: { gate: number; crosstalk: number; wide?: Track },
): (Track | undefined)[] {
  return Array.from({ length: frames.to - frames.from }, (_, i) => {
    const frame = frames.from + i;
    const shown = wide && covered(wide, frame) ? wide : undefined;
    const heard = [...levels]
      .filter(([angle]) => covered(angle, frame))
      .map(([angle, at]) => [angle, at(frame)] as const)
      .sort((a, b) => b[1] - a[1]);
    const [first, second] = heard;
    if (!first || first[1] < gate) return shown;
    if (shown && second && second[1] >= gate && second[1] * crosstalk >= first[1]) return shown;
    return first[0];
  });
}

type Run = { angle: Track; start: number; won: number };

// A challenger's run after one frame's vote: silence leaves it, the current angle ends it, and
// another angle's win counts toward it, starting a new run when it is not the challenger's. A run
// whose picture drops out starts over, so a backdated cut never lands in its gap.
function challenge(
  was: Run | undefined,
  angle: Track | undefined,
  current: Track,
  frame: number,
  covered: (angle: Track, frame: number) => boolean,
): Run | undefined {
  const run = was && covered(was.angle, frame) ? was : undefined;
  if (!angle) return run;
  if (angle === current) return undefined;
  const going = run?.angle === angle ? run : { angle, start: frame, won: 0 };
  return { ...going, won: going.won + 1 };
}

// The shots as `[start, angle]`: a challenger takes over once it has won `hold` frames without the
// current angle winning in between, backdated to its first win but never closer than `minShot` to
// the previous cut. Silent frames neither count nor break a run. A shot whose angle has no picture
// cuts at once to the voted angle, the first to talk or the first angle, whichever has picture, so
// the track has a hole only where every angle has one.
// ponytail: a frame is the whole window; a longer smoothing window if real lavs flicker per syllable.
function shots(
  frames: (Track | undefined)[],
  from: number,
  angles: Track[],
  covered: (angle: Track, frame: number) => boolean,
  { hold, minShot }: { hold: number; minShot: number },
): [number, Track][] {
  const opener = frames.find(Boolean);
  const cuts: [number, Track][] = [];
  let run: Run | undefined;
  frames.forEach((angle, i) => {
    const frame = from + i;
    const [last, current] = cuts.at(-1) ?? [from, undefined];
    if (!current || !covered(current, frame)) {
      const next = [angle, opener, ...angles].find((a) => a && covered(a, frame));
      if (next) cuts.push([frame, next]);
      return void (run = undefined);
    }
    run = challenge(run, angle, current, frame, covered);
    if (run && run.won >= hold && frame >= last + minShot) {
      cuts.push([Math.max(run.start, last + minShot), run.angle]);
      run = undefined;
    }
  });
  return cuts;
}

// Video-only copies of an angle's clips inside `[from, to)`, on `track`, with fresh identities so
// nothing links, captions or zoom generation treats them as the originals.
function copies(clips: Clip[], angle: Track, from: number, to: number, track: Track): Clip[] {
  const own = clips.filter((c) => c.track === angle);
  const cut = splitWhere(
    splitWhere(own, from, () => true),
    to,
    () => true,
  );
  return cut
    .filter((c) => c.start >= from && c.start + c.duration <= to)
    .map(({ linkId: _link, originId: _origin, ...c }) => ({
      ...c,
      id: crypto.randomUUID(),
      track,
    }));
}

/**
 * Plan a cut to the active speaker over a synced stringout: one new visual track above the angles
 * whose clips are copies of whichever angle's speaker is talking.
 * @param peaks each source's 1 ms peaks, by asset ID, as `Asset.peaks`
 * @throws {RangeError} When there is no angle, or an angle is not a visual track holding clips.
 */
export function planActiveSpeaker(input: {
  tracks: TrackDef[];
  clips: Clip[];
  peaks: Record<string, ArrayLike<number>>;
  options?: ActiveSpeakerOptions;
}): ActiveSpeakerPlan {
  const { tracks, clips, peaks, options = {} } = input;
  const visual = tracks.flatMap((t) => (t.kind === 'visual' ? [t] : []));
  const shown = clips.filter((c) => !c.hidden); // → only clips that play can vote, pair or be copied
  const angles =
    options.angles ??
    visual
      .filter((t) => !t.hidden && t.id !== options.replace && shown.some((c) => c.track === t.id))
      .map((t) => t.id);
  if (!angles.length) throw new RangeError('Cut to active speaker needs an angle with clips.');
  const empty = [...angles, ...(options.wide ? [options.wide] : [])].find(
    (a) => !visual.some((t) => t.id === a) || !shown.some((c) => c.track === a),
  );
  if (empty !== undefined)
    throw new RangeError(`Cut to active speaker needs a visual track with clips; ${empty} is not.`);
  const covered = (angle: Track, frame: number) =>
    shown.some((c) => c.track === angle && on(c, frame));
  const pairs = options.pairs ?? pairSpeakers(tracks, shown, angles);
  const held = shown.filter((c) => angles.includes(c.track));
  const range = options.range ?? {
    from: Math.min(...held.map((c) => c.start)),
    to: Math.max(...held.map((c) => c.start + c.duration)),
  };

  const levels = new Map(
    angles.flatMap((angle) => {
      const speaker = shown.filter((c) => c.track === pairs[angle]);
      return pairs[angle] ? [[angle, (f: number) => level(speaker, peaks, f)] as const] : [];
    }),
  );
  const gate = gainFactor(options.gateDb ?? -45);
  const crosstalk = gainFactor(options.crosstalkDb ?? 6);
  const frames = votes(range, levels, covered, { gate, crosstalk, wide: options.wide });
  const cuts = shots(frames, range.from, angles, covered, {
    hold: options.hold ?? 15,
    minShot: options.minShot ?? 60,
  });

  const replaced = visual.find((t) => t.id === options.replace);
  const role: VisualRole = visual.find((t) => t.id === angles[0])!.role;
  const count = visual.filter((t) => t.label.startsWith(LABEL)).length;
  const track: TrackDef = replaced ?? {
    id: `${role}-${crypto.randomUUID().slice(0, 8)}`,
    label: count ? `${LABEL} ${count + 1}` : LABEL,
    kind: 'visual',
    role,
  };
  const shot = cuts.flatMap(([start, angle], i) =>
    copies(shown, angle, start, cuts[i + 1]?.[0] ?? range.to, track.id),
  );
  const sources = [...angles, ...(options.wide ? [options.wide] : [])];
  return {
    track,
    clips: shot,
    hide: options.hideSources === false || options.range ? [] : [...new Set(sources)],
    pairs,
  };
}
