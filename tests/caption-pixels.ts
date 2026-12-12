import type { Page } from '@playwright/test';

// Reads captions off the painted picture, whichever canvas paints it.

/** The preview stage: the box the picture fills. */
export const stage = (page: Page) => page.getByTestId('screen-mask').locator('..');

/** Enough near-white pixels to be text, which a frame of the demo scene alone never has. */
export const TEXT = 150;

// A count of near-white pixels and their bounds, as fractions of the image.
export type White = { count: number; minX: number; maxX: number; minY: number; maxY: number };
/** The near-white pixels of a PNG in the strip where bottom captions sit. */
export const white = (page: Page, png: Buffer): Promise<White> =>
  page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${base64}`)).blob(),
    );
    const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    g.drawImage(bitmap, 0, 0);
    const [x0, y0] = [Math.floor(bitmap.width * 0.3), Math.floor(bitmap.height * 0.86)];
    const [w, h] = [Math.floor(bitmap.width * 0.4), Math.floor(bitmap.height * 0.1)];
    const { data } = g.getImageData(x0, y0, w, h);
    const found = { count: 0, minX: 1, maxX: 0, minY: 1, maxY: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 215 || data[i + 1] < 215 || data[i + 2] < 215) continue;
      const px = (x0 + ((i / 4) % w)) / bitmap.width;
      const py = (y0 + Math.floor(i / 4 / w)) / bitmap.height;
      found.count++;
      found.minX = Math.min(found.minX, px);
      found.maxX = Math.max(found.maxX, px);
      found.minY = Math.min(found.minY, py);
      found.maxY = Math.max(found.maxY, py);
    }
    return found;
  }, png.toString('base64'));
