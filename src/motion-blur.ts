import type { Asset } from './media';
import { clampPan, type Bounds } from './framing';
import { cursorFrame } from './cursor-render';
import { stageSize, type Layout } from './stage';
import type { Clip, TrackDef } from './timeline-model';

/** The most sub-samples one frame is drawn from, so the work per frame has a ceiling. */
export const MAX_BLUR_SAMPLES = 8;

// How far something may travel across the shutter before another sub-sample is needed.
const PIXELS_PER_SAMPLE = 2;

/**
 * How long the shutter stays open for each kind of motion, as a fraction of one output frame:
 * 0 is sharp, 0.5 is the classic 180 degrees, 1 smears across the whole frame.
 */
export type BlurStrengths = { cursor: number; zoom: number; pan: number };

/**
 * One sub-sample of a frame: how far from the frame, in timeline frames, to evaluate each kind
 * of motion. Negative is earlier. Evaluate the camera's scale at `zoom` and its translation at
 * `pan`, and the cursor at `cursor`.
 */
export type BlurSample = { cursor: number; zoom: number; pan: number };

/** The camera `zoomCamera` and `framingAt` return: a scale, then a pan in percent of the mask. */
export type CameraView = { scale: number; x: number; y: number };

function checkStrength(kind: string, value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new RangeError(`The ${kind} blur strength must be a number from 0 to 1, got ${value}.`);
}

function sampleCount(displacementPx: number): number {
  if (!Number.isFinite(displacementPx) || displacementPx < 0)
    throw new RangeError(
      `Blur travel must be a finite, non-negative pixel count: ${displacementPx}.`,
    );
  return Math.min(MAX_BLUR_SAMPLES, Math.max(1, Math.ceil(displacementPx / PIXELS_PER_SAMPLE)));
}

// Where sub-sample `index` of `count` sits across a shutter centred on the frame. The numerator is
// an exact integer, so the offsets mirror each other exactly; `+ 0` turns -0 into 0.
function offsetAt(index: number, count: number, shutter: number): number {
  if (count === 1) return 0;
  return ((2 * index - (count - 1)) / (2 * (count - 1))) * shutter + 0;
}

/**
 * The sub-samples one frame is drawn from, evenly spread across a shutter centred on the frame.
 * Each kind has its own shutter, so a kind at strength 0 stays on the frame in every sample. A
 * frame where nothing is blurred, or nothing moves, is a single sample on the frame itself.
 * @param displacementPx the farthest, in output pixels, that any blurred element travels across
 *   the full shutter. It sets the sample count: one per two pixels, at most `MAX_BLUR_SAMPLES`.
 * @param frameStep timeline frames per output frame: 1 at the timeline's own rate, 0.5 for output
 *   at twice it, so the shutter keeps its share of the output frame.
 * @throws {RangeError} When a strength is outside 0 to 1, the travel is negative or not finite, or
 *   the frame step is not a positive number.
 */
export function blurSamples(
  strengths: BlurStrengths,
  displacementPx: number,
  frameStep = 1,
): BlurSample[] {
  for (const [kind, value] of Object.entries(strengths)) checkStrength(kind, value);
  if (!Number.isFinite(frameStep) || frameStep <= 0)
    throw new RangeError(`The frame step must be a positive number, got ${frameStep}.`);
  const travel = sampleCount(displacementPx);
  const count = Object.values(strengths).every((value) => value === 0) ? 1 : travel;
  return Array.from({ length: count }, (_, index) => ({
    cursor: offsetAt(index, count, strengths.cursor * frameStep),
    zoom: offsetAt(index, count, strengths.zoom * frameStep),
    pan: offsetAt(index, count, strengths.pan * frameStep),
  }));
}

/**
 * The camera for one sub-sample: its scale from the view at the sample's zoom offset, its
 * translation from the view at the pan offset, so zoom and pan blur independently. The pan was
 * clamped for the pan view's scale, so it is clamped again, with `framingAt`'s own clamp, for the
 * scale it now has; the source then still covers the panel in every sample.
 * @param bounds the source's pan limits, as `framingAt` uses them (the path's, else the whole mask)
 */
export function composeCamera(
  zoomView: CameraView,
  panView: CameraView,
  bounds: Bounds,
): CameraView {
  const { scale } = zoomView;
  return {
    scale,
    x: clampPan(panView.x, scale, bounds.left, bounds.right),
    y: clampPan(panView.y, scale, bounds.top, bounds.bottom),
  };
}

/**
 * The alpha to draw sub-sample `index` with, when each is drawn over the last: 1, 1/2, 1/3, ...
 * The finished frame is the plain average of every sub-sample. That holds when each whole, opaque
 * sub-sample is composited once at this alpha; it does not hold if the alpha is applied to each
 * layer inside a sub-sample, which would blend the layers with the backdrop at each step.
 * @throws {RangeError} When `index` is not a whole number from 0.
 */
export function accumulationAlpha(index: number): number {
  if (!Number.isInteger(index) || index < 0)
    throw new RangeError(`A sub-sample index must be a whole number from 0, got ${index}.`);
  return 1 / (index + 1);
}

/**
 * Where, in timeline frames from `frame`, to draw the cursor for the frame's blur: one offset per
 * sub-sample, the first the earliest. A frame with no blur, a still cursor or none at all is the
 * single offset 0, so it draws exactly as an unblurred frame does.
 * @param view.size the raster the frame is drawn at, which sets how far the cursor travels in pixels
 * @param view.frameStep timeline frames per output frame, as `blurSamples` takes it
 * @param view.cameraScale the camera's scale at the frame: the cursor travels that much farther on
 *   the output, and travel is counted there, after the camera
 */
export function cursorBlurOffsets(
  clips: Clip[],
  assets: Asset[],
  frame: number,
  layout: Layout,
  tracks: TrackDef[],
  { size = stageSize(layout), frameStep = 1, cameraScale = 1 } = {},
): number[] {
  const strength = layout.cursorBlur ?? 0;
  if (strength === 0) return [0];
  const half = (strength * frameStep) / 2;
  const [from, to] = [-half, half].map((offset) =>
    cursorFrame(clips, assets, frame + offset, layout, tracks, size),
  );
  // The hotspot is the cursor's point; its image rotates about it and does not move it.
  const travel =
    from && to
      ? cameraScale *
        Math.hypot(
          to.x + to.hotspotX - from.x - from.hotspotX,
          to.y + to.hotspotY - from.y - from.hotspotY,
        )
      : 0;
  return blurSamples({ cursor: strength, zoom: 0, pan: 0 }, travel, frameStep).map(
    ({ cursor }) => cursor,
  );
}
