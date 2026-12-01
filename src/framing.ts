import type { Asset } from './media';
import type { CursorTrack } from './cursor';
import { clipRect, cropPosition, maskRect, type Layout, type Rect } from './stage';
import { cursorSpans } from './cursor-render';
import { outPoint, timelineAt } from './retime';
import {
  covers,
  FPS,
  sourceFrame,
  zoomCamera,
  type Clip,
  type TrackDef,
  type Zoom,
} from './timeline-model';

type Point = { timeMs: number; x: number; y: number; targetX: number; targetY: number };
type Path = {
  start: number;
  duration: number;
  scale: number;
  halfLife: number;
  bounds: { left: number; right: number; top: number; bottom: number };
  points: Point[];
};

function position(point: Point, timeMs: number, halfLife: number) {
  const decay = 2 ** (-(timeMs - point.timeMs) / halfLife);
  return {
    x: point.targetX + (point.x - point.targetX) * decay,
    y: point.targetY + (point.y - point.targetY) * decay,
  };
}

// Pan limits that keep a source's cover rect over its whole mask, in percent of the mask.
/** Pan limits that keep a source over its mask, in percent of the mask: its edges inside it. */
export type Bounds = Path['bounds'];
const MASK_BOUNDS: Bounds = { left: 0, right: 100, top: 0, bottom: 100 };

// Sparse follow targets from a clip's telemetry over timeline frames [start, end), held still
// inside a dead zone and kept where the zoomed view stays within the source's bounds.
function followPoints(
  zoom: Zoom,
  clip: Clip,
  frames: { start: number; end: number; halfLife: number },
  view: { mask: Rect; cover: Rect; bounds: Bounds },
  cursor: CursorTrack,
  carry?: Point,
): Point[] {
  const { start, end, halfLife } = frames;
  const { mask, cover, bounds } = view;
  const points: Point[] = [
    carry ?? {
      timeMs: (start * 1000) / FPS,
      x: zoom.x,
      y: zoom.y,
      targetX: zoom.x,
      targetY: zoom.y,
    },
  ];
  const fromMs = (sourceFrame(clip, start) * 1000) / FPS - cursor.offsetMs;
  const toMs = (sourceFrame(clip, end) * 1000) / FPS - cursor.offsetMs;
  for (const sample of cursor.recording.samples) {
    if (sample.timeMs < fromMs || sample.timeMs >= toMs || sample.visible === false) continue;
    const x = Math.max(
      bounds.left + 50 / zoom.scale,
      Math.min(
        bounds.right - 50 / zoom.scale,
        ((cover.x + sample.cx * cover.width) / mask.width) * 100,
      ),
    );
    const y = Math.max(
      bounds.top + 50 / zoom.scale,
      Math.min(
        bounds.bottom - 50 / zoom.scale,
        ((cover.y + sample.cy * cover.height) / mask.height) * 100,
      ),
    );
    const previous = points[points.length - 1];
    if (
      Math.abs(x - previous.targetX) <= 10 / zoom.scale &&
      Math.abs(y - previous.targetY) <= 10 / zoom.scale
    )
      continue;
    // The timeline time this source sample plays at; at 1x the clip's own origin, as ever.
    const sourceMs = sample.timeMs + cursor.offsetMs;
    const timeMs =
      clip.speed === undefined
        ? ((clip.start - clip.offset) * 1000) / FPS + sourceMs
        : (timelineAt(clip, (sourceMs * FPS) / 1000) * 1000) / FPS;
    points.push({ timeMs, ...position(previous, timeMs, halfLife), targetX: x, targetY: y });
  }
  return points;
}

// `span` is the run of frames `clip` owns the cursor for; the path never leaves it. Every path
// carries its source's bounds; only a following zoom over telemetry also gets follow points.
function pathFor(
  zoom: Zoom,
  clip: Clip,
  span: { start: number; duration: number },
  asset: Asset,
  layout: Layout,
  cursor: CursorTrack | undefined,
  carry?: (frame: number) => Point | undefined,
): Path {
  const start = Math.max(zoom.start, span.start);
  const end = Math.min(zoom.start + zoom.duration, span.start + span.duration);
  // Engineering defaults: 100/300 ms half-lives and a 20% viewport-half-width dead zone.
  const halfLife = zoom.follow === 'smooth' ? 300 : 100;
  const mask = maskRect('screen', layout);
  const cover = clipRect(mask, asset, cropPosition('screen', layout), clip);
  const bounds = {
    left: (cover.x / mask.width) * 100,
    right: ((cover.x + cover.width) / mask.width) * 100,
    top: (cover.y / mask.height) * 100,
    bottom: ((cover.y + cover.height) / mask.height) * 100,
  };
  const points = cursor
    ? followPoints(
        zoom,
        clip,
        { start, end, halfLife },
        { mask, cover, bounds },
        cursor,
        carry?.(start),
      )
    : [];
  return { start, duration: end - start, scale: zoom.scale, halfLife, bounds, points };
}

/** Prepare camera paths once per edit over the clip that owns the cursor, never across source
 * cuts: each keeps the zoom inside that clip's source, and a follow zoom also tracks its cursor.
 * Cursor visibility preferences do not hide recorded activity.
 */
export function prepareFraming(
  zooms: Zoom[],
  clips: Clip[],
  assets: Asset[],
  layout: Layout,
  tracks: TrackDef[],
): Path[] {
  // In timeline order, so a path can hand over to the one built before it whatever the array order.
  const spans = cursorSpans(clips, assets, tracks).sort((a, b) => a.start - b.start); // → owned frame runs
  return zooms.flatMap((zoom) => {
    const built: { path: Path; clip: Clip }[] = [];
    for (const span of spans) {
      if (span.start >= zoom.start + zoom.duration || span.start + span.duration <= zoom.start)
        continue;
      const asset = assets.find((item) => item.id === span.clip.assetId);
      if (!asset) continue;
      const cursor = zoom.follow ? asset.cursor : undefined; // → telemetry to follow, if any
      // A path that ends where this one starts on the same view of the same footage, such as the
      // other half of a split, hands over its position and target; a true cut starts again.
      const first = Math.max(zoom.start, span.start);
      const before = built.find(
        ({ path, clip }) => path.start + path.duration === first && continues(clip, span.clip),
      );
      const carry = before && ((frame: number) => carried(before.path, frame));
      const path = pathFor(zoom, span.clip, span, asset, layout, cursor, carry);
      built.push({ path, clip: span.clip });
    }
    return built.map(({ path }) => path);
  });
}

// Whether `next` plays on from where `before` stops: the same source on one lane, in the same
// view, with no jump in the footage. A speed change at the join is still a continuation.
const continues = (before: Clip, next: Clip): boolean =>
  before.assetId === next.assetId &&
  before.track === next.track &&
  before.fit === next.fit &&
  before.scale === next.scale &&
  before.start + before.duration === next.start &&
  outPoint(before) === next.offset;

// Where a path's follow stands at a frame: its decayed position and the target it is heading for.
function carried(path: Path, frame: number): Point | undefined {
  const last = path.points.at(-1);
  if (!last) return undefined;
  const timeMs = (frame * 1000) / FPS;
  return {
    timeMs,
    ...position(last, timeMs, path.halfLife),
    targetX: last.targetX,
    targetY: last.targetY,
  };
}

// The followed focus, in percent of the mask, at a frame inside a path with follow points.
function followFocus(path: Path, frame: number) {
  const timeMs = (frame * 1000) / FPS;
  let low = 0,
    high = path.points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (path.points[middle].timeMs <= timeMs) low = middle + 1;
    else high = middle;
  }
  return position(path.points[Math.max(0, low - 1)], timeMs, path.halfLife);
}

/**
 * A pan in percent of the mask, held where the source spanning `low` to `high` percent of it still
 * covers the mask at `scale`. A source smaller than its mask on an axis leaves no room to pan
 * there, so it stays centred.
 */
export function clampPan(pan: number, scale: number, low: number, high: number): number {
  const [min, max] = [50 * (1 + scale) - high * scale, 50 * (scale - 1) - low * scale];
  return min > max ? (min + max) / 2 : Math.max(min, Math.min(max, pan));
}

/** Evaluate the same prepared path for playback, arbitrary seeks and encoded frames. The pan
 * stops where the source's edge meets the mask's, so a zoom never reveals empty mask.
 */
export function framingAt(
  zooms: Zoom[],
  paths: Path[],
  frame: number,
): ReturnType<typeof zoomCamera> {
  const camera = zoomCamera(zooms, frame);
  const path = paths.find((item) => covers(item, frame));
  if (camera.scale === 1) return camera;
  const scale = camera.scale;
  const bounds = path?.bounds ?? MASK_BOUNDS;
  const focus = path?.points.length ? followFocus(path, frame) : undefined;
  const weight = path ? (scale - 1) / (path.scale - 1) : 1;
  return {
    scale,
    x: clampPan(
      focus ? (50 - focus.x) * scale * weight : camera.x,
      scale,
      bounds.left,
      bounds.right,
    ),
    y: clampPan(
      focus ? (50 - focus.y) * scale * weight : camera.y,
      scale,
      bounds.top,
      bounds.bottom,
    ),
  };
}
