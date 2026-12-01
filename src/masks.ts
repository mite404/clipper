import { cameraTransform, type Rect } from './stage';
import { MAX_FRAMES } from './timeline-model';

/**
 * What a mask does to the screen panel: `solid` paints over the region, `spotlight` dims everything
 * outside it, `blur` blurs the region and `pixelate` turns it into coarse blocks (a mosaic).
 */
const MASK_KINDS = ['solid', 'spotlight', 'blur', 'pixelate'] as const;
const STRENGTH_KINDS = ['blur', 'pixelate'] as const;

type MaskBase = {
  id: string;
  /** First frame it shows on. */
  start: number;
  /** Frames it shows for; it is gone from frame `start + duration`. */
  duration: number;
  /** Left edge, 0 to 1 of the panel width. */
  x: number;
  /** Top edge, 0 to 1 of the panel height. */
  y: number;
  /** 0 to 1 of the panel width. */
  width: number;
  /** 0 to 1 of the panel height. */
  height: number;
};

/**
 * A timed region of the screen panel. It lives on the timeline like a zoom (frames, not source
 * time) and, unlike zooms, may overlap others. The rect is in fractions of the panel at camera
 * scale 1, anchored to the screen panel after crop; it follows zoom and pan with the content it
 * covers. Screen panel only.
 *
 * `solid` and `spotlight` have an `opacity`: how strongly the fill or the dimming shows. `blur` and
 * `pixelate` are always fully applied, so they have no opacity and take a `strength` instead.
 */
export type Mask = MaskBase &
  (
    | {
        kind: 'solid' | 'spotlight';
        /** 0 to 1: how strongly the solid fill or the dimming shows. */
        opacity: number;
        strength?: undefined;
      }
    | {
        kind: 'blur' | 'pixelate';
        /**
         * How hard the video underneath is to read, as a fraction of the screen panel's width at
         * camera scale 1, so it does not depend on the export size. For `blur` it is the blur
         * radius, for `pixelate` the edge of one block; see {@link maskStrengthPx}.
         */
        strength: number;
        opacity?: undefined;
      }
  );

/**
 * Smallest mask: whole frames and fractions of the panel; nothing a viewer could not see. Strength
 * runs from half a percent of the panel width, a light softening, to a tenth of it, a heavy one.
 * That is a visual range, not a privacy guarantee: large text can stay recognizable at the maximum
 * and a small label can stay readable at the minimum. Use `solid` at opacity 1 to fully cover the
 * region in rendered output.
 */
export const MASK_LIMITS = {
  minFrames: 6,
  minSize: 0.02,
  minOpacity: 0.05,
  minStrength: 0.005,
  maxStrength: 0.1,
};

const EPSILON = 1e-9; // → slack for fractions that sum to 1 in floating point

/** The masks showing on `frame`: start included, `start + duration` excluded, in list order. */
export function activeMasks(masks: readonly Mask[], frame: number): Mask[] {
  return masks.filter((mask) => frame >= mask.start && frame < mask.start + mask.duration);
}

/**
 * The mask's rect in stage pixels, moved and scaled as the zoom camera moves the panel's content.
 * @param panel the screen panel's rect on the stage (`maskRect('screen', layout)`)
 * @param camera the zoom camera at the frame; omit for a still panel
 */
export function maskOnStage(
  mask: Rect,
  panel: Rect,
  camera?: Parameters<typeof cameraTransform>[1],
): Rect {
  const view = cameraTransform(panel, camera); // → panel-local to stage affine
  return {
    x: mask.x * panel.width * view.scale + view.x,
    y: mask.y * panel.height * view.scale + view.y,
    width: mask.width * panel.width * view.scale,
    height: mask.height * panel.height * view.scale,
  };
}

/**
 * The blur radius, or the pixelate block edge, for a blur or pixelate mask: its strength times the
 * panel's width, times the zoom scale once, since a zoom magnifies the content the mask hides. The
 * result is in the units of the `panel` you pass in (stage pixels for a stage rect, render pixels
 * for a render rect). Undefined for `solid` and `spotlight`.
 */
export function maskStrengthPx(
  mask: Mask,
  panel: Rect,
  camera?: Parameters<typeof cameraTransform>[1],
): number | undefined {
  if (mask.strength === undefined) return undefined;
  return mask.strength * panel.width * (camera?.scale ?? 1);
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** A copy of `rect` that is at least the minimum size and sits wholly inside the panel. */
export function clampMaskRect<T extends Rect>(rect: T): T {
  const width = clamp(rect.width, MASK_LIMITS.minSize, 1);
  const height = clamp(rect.height, MASK_LIMITS.minSize, 1);
  return {
    ...rect,
    width,
    height,
    x: clamp(rect.x, 0, 1 - width),
    y: clamp(rect.y, 0, 1 - height),
  };
}

const fail = (field: string, rule: string): never => {
  throw new RangeError(`mask.${field} must be ${rule}.`);
};

const between = (value: number, low: number, high: number, field: string) => {
  if (!Number.isFinite(value) || value < low || value > high)
    fail(field, `a number from ${low} to ${high}`);
};

/**
 * Checks a mask is one the renderer can draw faithfully and returns it unchanged.
 * @throws {RangeError} Naming the first bad field: an empty id, an unknown kind, a start or
 * duration that is not whole frames, a mask past 24 hours, or a rect, opacity or size outside
 * its limits.
 */
export function validateMask(mask: Mask): Mask {
  if (!mask.id) fail('id', 'a non-empty string');
  if (!(MASK_KINDS as readonly string[]).includes(mask.kind))
    fail('kind', `one of ${MASK_KINDS.join(', ')}`);
  if (!Number.isInteger(mask.start) || mask.start < 0) fail('start', 'a whole frame from 0');
  if (!Number.isInteger(mask.duration) || mask.duration < MASK_LIMITS.minFrames)
    fail('duration', `a whole number of at least ${MASK_LIMITS.minFrames} frames`);
  if (mask.start + mask.duration > MAX_FRAMES) fail('start', 'inside the 24 hours of timeline');
  between(mask.x, 0, 1, 'x');
  between(mask.y, 0, 1, 'y');
  between(mask.width, MASK_LIMITS.minSize, 1, 'width');
  between(mask.height, MASK_LIMITS.minSize, 1, 'height');
  if (mask.x + mask.width > 1 + EPSILON || mask.y + mask.height > 1 + EPSILON)
    fail('rect', 'inside the panel');
  if ((STRENGTH_KINDS as readonly string[]).includes(mask.kind)) {
    if (mask.opacity !== undefined) fail('opacity', 'absent for blur and pixelate');
    between(mask.strength as number, MASK_LIMITS.minStrength, MASK_LIMITS.maxStrength, 'strength');
  } else {
    if (mask.strength !== undefined) fail('strength', 'absent for solid and spotlight');
    between(mask.opacity as number, MASK_LIMITS.minOpacity, 1, 'opacity');
  }
  return mask;
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Box = { x: number; y: number; width: number; height: number };

// The canvas pixels a local rect covers, through the context's current transform.
function deviceRect(context: Context, rect: Box): Box {
  const m = context.getTransform();
  const corners = [
    m.transformPoint({ x: rect.x, y: rect.y }),
    m.transformPoint({ x: rect.x + rect.width, y: rect.y + rect.height }),
  ];
  const [x0, x1] = [Math.min(corners[0].x, corners[1].x), Math.max(corners[0].x, corners[1].x)];
  const [y0, y1] = [Math.min(corners[0].y, corners[1].y), Math.max(corners[0].y, corners[1].y)];
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The screen panel's outline: its rounded corner radius and the stage-to-canvas transform. */
export type PanelClip = { radius: number; transform: DOMMatrix };

// One canvas-sized scratch, reused every frame: export allocates it once, not per frame.
let scratch: OffscreenCanvas | undefined;

// The panel's pixels alone, transparent outside its rounded outline, at their canvas position.
function panelPixels(context: Context, panel: Box, clip: PanelClip) {
  const { width, height } = context.canvas;
  scratch ??= new OffscreenCanvas(width, height);
  [scratch.width, scratch.height] = [width, height]; // → also clears it and resets its state
  const paint = scratch.getContext('2d')!;
  paint.setTransform(clip.transform);
  // Inset 1.5 canvas px: the outline's anti-aliased edge pixels hold some backdrop.
  const inset = 1.5 / Math.hypot(clip.transform.a, clip.transform.b);
  paint.beginPath();
  paint.roundRect(
    panel.x + inset,
    panel.y + inset,
    panel.width - 2 * inset,
    panel.height - 2 * inset,
    Math.max(0, clip.radius - inset),
  );
  paint.fill();
  paint.setTransform(1, 0, 0, 1, 0, 0);
  paint.globalCompositeOperation = 'source-in';
  paint.drawImage(context.canvas, 0, 0);
  return scratch;
}

// Make every pixel opaque. Canvas pixels read back un-premultiplied, so a sample that mixed panel
// with transparency keeps the panel's colour alone: the average over panel pixels only.
function opaque(canvas: OffscreenCanvas) {
  const paint = canvas.getContext('2d')!;
  const image = paint.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  paint.putImageData(image, 0, 0);
}

// Redraw `source` under `rect` through a filter or a resample, clipped to `rect`.
function repaint(context: Context, rect: Box, draw: (device: Box, scale: number) => void) {
  const scale = Math.hypot(context.getTransform().a, context.getTransform().b); // → px per unit
  const device = deviceRect(context, rect);
  context.save();
  context.beginPath();
  context.rect(rect.x, rect.y, rect.width, rect.height);
  context.clip();
  context.setTransform(1, 0, 0, 1, 0, 0);
  draw(device, scale);
  context.restore();
}

// The panel under `rect` blurred by `radius` local units, from the rect's device box.
function paintBlur(context: Context, source: OffscreenCanvas, rect: Box, radius: number) {
  repaint(context, rect, (device, scale) => {
    const [x, y] = [Math.floor(device.x), Math.floor(device.y)];
    const width = Math.ceil(device.x + device.width) - x;
    const height = Math.ceil(device.y + device.height) - y;
    if (width <= 0 || height <= 0) return;
    const blurred = new OffscreenCanvas(width, height);
    const paint = blurred.getContext('2d')!;
    paint.filter = `blur(${radius * scale}px)`;
    paint.drawImage(source, -x, -y);
    opaque(blurred);
    context.drawImage(blurred, x, y);
  });
}

// The panel under `rect` as blocks `block` local units wide, from the rect's corner.
function paintMosaic(context: Context, source: OffscreenCanvas, rect: Box, block: number) {
  repaint(context, rect, (device, scale) => {
    const edge = Math.max(1, block * scale);
    const [columns, rows] = [device.width, device.height].map((n) =>
      Math.max(1, Math.ceil(n / edge)),
    );
    const small = new OffscreenCanvas(columns, rows);
    const paint = small.getContext('2d')!;
    paint.imageSmoothingQuality = 'high'; // → each block averages its pixels, not one sample
    // The source the blocks cover, which may reach just past the rect: the clip trims the rest.
    const [width, height] = [columns * edge, rows * edge];
    paint.drawImage(source, device.x, device.y, width, height, 0, 0, columns, rows);
    opaque(small);
    context.imageSmoothingEnabled = false;
    context.drawImage(small, 0, 0, columns, rows, device.x, device.y, width, height);
  });
}

// Everything in the panel outside every spotlight, dimmed once at the strongest opacity among
// them. The outside is cut into cells on every spotlight edge and filled as one path, so it has no
// seams and an overlap of two spotlights stays clear.
// ponytail: cells grow with the square of the spotlight count; fine for a handful per frame.
function dimOutside(context: Context, rects: Box[], panel: Box, opacity: number) {
  const cuts = (start: 'x' | 'y', size: 'width' | 'height') =>
    [...new Set([0, panel[size], ...rects.flatMap((r) => [r[start], r[start] + r[size]])])].sort(
      (a, b) => a - b,
    );
  const [xs, ys] = [cuts('x', 'width'), cuts('y', 'height')];
  const lit = (x: number, y: number) =>
    rects.some((r) => x > r.x && x < r.x + r.width && y > r.y && y < r.y + r.height);
  context.beginPath();
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++)
      if (!lit((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2))
        context.rect(xs[i], ys[j], xs[i + 1] - xs[i], ys[j + 1] - ys[j]);
  context.fillStyle = `rgba(0, 0, 0, ${opacity})`;
  context.fill();
}

/**
 * Paint the active masks over the screen panel. The context must be in the panel's local pixels at
 * camera scale 1, with the camera already applied and the panel already clipped, as `drawFrame`
 * sets it up; so masks follow zoom and pan, and a blur or mosaic strength scales with the zoom once.
 * Blur, mosaic and solid paint in list order; the spotlights' dimming goes over all of them.
 * Blur and mosaic sample the panel alone, so nothing around it or behind its corners bleeds in.
 * @param panel the panel's stage rect; its size is also its size in those local pixels
 * @param clip the panel's outline on the canvas
 */
export function paintMasks(
  context: Context,
  masks: readonly Mask[],
  panel: Box,
  clip: PanelClip,
): void {
  const rectOf = (mask: Mask): Box => ({
    x: mask.x * panel.width,
    y: mask.y * panel.height,
    width: mask.width * panel.width,
    height: mask.height * panel.height,
  });
  const spotlights = masks.filter((mask) => mask.kind === 'spotlight');
  let source: OffscreenCanvas | undefined; // → read once, after the layers, before any mask
  const sample = () => (source ??= panelPixels(context, panel, clip));
  for (const mask of masks) {
    const rect = rectOf(mask);
    if (mask.kind === 'blur') paintBlur(context, sample(), rect, mask.strength * panel.width);
    if (mask.kind === 'pixelate') paintMosaic(context, sample(), rect, mask.strength * panel.width);
    if (mask.kind !== 'solid') continue;
    context.fillStyle = `rgba(0, 0, 0, ${mask.opacity})`;
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
  }
  if (!spotlights.length) return;
  const opacity = Math.max(...spotlights.map((mask) => mask.opacity!));
  dimOutside(
    context,
    spotlights.map(rectOf),
    { x: 0, y: 0, width: panel.width, height: panel.height },
    opacity,
  );
}
