import { describe, expect, it } from 'vitest';
import {
  MAX_BLUR_SAMPLES,
  accumulationAlpha,
  blurSamples,
  composeCamera,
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

describe('composeCamera', () => {
  it('takes the scale from the zoom view and the translation from the pan view', () => {
    const zoom = { scale: 1.5, x: 10, y: 20 };
    const pan = { scale: 2, x: 30, y: 40 };
    expect(composeCamera(zoom, pan)).toEqual({ scale: 1.5, x: 30, y: 40 });
    expect(composeCamera(pan, zoom)).toEqual({ scale: 2, x: 10, y: 20 });
  });

  it('is the sharp camera when both views are, and leaves its inputs alone', () => {
    const sharp = { scale: 2, x: -15, y: 5 };
    const copy = structuredClone(sharp);
    expect(composeCamera(sharp, sharp)).toEqual(copy);
    expect(sharp).toEqual(copy);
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
