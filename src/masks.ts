import { cameraTransform, type Rect } from './stage';
import { FPS, MAX_FRAMES } from './timeline-model';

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
 * Smallest mask: whole frames and fractions of the panel; nothing a viewer could not see.
 * `minFrames` is the shortest mask a person makes; a saved range or teaser can cut one shorter,
 * down to a single frame, and that still loads. Strength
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

/**
 * A new mask at the playhead: a solid, fully covering box in the middle of the panel, three seconds
 * long or up to the end of the timeline, never shorter than the minimum.
 * @param timelineFrames the timeline's length in frames
 */
export function newMask(frame: number, timelineFrames: number, id: string): Mask {
  const start = clamp(frame, 0, Math.max(0, timelineFrames - MASK_LIMITS.minFrames));
  const duration = clamp(timelineFrames - start, MASK_LIMITS.minFrames, 3 * FPS);
  return {
    id,
    kind: 'solid',
    start,
    duration,
    x: 0.35,
    y: 0.4,
    width: 0.3,
    height: 0.2,
    opacity: 1,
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
  if (!Number.isInteger(mask.duration) || mask.duration < 1)
    fail('duration', 'a whole number of frames from 1');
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

// The canvas pixels a local rect covers, through `m`.
function deviceRect(m: DOMMatrix, rect: Box): Box {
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

// The x span of the panel's rounded outline at height `y`, half a pixel clear of a rounded
// corner (the clip's arc anti-aliasing reaches just inside the true arc), or none.
function span(outline: Box & { r: number }, y: number): [number, number] | undefined {
  const { x: left, y: top, width, height, r } = outline;
  if (y < top || y > top + height) return undefined;
  const dy = Math.max(0, top + r - y, y - (top + height - r)); // → depth into a corner's band
  const clear = Math.max(0, r - 0.5);
  if (dy > clear) return undefined;
  const cut = dy === 0 ? 0 : r - Math.sqrt(clear * clear - dy * dy);
  return [left + cut, left + width - cut];
}

// The pixel nearest (x, y) well inside the outline: 2 px in, so its corners, at most 1.42 px
// away, are clear of the arc by more than the half pixel `span` asks.
function nearestCovered(outline: Box & { r: number }, x: number, y: number) {
  const inset = 2;
  const [left, top] = [outline.x + inset, outline.y + inset];
  const [right, bottom] = [outline.x + outline.width - inset, outline.y + outline.height - inset];
  const r = Math.max(0, outline.r - inset);
  let [px, py] = [clamp(x, left, right), clamp(y, top, bottom)];
  const [cx, cy] = [clamp(px, left + r, right - r), clamp(py, top + r, bottom - r)];
  const length = Math.hypot(px - cx, py - cy);
  if (length > r) [px, py] = [cx + ((px - cx) * r) / length, cy + ((py - cy) * r) / length];
  return { x: Math.floor(px), y: Math.floor(py) };
}

// The canvas under `want` as the panel shows it now, with every pixel the panel's outline does
// not fully cover (outside it, or on its anti-aliased edge) copied from the nearest pixel it does.
// So no colour comes from the backdrop or from coverage too thin to carry one.
// ponytail: a JS pass over the sampled box, about 90 ms for a full-panel blur on a 1280 stage;
// move it to a shader if large masks make export slow.
function panelPixels(context: Context, clip: PanelClip, panel: Box, want: Box) {
  const device = deviceRect(clip.transform, panel);
  const r = clip.radius * Math.hypot(clip.transform.a, clip.transform.b);
  const outline = { ...device, r: Math.min(r, device.width / 2, device.height / 2) };
  const [x, y] = [Math.floor(want.x), Math.floor(want.y)];
  const [width, height] = [Math.ceil(want.x + want.width) - x, Math.ceil(want.y + want.height) - y];
  // Covered pixels are on the canvas, and a clamp moves under the radius past the wanted box.
  const grow = Math.ceil(outline.r) + 2;
  const [rx, ry] = [Math.max(0, x - grow), Math.max(0, y - grow)];
  const readWidth = Math.min(context.canvas.width, x + width + grow) - rx;
  const readHeight = Math.min(context.canvas.height, y + height + grow) - ry;
  const read = new Uint32Array(context.getImageData(rx, ry, readWidth, readHeight).data.buffer);
  const out = new ImageData(width, height);
  const pixels = new Uint32Array(out.data.buffer); // → one RGBA pixel a word, opaque as read
  for (let j = 0; j < height; j++) {
    const [above, below] = [span(outline, y + j), span(outline, y + j + 1)];
    const from = above && below ? Math.ceil(Math.max(above[0], below[0])) : Infinity;
    const to = above && below ? Math.floor(Math.min(above[1], below[1])) - 1 : -Infinity;
    for (let i = 0; i < width; i++) {
      const px = x + i;
      if (px >= from && px <= to) {
        pixels[j * width + i] = read[(y + j - ry) * readWidth + (px - rx)];
        continue;
      }
      const near = nearestCovered(outline, px + 0.5, y + j + 0.5);
      pixels[j * width + i] = read[(near.y - ry) * readWidth + (near.x - rx)];
    }
  }
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d')!.putImageData(out, 0, 0);
  return { canvas, x, y };
}

type Sampler = { context: Context; clip: PanelClip; panel: Box };

// Redraw the canvas under `rect` through a filter or a resample, clipped to `rect`.
function repaint(context: Context, rect: Box, draw: (device: Box, scale: number) => void) {
  const scale = Math.hypot(context.getTransform().a, context.getTransform().b); // → px per unit
  const device = deviceRect(context.getTransform(), rect);
  context.save();
  context.beginPath();
  context.rect(rect.x, rect.y, rect.width, rect.height);
  context.clip();
  context.setTransform(1, 0, 0, 1, 0, 0);
  draw(device, scale);
  context.restore();
}

// The panel under `rect` blurred by `radius` local units. The source reaches three radii past the
// rect, so the edge blurs with the panel around it.
function paintBlur({ context, clip, panel }: Sampler, rect: Box, radius: number) {
  repaint(context, rect, (device, scale) => {
    const pad = 3 * radius * scale;
    const area = { ...device, x: device.x - pad, y: device.y - pad };
    const source = panelPixels(context, clip, panel, {
      ...area,
      width: device.width + 2 * pad,
      height: device.height + 2 * pad,
    });
    context.filter = `blur(${radius * scale}px)`;
    context.drawImage(source.canvas, source.x, source.y);
  });
}

// The panel under `rect` as blocks `block` local units wide, from the rect's corner.
function paintMosaic({ context, clip, panel }: Sampler, rect: Box, block: number) {
  repaint(context, rect, (device, scale) => {
    const edge = Math.max(1, block * scale);
    const [columns, rows] = [device.width, device.height].map((n) =>
      Math.max(1, Math.ceil(n / edge)),
    );
    // The source the blocks cover, which may reach just past the rect: the clip trims the rest.
    const [width, height] = [columns * edge, rows * edge];
    const source = panelPixels(context, clip, panel, { x: device.x, y: device.y, width, height });
    const small = new OffscreenCanvas(columns, rows);
    const paint = small.getContext('2d')!;
    paint.imageSmoothingQuality = 'high'; // → each block averages its pixels, not one sample
    const [sx, sy] = [device.x - source.x, device.y - source.y];
    paint.drawImage(source.canvas, sx, sy, width, height, 0, 0, columns, rows);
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
  // Each sampling mask reads the panel as the masks before it left it.
  const sampler = { context, clip, panel };
  for (const mask of masks) {
    const rect = rectOf(mask);
    if (mask.kind === 'blur') paintBlur(sampler, rect, mask.strength * panel.width);
    if (mask.kind === 'pixelate') paintMosaic(sampler, rect, mask.strength * panel.width);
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
