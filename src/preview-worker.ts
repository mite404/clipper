// CLIP-52: the preview picture, drawn off the main thread on an OffscreenCanvas by the painters
// export uses, so the main thread never composites layers. Main posts each clip's newest picture
// (a VideoFrame per presented video frame, an ImageBitmap per still) and the edit state per
// rendered frame; this draws at most once per worker animation frame, and only after a change.
import { drawFrame, type Layer } from './export';
import type { CursorFrame } from './cursor-render';
import type { Mask } from './masks';
import { stageSize, type Layout } from './stage';
import { loadCaptionFont, paintCaptions } from './subtitle-paint';
import type { Captions } from './subtitle-style';
import type { TrackDef } from './timeline-model';

type Picture = VideoFrame | ImageBitmap;
/** One covering clip: which picture to draw, on which track, sized as export sizes it. */
export type PreviewLayer = Omit<Layer, 'image'> & { clip: string };
/** Everything a frame needs besides the pictures, posted by the main thread on each render. */
export type PreviewState = {
  layout: Layout;
  tracks: TrackDef[];
  camera: { scale: number; x: number; y: number };
  layers: PreviewLayer[];
  /** The masks active on the frame. */
  masks: Mask[];
  /** The cursor's blur ghosts, each painted at 1/n alpha; one sharp cursor, or none. */
  cursors: CursorFrame[];
  captions?: Captions;
  frame: number;
  /** The picture keys of the mounted media elements: pictures of any other key are closed. */
  mounted: string[];
  /** The backing size: the output divided by the preview quality. */
  width: number;
  height: number;
};
export type PreviewMessage =
  | { canvas: OffscreenCanvas }
  | { clip: string; picture: Picture }
  | { cursors: [string, ImageBitmap][] }
  | { state: PreviewState }
  | { stats: true };

// The caption face, as styles.css declares it; a worker sees none of the page's @font-face rules.
// ponytail: the ranges are copied from styles.css; share one list if the font set changes.
const FACES = [
  [
    'public-sans-latin-ext',
    'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF',
  ],
  [
    'public-sans-latin',
    'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  ],
];
// The DOM lib types `self` as a Window; in a worker it carries the worker's own FontFaceSet.
const fonts = (self as unknown as { fonts: FontFaceSet }).fonts;
for (const [file, unicodeRange] of FACES)
  fonts.add(
    new FontFace('Public Sans', `url(/fonts/${file}.woff2)`, { weight: '400 700', unicodeRange }),
  );

let context: OffscreenCanvasRenderingContext2D | null = null;
let state: PreviewState | undefined;
const pictures = new Map<string, Picture>();
const cursors = new Map<string, ImageBitmap>();
let fontFor: Captions | undefined; // → the captions whose glyphs are loaded or loading
let queued = false;
let settle: ReturnType<typeof setTimeout> | undefined;
// The last draws' times and sequence frames, for the frame-stability measurement (CLIP-52).
const drawn: [number, number][] = [];

// Resized only on a change: assigning a canvas size clears it and reallocates its pixels.
function fit(canvas: OffscreenCanvas, width: number, height: number) {
  if (canvas.width === width && canvas.height === height) return;
  canvas.width = width;
  canvas.height = height;
}

// The layers whose pictures have arrived, with those pictures.
const pictured = (layers: PreviewLayer[]): Layer[] =>
  layers.flatMap(({ clip, ...layer }) => {
    const image = pictures.get(clip);
    return image ? [{ ...layer, image }] : [];
  });

// The cursors whose decoded images have arrived, with those images.
const withImages = (list: CursorFrame[]) =>
  list.flatMap((cursor) => {
    const image = cursors.get(cursor.imageDataUrl);
    return image ? [{ ...cursor, image }] : [];
  });

function draw() {
  queued = false;
  if (!context || !state) return;
  fit(context.canvas, state.width, state.height);
  const stage = stageSize(state.layout);
  context.setTransform(state.width / stage.width, 0, 0, state.width / stage.width, 0, 0);
  const { layout, tracks, camera, layers } = state;
  drawFrame(
    context,
    layout,
    tracks,
    camera,
    pictured(layers),
    withImages(state.cursors),
    state.masks,
  );
  paintCaptions(context, state.captions, state.frame, stage);
  if (drawn.push([performance.now(), state.frame]) > 600) drawn.shift();
}

const schedule = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(draw);
};

function take(next: PreviewState) {
  state = next;
  for (const [clip, picture] of pictures)
    if (!next.mounted.includes(clip)) {
      picture.close();
      pictures.delete(clip);
    }
  if (next.captions !== fontFor) {
    fontFor = next.captions;
    void loadCaptionFont(next.captions, fonts).then(schedule);
  }
}

function takePicture(clip: string, picture: Picture) {
  pictures.get(clip)?.close();
  pictures.set(clip, picture);
  // A VideoFrame's first draw can come out blank on a paused still (seen in software), so draw
  // again once frames stop arriving; during play the next frame always comes sooner.
  clearTimeout(settle);
  settle = setTimeout(schedule, 100);
}

// The edit's whole cursor set: every earlier bitmap is replaced or no longer used, so all close.
function takeCursors(list: [string, ImageBitmap][]) {
  for (const bitmap of cursors.values()) bitmap.close();
  cursors.clear();
  for (const [url, bitmap] of list) cursors.set(url, bitmap);
}

// Thrown, a missing context reaches the page as the worker's error event, which hands the picture
// back to the DOM stage.
function takeCanvas(canvas: OffscreenCanvas) {
  context = canvas.getContext('2d');
  if (!context) throw new Error('The preview canvas has no 2D context.');
}

function apply(data: Exclude<PreviewMessage, { stats: true } | { state: PreviewState }>) {
  if ('canvas' in data) takeCanvas(data.canvas);
  if ('picture' in data) takePicture(data.clip, data.picture);
  if ('cursors' in data) takeCursors(data.cursors);
}

self.onmessage = ({ data }: MessageEvent<PreviewMessage>) => {
  if ('stats' in data) {
    self.postMessage({ drawn, pictures: pictures.size, cursors: cursors.size });
    return;
  }
  if ('state' in data) take(data.state);
  else apply(data);
  schedule();
};
