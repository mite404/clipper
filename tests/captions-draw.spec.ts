import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

// A short timeline of two clips, 45 frames, with two captions seeded through the project file.
const ITEMS = [
  { id: 'a', start: 10, duration: 20, text: 'Hello caption' },
  { id: 'b', start: 30, duration: 15, text: 'Second line' },
];
const STYLE = { size: 32, color: '#ffffff', backing: 0.6, position: 'bottom', showSpeaker: false };

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

// Saves the demo project, shortens it to 45 frames and adds `captions`, and opens that.
async function openWith(page: Page, captions: unknown) {
  await openEditor(page);
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const project = JSON.parse(readFileSync((await (await saving).path())!, 'utf8'));
  project.clips = project.clips
    .filter((clip: { id: string }) => ['s1', 'c1'].includes(clip.id))
    .map((clip: object) => ({ ...clip, duration: 45 }));
  if (captions !== undefined) project.captions = captions;
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'captions.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
}

const seek = (page: Page, frame: number) =>
  page.getByRole('slider', { name: 'Timeline playhead' }).fill(String(frame));
const stage = (page: Page) => page.getByTestId('screen-mask').locator('..');

type White = { count: number; minX: number; maxX: number; minY: number; maxY: number };
// The near-white pixels of a PNG in the strip where bottom captions sit, as fractions of the stage.
const white = (page: Page, png: Buffer): Promise<White> =>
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

// The frame Copy frame puts on the clipboard. The clipboard is emptied first, so a copy equal to
// the last one still reads as new.
async function copiedFrame(page: Page): Promise<Buffer> {
  await page.evaluate(() => navigator.clipboard.writeText('empty'));
  await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
  const read = () =>
    page.evaluate(async () => {
      const blob = await navigator.clipboard
        .read()
        .then(([item]) => item.getType('image/png'))
        .catch(() => null);
      if (!blob) return '';
      return await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(',')[1]);
        reader.readAsDataURL(blob);
      });
    });
  await expect.poll(async () => (await read()) !== '', { timeout: 30000 }).toBe(true);
  return Buffer.from(await read(), 'base64');
}

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;
const placed = (a: White, b: White, tolerance: number) =>
  near(a.minX, b.minX, tolerance) &&
  near(a.maxX, b.maxX, tolerance) &&
  near(a.minY, b.minY, tolerance) &&
  near(a.maxY, b.maxY, tolerance);

// Enough near-white pixels to be text, which a frame of the demo scene alone never has here.
const TEXT = 150;

test('the preview and Copy frame draw the same caption at the same frame, and none between', async ({
  page,
}) => {
  await openWith(page, { style: STYLE, items: ITEMS });
  const frames: Record<number, White> = {};
  for (const frame of [5, 15, 35]) {
    await seek(page, frame);
    await expect
      .poll(async () => (await white(page, await stage(page).screenshot())).count > TEXT)
      .toBe(frame !== 5);
    const preview = await white(page, await stage(page).screenshot());
    const png = await copiedFrame(page);
    writeFileSync(test.info().outputPath(`caption-copy-${frame}.png`), png);
    const copy = await white(page, png);
    frames[frame] = copy;
    if (frame === 5) {
      expect(preview.count).toBeLessThan(TEXT);
      expect(copy.count).toBeLessThan(TEXT);
      continue;
    }
    // The same rows in the same place: the text's extent agrees to 1% of the stage.
    expect(copy.count).toBeGreaterThan(TEXT);
    expect(placed(preview, copy, 0.01)).toBe(true);
    // Both are centred on the stage, in the bottom strip.
    expect(near((copy.minX + copy.maxX) / 2, 0.5, 0.01)).toBe(true);
    expect(copy.minY).toBeGreaterThan(0.87);
  }
  // Another caption, another width: 'Second line' is narrower than 'Hello caption'.
  expect(frames[35].maxX - frames[35].minX).toBeLessThan(frames[15].maxX - frames[15].minX);
  await stage(page).screenshot({ path: test.info().outputPath('caption-preview.png') });
});

test('hidden captions draw nothing, and match a project with no captions byte for byte', async ({
  page,
}) => {
  const none = await (async () => {
    await openWith(page, undefined);
    await seek(page, 15);
    return copiedFrame(page);
  })();
  await openWith(page, { style: STYLE, items: ITEMS, hidden: true });
  await seek(page, 15);
  const hidden = await copiedFrame(page);
  expect((await white(page, hidden)).count).toBeLessThan(TEXT);
  expect(hidden.equals(none)).toBe(true);
  // Turned on, the same frame is different from the hidden one.
  await openWith(page, { style: STYLE, items: ITEMS });
  await seek(page, 15);
  const shown = await copiedFrame(page);
  expect(shown.equals(none)).toBe(false);
  expect((await white(page, shown)).count).toBeGreaterThan(TEXT);
});

test('the style moves the caption: top, a colour and no backing', async ({ page }) => {
  await openWith(page, {
    style: { ...STYLE, position: 'top', color: '#ffcc00', backing: 0 },
    items: ITEMS,
  });
  await seek(page, 15);
  const copy = await copiedFrame(page);
  // Yellow text, not white, so no near-white pixel is found in the bottom strip.
  expect((await white(page, copy)).count).toBeLessThan(TEXT);
  const yellow = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${base64}`)).blob(),
    );
    const g = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    g.drawImage(bitmap, 0, 0);
    const { data } = g.getImageData(0, 0, bitmap.width, Math.floor(bitmap.height * 0.2));
    let count = 0;
    for (let i = 0; i < data.length; i += 4)
      if (data[i] > 230 && data[i + 1] > 170 && data[i + 1] < 230 && data[i + 2] < 60) count++;
    return count;
  }, copy.toString('base64'));
  expect(yellow).toBeGreaterThan(TEXT);
});

test('the export draws the caption where Copy frame does, and none in a gap', async ({
  page,
}, info) => {
  test.setTimeout(300000);
  await openWith(page, { style: STYLE, items: ITEMS });
  await seek(page, 15);
  const copy = await white(page, await copiedFrame(page));
  const rendered = page.waitForEvent('download', { timeout: 200000 });
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  await page.getByRole('button', { name: 'Render video', exact: true }).click();
  await page.getByRole('link', { name: 'Save video', exact: true }).click({ timeout: 250000 });
  const output = info.outputPath('captions.mp4');
  await (await rendered).saveAs(output);
  const frame = (n: number) =>
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        output,
        '-vf',
        `select=eq(n\\,${n})`,
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        '-',
      ],
      { maxBuffer: 50_000_000 },
    );
  const inCaption = await white(page, frame(15));
  const between = await white(page, frame(5));
  expect(inCaption.count).toBeGreaterThan(TEXT);
  expect(between.count).toBeLessThan(TEXT);
  // The encoded frame holds the text where the copied one does, to the codec's blur.
  expect(placed(inCaption, copy, 0.012)).toBe(true);
});

test('a fresh page loads the Latin-ext glyphs a caption needs before it draws, so a copy never changes', async ({
  page,
}) => {
  // The glyph file arrives late, so a copy that does not wait for it is drawn in the fallback face.
  await page.route('**/public-sans-latin-ext.woff2', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });
  const items = [{ id: 'a', start: 10, duration: 20, text: 'ŁŘŽ caption', speaker: 'Žofie' }];
  await openWith(page, { style: { ...STYLE, showSpeaker: true }, items });
  await seek(page, 15);
  const first = await copiedFrame(page);
  await page.waitForFunction(() => document.fonts.check('700 32px "Public Sans"', 'ŁŘŽ'), null, {
    timeout: 15000,
  });
  const second = await copiedFrame(page);
  expect(first.equals(second)).toBe(true);
  expect((await white(page, first)).count).toBeGreaterThan(TEXT);
});

// The picture is one named image: the decoder media under it stay out of the accessibility tree,
// and the caption on screen is part of the name.
test('the preview is one named picture, named with the caption on screen', async ({ page }) => {
  await openWith(page, { style: STYLE, items: ITEMS });
  const player = page.locator('.__remotion-player');
  await seek(page, 5);
  await expect.poll(() => player.ariaSnapshot()).toBe('- img "Preview"');
  await seek(page, 15);
  await expect.poll(() => player.ariaSnapshot()).toBe(`- 'img "Preview: Hello caption"'`); // → YAML quotes a line with a colon
});
