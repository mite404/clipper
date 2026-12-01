/**
 * The part of a clip that retiming reads: where it sits on the timeline, where its source starts,
 * and how fast the source plays. `speed` is absent for 1, so every clip saved before retiming
 * existed is unchanged. Any clip type with these fields fits.
 *
 * `sourceEnd` is the source frame just past the last one the clip may show, kept apart from the
 * rounded `duration` so retiming never loses the true out point. It is absent while it equals
 * `offset + duration * speed`, which is every clip that was never rounded or cut back. Anything
 * that trims a clip must set or drop it. A split's left half drops it, its own cut being its end;
 * the right half keeps the whole's. Offsets, `sourceEnd` and `speed` are multiples of 1/600 and
 * can be fractional, so persistence must keep them fractional.
 */
export type Retimed = {
  start: number;
  duration: number;
  offset: number;
  speed?: number;
  sourceEnd?: number;
};

/** What `retimeClip` returns: the input's other fields, with a new length and optional fields. */
export type RetimeResult<T> = Omit<T, 'speed' | 'duration' | 'sourceEnd'> & {
  duration: number;
  speed?: number;
  sourceEnd?: number;
};

/** The slowest and fastest a clip may play, in source frames per timeline frame. */
export const SPEED_LIMITS = { min: 0.25, max: 4 };

/** The speeds the editor offers, in menu order; any speed inside `SPEED_LIMITS` is valid. */
export const SPEED_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4] as const;

/**
 * Speeds and source positions (`offset`, `sourceEnd`) are whole multiples of 1/600 of a source
 * frame. Every sum, cut and trim below is then integer arithmetic on that grid, so a clip cut in
 * pieces one frame at a time has exactly the offsets one direct cut gives, and no tolerance is
 * needed anywhere. 600 holds every speed written with up to two decimals, and thirds, sixths and
 * twelfths such as 7/6; it does not hold sevenths or ninths.
 */
export const SOURCE_GRID = 600;

/** Whether a number is the double nearest a whole number of 1/600ths, so it is exact on the grid. */
export const onSourceGrid = (value: number): boolean =>
  Number.isFinite(value) && Math.round(value * SOURCE_GRID) / SOURCE_GRID === value;

// A grid position as a whole number of 1/600ths.
const units = (value: number): number => Math.round(value * SOURCE_GRID);

/** A clip's speed: 1 when it has none. */
const clipSpeed = (clip: Pick<Retimed, 'speed'>): number => clip.speed ?? 1;

// The clip's out point in 1/600ths: its `sourceEnd`, else its length times its speed on.
const endUnits = (clip: Retimed): number =>
  clip.sourceEnd === undefined
    ? units(clip.offset) + clip.duration * units(clipSpeed(clip))
    : units(clip.sourceEnd);

/** The source frame just past the last one the clip may show: its out point, exactly. */
export const outPoint = (clip: Retimed): number => endUnits(clip) / SOURCE_GRID;

/**
 * The source position a clip plays at a timeline frame, fractional when the speed is. It is
 * `sourceFrame` from timeline-model at speed 1. It never passes `sourceEnd`, which is exclusive
 * and may be returned, so audio reads and geometry stay inside the cut however the duration was
 * rounded.
 *
 * It is a timeline-grid position, not a decoder timestamp: the pure helpers do not know the source
 * frame rate. The render unit must hold the last decoded picture by source presentation timestamp
 * once `sourceAt` reaches the end. The 30 fps and 60 fps decoder probes (last samples of [20,121)
 * at 2x must decode 240, 241, 241, 241 on 60 fps footage) become that unit's regressions.
 */
export function sourceAt(clip: Retimed, frame: number): number {
  // At 1x this is the legacy expression in its legacy order, so every query, whole or
  // fractional, is the same number it was before retiming existed.
  const at =
    clipSpeed(clip) === 1
      ? clip.offset + frame - clip.start
      : splitOffset(clip, frame - clip.start);
  return clip.sourceEnd === undefined ? at : Math.min(at, clip.sourceEnd);
}

/**
 * The timeline frame a source frame plays at, the inverse of `sourceAt`; fractional in between.
 * At another speed the division is of whole 1/600ths, so a half frame such as 14 / 1.12 is exactly
 * 12.5 and every tie rounds the same way; at 1x with a whole-frame offset it is the legacy expression.
 */
export function timelineAt(clip: Retimed, sourceFrame: number): number {
  const speed = clipSpeed(clip);
  // The legacy expression is exact only for a whole-frame offset, which is every pre-retime file.
  if (speed === 1 && Number.isInteger(clip.offset)) return clip.start + (sourceFrame - clip.offset);
  // A position on the grid is whole 1/600ths: `701 / 600 * 600` can come out just under 701, so it is
  // rounded; an off-grid one (a cursor or transcript time) keeps its exact value.
  const scaled = sourceFrame * SOURCE_GRID;
  return (
    clip.start +
    ((onSourceGrid(sourceFrame) ? Math.round(scaled) : scaled) - units(clip.offset)) / units(speed)
  );
}

/** How many source frames the clip uses: from its offset to its out point. */
export function sourceSpan(clip: Retimed): number {
  return (endUnits(clip) - units(clip.offset)) / SOURCE_GRID;
}

/**
 * The source offset of the right half when a clip is split `elapsed` timeline frames in, so both
 * halves still show the frames the whole did. One integer sum and one division, from the clip's
 * own grid offset, so it never depends on how the clip came to be.
 */
export function splitOffset(clip: Retimed, elapsed: number): number {
  return (units(clip.offset) + elapsed * units(clipSpeed(clip))) / SOURCE_GRID;
}

/**
 * The timeline frames inside which an edge of the clip can sit with all of its source in
 * `[0, sourceFrames]`: `head` is the first, where the source begins or just after, and `tail` the
 * last, where the source ends or just before. Exact: no frame whose source would pass either end.
 */
export function sourceWindow(clip: Retimed, sourceFrames: number): { head: number; tail: number } {
  const [from, rate] = [units(clip.offset), units(clipSpeed(clip))];
  return {
    head: clip.start - Math.floor(from / rate),
    tail: clip.start + Math.floor((sourceFrames * SOURCE_GRID - from) / rate),
  };
}

/**
 * Checks a speed is one a clip can play and returns it.
 * @throws {RangeError} When it is not a number inside `SPEED_LIMITS`, or not a multiple of 1/600.
 */
export function validateSpeed(speed: number): number {
  if (!onSourceGrid(speed) || speed < SPEED_LIMITS.min || speed > SPEED_LIMITS.max)
    throw new RangeError(
      `A clip speed must be a number from ${SPEED_LIMITS.min} to ${SPEED_LIMITS.max} in steps of 1/${SOURCE_GRID}, got ${speed}.`,
    );
  return speed;
}

/**
 * The clip at another speed over the same source range: the offset stays, and the length becomes
 * the source span divided by the speed, rounded to whole frames and at least one. The true source
 * out point is kept in `sourceEnd` whenever rounding makes it differ from length times speed, so a
 * round trip through any speeds back to 1x returns the original clip. Speed 1 drops the field.
 * Other fields are kept; the input is not touched.
 *
 * `maxFrames` is the room the clip has before the next clip on its track, unlimited when absent.
 * A slowdown that would run past it grows only that far: the speed and the source in point are
 * kept, and the out point is cut back, so the source used is the length times the speed. A
 * speed-up shortens the clip, and nothing else moves.
 * @param maxFrames a whole number of at least 1, or `Infinity`
 * @throws {RangeError} When the speed is not a valid one, or `maxFrames` is not a whole
 * number of at least 1.
 */
export function retimeClip<T extends Retimed>(
  clip: T,
  speed: number,
  maxFrames = Infinity,
): RetimeResult<T> {
  validateSpeed(speed);
  if (maxFrames !== Infinity && !(Number.isInteger(maxFrames) && maxFrames >= 1))
    throw new RangeError(
      `The room for a retimed clip must be a whole number of frames, got ${maxFrames}.`,
    );
  const { speed: _speed, sourceEnd: _end, duration: _length, ...rest } = clip;
  const [from, rate] = [units(clip.offset), units(speed)];
  const wanted = Math.max(1, Math.floor((2 * (endUnits(clip) - from) + rate) / (2 * rate))); // rounds half up
  const duration = Math.min(maxFrames, wanted);
  const natural = from + duration * rate;
  const end = duration < wanted ? natural : endUnits(clip);
  return {
    ...rest,
    duration,
    ...(speed !== 1 && { speed }),
    ...(end !== natural && { sourceEnd: end / SOURCE_GRID }),
  };
}
