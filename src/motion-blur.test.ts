import { describe, expect, it } from 'vitest';
import { cursorFixture } from './cursor.fixture';
import { framingAt } from './framing';
import { cameraTransform } from './stage';
import type { Zoom } from './timeline-model';
import type { Asset } from './media';
import { DEFAULT_TRACKS, type Clip } from './timeline-model';
import {
  MAX_BLUR_SAMPLES,
  accumulationAlpha,
  blurSamples,
  composeCamera,
  cursorBlurOffsets,
  type BlurStrengths,
} from './motion-blur';

const OFF: BlurStrengths = { cursor: 0, zoom: 0, pan: 0 };
const FULL: BlurStrengths = { cursor: 1, zoom: 1, pan: 1 };

describe('blurSamples', () => {
  it('is one exactly sharp sample when every strength is 0, however far things move', () => {
    const samples = blurSamples(OFF, 500);
    expect(samples).toHaveLength(1);
    for (const offset of Object.values(samples[0])) expect(Object.is(offset, 0)).toBe(true);
  });

  it('is one sharp sample for a still frame, at any strength', () => {
    expect(blurSamples(FULL, 0)).toEqual([{ cursor: 0, zoom: 0, pan: 0 }]);
    expect(blurSamples(FULL, 2)).toHaveLength(1); // → two pixels of travel is not blur
  });

  it('adds a sample for every two pixels of travel, up to the cap of 8', () => {
    const counts = [2.5, 4, 6, 8, 14, 15, 16, 17, 100, 1e9].map(
      (px) => blurSamples(FULL, px).length,
    );
    expect(counts).toEqual([2, 2, 3, 4, 7, 8, 8, 8, 8, 8]);
    expect(MAX_BLUR_SAMPLES).toBe(8);
  });

  it('centres the samples on the frame, as wide as the shutter, and symmetric about it', () => {
    for (const px of [4, 6, 8, 11, 16]) {
      const half = { cursor: 0.5, zoom: 0.5, pan: 0.5 };
      const offsets = blurSamples(half, px).map((s) => s.cursor);
      expect(offsets[0]).toBe(-0.25); // → half a frame of shutter, centred
      expect(offsets.at(-1)).toBe(0.25);
      offsets.forEach((offset, i) => expect(offset + offsets[offsets.length - 1 - i]).toBe(0));
      expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    }
    expect(blurSamples({ cursor: 1, zoom: 0, pan: 0 }, 6).map((s) => s.cursor)).toEqual([
      -0.5, 0, 0.5,
    ]);
  });

  it('gives each kind its own shutter: cursor, zoom and pan are independent', () => {
    const samples = blurSamples({ cursor: 1, zoom: 0, pan: 0.5 }, 6); // → 3 samples
    expect(samples.map((s) => s.cursor)).toEqual([-0.5, 0, 0.5]);
    expect(samples.map((s) => s.pan)).toEqual([-0.25, 0, 0.25]);
    for (const { zoom } of samples) expect(Object.is(zoom, 0)).toBe(true);
    const zoomOnly = blurSamples({ cursor: 0, zoom: 1, pan: 0 }, 6);
    expect(zoomOnly.map((s) => s.zoom)).toEqual([-0.5, 0, 0.5]);
    for (const { cursor, pan } of zoomOnly) expect([cursor, pan]).toEqual([0, 0]);
  });

  it('scales each channel by the frame step on its own, whatever the other strengths are', () => {
    const half = blurSamples({ cursor: 1, zoom: 0.5, pan: 0.25 }, 6, 0.5); // → 3 samples at 60 fps
    expect(half.map((s) => s.cursor)).toEqual([-0.25, 0, 0.25]);
    expect(half.map((s) => s.zoom)).toEqual([-0.125, 0, 0.125]);
    expect(half.map((s) => s.pan)).toEqual([-0.0625, 0, 0.0625]);
  });

  it('measures the shutter in output frames: a 60 fps frame is half a 30 fps timeline frame', () => {
    const fast = blurSamples({ cursor: 1, zoom: 1, pan: 1 }, 8, 0.5); // → 4 samples
    expect(fast).toHaveLength(4);
    expect(fast[0].cursor).toBe(-0.25);
    expect(fast[3].cursor).toBe(0.25);
  });

  it('refuses strengths outside 0 to 1, bad travel and a bad frame step', () => {
    for (const bad of [-0.1, 1.1, Number.NaN, Infinity])
      expect(() => blurSamples({ ...OFF, pan: bad }, 8)).toThrow(/pan blur strength/);
    for (const bad of [-1, Number.NaN, Infinity])
      expect(() => blurSamples(FULL, bad)).toThrow(/travel/);
    for (const bad of [0, -1, Number.NaN])
      expect(() => blurSamples(FULL, 8, bad)).toThrow(/frame step/);
    expect(() => blurSamples(OFF, -1)).toThrow(/travel/); // → still checked at no blur
  });
});

const WHOLE = { left: 0, right: 100, top: 0, bottom: 100 };

describe('composeCamera', () => {
  it('takes the scale from the zoom view and the translation from the pan view', () => {
    // A scale of 1.5 leaves 25 percent of pan each way, a scale of 2 leaves 50; 30 and 40 overshoot.
    const zoom = { scale: 1.5, x: 10, y: 20 };
    const pan = { scale: 2, x: 30, y: 40 };
    expect(composeCamera(zoom, pan, WHOLE)).toEqual({ scale: 1.5, x: 25, y: 25 });
    expect(composeCamera(pan, zoom, WHOLE)).toEqual({ scale: 2, x: 10, y: 20 });
    expect(composeCamera(zoom, { ...pan, x: 5, y: -10 }, WHOLE)).toEqual({
      scale: 1.5,
      x: 5,
      y: -10,
    });
  });

  it('is the sharp camera when both views are, and leaves its inputs alone', () => {
    const sharp = { scale: 2, x: -15, y: 5 };
    const copy = structuredClone(sharp);
    expect(composeCamera(sharp, sharp, WHOLE)).toEqual(copy);
    expect(sharp).toEqual(copy);
  });

  it('keeps the source covering the panel at every sample of a zoom out of the left edge', () => {
    // 1x to 2x over 10 ticks, focused on the left edge: the sharp camera never uncovers it.
    const zoom: Zoom = { id: 'z', start: 0, duration: 60, scale: 2, x: 0, y: 50, rampIn: 10 };
    const panel = { x: 0, y: 0, width: 880, height: 495 };
    const outside: string[] = [];
    for (const tick of [3, 5, 7, 9.5])
      for (const sample of blurSamples({ cursor: 0, zoom: 1, pan: 0 }, 16, 0.5)) {
        const camera = composeCamera(
          framingAt([zoom], [], tick + sample.zoom),
          framingAt([zoom], [], tick + sample.pan),
          WHOLE,
        );
        const view = cameraTransform(panel, camera);
        const [right, bottom] = [
          view.x + panel.width * view.scale,
          view.y + panel.height * view.scale,
        ];
        if (
          view.x > 1e-9 ||
          view.y > 1e-9 ||
          right < panel.width - 1e-9 ||
          bottom < panel.height - 1e-9
        )
          outside.push(`${tick}@${sample.zoom}: left ${view.x}`);
      }
    expect(outside).toEqual([]);
  });

  it('centres the camera on an axis where the source is smaller than the panel', () => {
    const narrow = { left: 20, right: 80, top: 0, bottom: 100 };
    const camera = composeCamera({ scale: 1.2, x: 0, y: 0 }, { scale: 1.2, x: 40, y: 0 }, narrow);
    expect(camera.x).toBeCloseTo(0, 9); // → no room to pan: the midpoint of an empty range
  });
});

describe('accumulationAlpha', () => {
  it('is 1 for the first draw, then 1/2, 1/3: each draw over the last averages them', () => {
    expect([0, 1, 2, 3].map(accumulationAlpha)).toEqual([1, 1 / 2, 1 / 3, 1 / 4]);
    const values = [10, 40, 25, 7, 90];
    let canvas = Number.NaN; // → whatever was there is covered by the first, opaque draw
    values.forEach((value, i) => {
      const alpha = accumulationAlpha(i);
      canvas = i === 0 ? value : canvas * (1 - alpha) + value * alpha;
    });
    expect(canvas).toBeCloseTo(values.reduce((a, b) => a + b) / values.length, 9);
  });

  it('refuses an index that is not a whole number from 0', () => {
    for (const bad of [-1, 1.5, Number.NaN])
      expect(() => accumulationAlpha(bad)).toThrow(/sub-sample index/);
  });
});

// A cursor that crosses most of the screen in 3 frames (0 to 100 ms), then rests from 300 ms on.
const cursorAsset = {
  id: 'capture',
  name: 'Synthetic capture',
  kind: 'video',
  url: 'blob:synthetic',
  size: 0,
  width: 1600,
  height: 1000,
  duration: 600,
  peaks: [],
  hasAudio: false,
  thumbnail: '',
  cursor: {
    recording: {
      ...cursorFixture,
      samples: [
        { timeMs: 0, cx: 0.1, cy: 0.5, assetId: 'arrow' },
        { timeMs: 100, cx: 0.9, cy: 0.5, assetId: 'arrow' },
        { timeMs: 300, cx: 0.9, cy: 0.5, assetId: 'arrow' },
        { timeMs: 400, cx: 0.9, cy: 0.5, assetId: 'arrow' },
      ],
    },
    offsetMs: 0,
    settings: { mode: 'raw', size: 1, hidden: false },
  },
} satisfies Asset;
const cursorClips: Clip[] = [
  { id: 'a', assetId: 'capture', track: 'screen', start: 0, duration: 12, offset: 0 },
];
const base = { radius: 22, screenX: 25, screenY: 80, cameraX: 50, cameraY: 50 };
const offsets = (
  frame: number,
  cursorBlur?: number,
  view?: { size?: { width: number; height: number }; frameStep?: number; cameraScale?: number },
) =>
  cursorBlurOffsets(
    cursorClips,
    [cursorAsset],
    frame,
    { ...base, ...(cursorBlur === undefined ? {} : { cursorBlur }) },
    DEFAULT_TRACKS,
    view,
  );

describe('cursorBlurOffsets', () => {
  it('is the frame itself when the strength is absent or 0, however fast the cursor moves', () => {
    expect(offsets(1)).toEqual([0]);
    expect(offsets(1, 0)).toEqual([0]);
  });

  it('is the frame itself while the cursor rests, at full strength', () => {
    expect(offsets(9, 1)).toEqual([0]);
  });

  it('is the frame itself without a cursor to blur', () => {
    expect(offsets(40, 1)).toEqual([0]); // → past the clip
    expect(
      cursorBlurOffsets(
        cursorClips,
        [{ ...cursorAsset, cursor: undefined }],
        1,
        { ...base, cursorBlur: 1 },
        DEFAULT_TRACKS,
      ),
    ).toEqual([0]);
  });

  it('spreads samples across a shutter centred on a fast cursor, as wide as the strength', () => {
    const full = offsets(1, 1);
    expect(full).toHaveLength(MAX_BLUR_SAMPLES);
    expect(full[0]).toBe(-0.5);
    expect(full.at(-1)).toBe(0.5);
    const half = offsets(1, 0.5);
    expect(half[0]).toBe(-0.25);
    expect(half.at(-1)).toBe(0.25);
  });

  it('narrows the shutter with the frame step, and counts travel in render pixels', () => {
    expect(offsets(1, 1, { frameStep: 0.5 })[0]).toBe(-0.25);
    const tiny = { width: 6.4, height: 3.6 }; // → a 200th of the stage: under two pixels of travel
    expect(offsets(1, 1, { size: tiny })).toEqual([0]);
  });

  it('counts travel in output pixels after the camera, so a held zoom adds samples', () => {
    const size = { width: 6.4, height: 3.6 };
    expect(offsets(1, 1, { size, cameraScale: 1 })).toEqual([0]); // → under two pixels
    // 3x on the same cursor is over two pixels of travel on the output: three samples, not one.
    expect(offsets(1, 1, { size, cameraScale: 3 })).toHaveLength(3);
    // Zooming out moves it less: a cursor that blurred at 1x does not at a third.
    expect(offsets(1, 1, { cameraScale: 1 / 3000 })).toEqual([0]);
  });
});
