import type { Post } from '@xeet/core';
import { hasRareIdeograph } from './cjk';

export type Shot = { png: Uint8Array<ArrayBuffer>; width: number; height: number };
/** X's weighted length of a post, its limit, and whether X sees a link in it. */
export type Measure = { weighted: number; limit: number; link: boolean };

/** CSS width of the post column in the Publish dialog's preview panel. */
const PREVIEW_WIDTH = 350;

// The wasm core and the font packs load on first use, so the editor pays nothing until the
// Publish dialog opens. A failed load is dropped so the next call retries it.
let loaded: ReturnType<typeof load> | undefined;

async function load() {
  const wasm = await import('virtual:xeet');
  await wasm.init();
  const manifest: unknown = await (await fetch(wasm.manifestUrl)).json();
  const fonts = wasm.createFontPacks({
    manifest,
    read: async (name) => new Uint8Array(await (await fetch(wasm.packUrls[name])).arrayBuffer()),
    hash: wasm.sha256Hex,
    register: wasm.register_font,
    missingPacks: wasm.missing_packs,
  });
  // → the packs `request` needs that are not registered yet, e.g. ['cjk', 'emoji']
  const missing = (request: unknown): string[] =>
    JSON.parse(wasm.missing_packs(JSON.stringify(request)));
  return { xeet: wasm.bind(wasm), fonts, missing };
}

function ready() {
  loaded ??= load().catch((error: unknown) => {
    loaded = undefined;
    throw error;
  });
  return loaded;
}

/**
 * Draws `post` the way X draws it (PNG at 2x), loading the fonts the text needs first.
 * `commonCjk` lets a page that draws only this one post take the 7.5 MB `cjk-common` pack instead
 * of the 24 MB `cjk` one when every ideograph in it is common. Both register the same faces, so
 * the card looks the same, but rarer ideographs drawn later on the page would show as boxes.
 */
export async function renderPost(
  post: Post,
  theme: 'light' | 'dark',
  { commonCjk = false } = {},
): Promise<Shot> {
  const { xeet, fonts, missing } = await ready();
  const request = { post };
  if (commonCjk && missing(request).includes('cjk') && !hasRareIdeograph(JSON.stringify(request)))
    await fonts.load('cjk-common');
  await fonts.ensure(request); // → loads e.g. the emoji pack when the text has an emoji
  const { png, report } = xeet.render(post, { width: PREVIEW_WIDTH, theme, dpr: 2 });
  return { png: png.slice(), width: report.size.width, height: report.size.height };
}

export type Poster = { bytes: Uint8Array; width: number; height: number };

const QUALITIES = [0.82, 0.7, 0.58, 0.46, 0.34];

/**
 * A frame as the link's poster: a JPEG at the card's width at 2x, in the frame's aspect ratio.
 * When it would take more than `budget` base64 characters, the quality steps down, then the size,
 * so the poster shrinks instead of failing. `width` and `height` are the frame's, for the card.
 */
export async function encodePoster(frame: Blob, budget: number): Promise<Poster> {
  const bitmap = await createImageBitmap(frame);
  const { width, height } = bitmap;
  try {
    for (let w = PREVIEW_WIDTH * 2; ; w = Math.round(w * 0.75)) {
      const canvas = new OffscreenCanvas(w, Math.max(1, Math.round((w * height) / width)));
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const bytes = await fitQuality(canvas, w <= 32 ? Infinity : budget);
      if (bytes) return { bytes, width, height };
    }
  } finally {
    bitmap.close();
  }
}

// The best-quality JPEG of `canvas` within `budget` base64 characters, if any quality fits.
async function fitQuality(canvas: OffscreenCanvas, budget: number) {
  for (const quality of QUALITIES) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (Math.ceil(bytes.length / 3) * 4 <= budget) return bytes;
  }
  return undefined;
}

/** Counts `text` with X's own rules (URLs and bare domains 23, emoji and CJK 2), without drawing. */
export async function measurePost(text: string): Promise<Measure> {
  const { xeet } = await ready();
  const report = xeet.explain({ text, author: { name: 'x', handle: 'x' } });
  const { weighted, limit } = report.length;
  return { weighted, limit, link: report.entities.some((entity) => entity.kind === 'url') };
}
