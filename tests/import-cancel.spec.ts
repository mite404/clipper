import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';

// An 8 kHz 8-bit mono PCM WAV of silence. Decoding it walks every sample, so a long one stays in
// the importer long enough for Cancel to land while its audio is still being read.
function wav(seconds: number): Buffer {
  const rate = 8000;
  const data = seconds * rate;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write('data', 36);
  head.writeUInt32LE(data, 40);
  return Buffer.concat([head, Buffer.alloc(data, 0x80)]);
}

// Files on disk, so the picker gets paths and no buffer limit applies.
function files(testInfo: TestInfo, seconds: number[]): string[] {
  return seconds.map((length, i) => {
    const path = testInfo.outputPath(`take-${i + 1}.wav`);
    writeFileSync(path, wav(length));
    return path;
  });
}

// 200 MB of samples: about ten seconds to walk, so Cancel lands while it is still being read.
const LONG = 25000;
const status = (page: Page) => page.locator('.app-footer [role="status"]');
const bar = (page: Page) => page.getByRole('progressbar', { name: 'Import progress' });
const cancel = (page: Page) => page.getByRole('button', { name: 'Cancel import', exact: true });
const ready = (page: Page, count: number) =>
  expect(page.getByTestId('media-status')).toHaveText(`${count} assets ready`, { timeout: 30000 });
const decoded = (page: Page) => bar(page).evaluate((el) => (el as HTMLProgressElement).value);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await ready(page, 4);
});

test('Cancel import stops a file mid-decode and adds nothing', async ({ page }, testInfo) => {
  await page.getByLabel('Import local media').setInputFiles(files(testInfo, [LONG, 2, 2]));
  await expect(cancel(page)).toBeVisible();
  await expect(page.getByText('Importing take-1.wav · 1 of 3')).toBeVisible();
  // Mid-decode: some of the first file is read, and nothing has landed.
  await expect.poll(() => decoded(page)).toBeGreaterThan(0);
  expect(await decoded(page)).toBeLessThan(0.34);
  await cancel(page).click();
  await expect(status(page)).toContainText('Import cancelled. 0 of 3 imported.');
  await expect(bar(page)).toHaveCount(0);
  await ready(page, 4);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();

  // The importer is free again: a normal import still lands.
  await page.getByLabel('Import local media').setInputFiles(files(testInfo, [2]));
  await ready(page, 5);
  await expect(status(page)).toContainText('Imported 1 local file');
});

test('Cancel import keeps the files already read and drops the rest', async ({
  page,
}, testInfo) => {
  await page.getByLabel('Import local media').setInputFiles(files(testInfo, [2, LONG, 2]));
  // The second file is being read, so the short first one has landed.
  await expect(page.getByText('Importing take-2.wav · 2 of 3')).toBeVisible();
  await cancel(page).click();
  await expect(status(page)).toContainText('Imported 1 local file');
  await expect(status(page)).toContainText('Import cancelled. 1 of 3 imported.');
  await ready(page, 5);
  await expect(page.getByRole('button', { name: 'Select take-1.wav', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select take-2.wav', exact: true })).toHaveCount(0);
});

// Holds one browser call open from inside the page, and counts the object URLs created since,
// so Cancel can land while a file is past every place the importer looks at its signal.
async function holdOpen(page: Page, call: 'VideoDecoder.isConfigSupported' | 'createImageBitmap') {
  await page.evaluate((call) => {
    const w = window as unknown as Record<string, unknown>;
    const live = new Set<string>();
    const make = URL.createObjectURL.bind(URL);
    const drop = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      const url = make(blob);
      live.add(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      live.delete(url);
      drop(url);
    };
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let held = 0;
    Object.assign(w, { live, held: () => held, release: open });
    if (call === 'createImageBitmap') {
      const real = window.createImageBitmap.bind(window) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      Object.assign(window, {
        createImageBitmap: async (...args: unknown[]) => {
          held++;
          await gate;
          return real(...args);
        },
      });
    } else {
      const real = VideoDecoder.isConfigSupported.bind(VideoDecoder);
      VideoDecoder.isConfigSupported = async (config) => {
        held++;
        await gate;
        return real(config);
      };
    }
  }, call);
}

const held = (page: Page) =>
  page.evaluate(() => (window as unknown as { held: () => number }).held());
const release = (page: Page) =>
  page.evaluate(() => (window as unknown as { release: () => void }).release());
const liveUrls = (page: Page) =>
  page.evaluate(() => (window as unknown as { live: Set<string> }).live.size);

// A file Cancel reaches only after its decode is done: nothing is added and no URL is left behind.
async function expectDiscarded(page: Page) {
  await expect.poll(() => held(page)).toBeGreaterThan(0);
  await cancel(page).click();
  await release(page);
  await expect(status(page)).toContainText('Import cancelled. 0 of 1 imported.');
  await ready(page, 4);
  expect(await liveUrls(page)).toBe(0);
}

test('Cancel during the video capability check discards the file and its URL', async ({ page }) => {
  await holdOpen(page, 'VideoDecoder.isConfigSupported');
  await page.getByLabel('Import local media').setInputFiles('public/media/portrait.mp4');
  await expectDiscarded(page);
});

test('Cancel during an image decode discards the file and its URL', async ({ page }) => {
  await holdOpen(page, 'createImageBitmap');
  const png = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await page.getByLabel('Import local media').setInputFiles({
    name: 'dot.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png),
  });
  await expectDiscarded(page);
});
