import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { cursorFixture as recorded } from '../src/cursor.fixture';
import { choose, expectChoice } from './choice';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

const quality = (page: Page) => page.getByRole('combobox', { name: 'Preview quality' });

// The stage is laid out at the composition size and scaled to the pane, so its layout box is the
// backing size; the screen mask's share of it is the geometry.
const layout = (page: Page) =>
  page.getByTestId('screen-mask').evaluate((element) => {
    const mask = element as HTMLElement;
    const stage = mask.parentElement!;
    return {
      width: stage.offsetWidth,
      height: stage.offsetHeight,
      mask: mask.offsetWidth / stage.offsetWidth,
    };
  });
const canvas = (page: Page) => page.getByTestId('preview-canvas');

// The preview canvas is backed at the output divided by 1, 2 and 4, and fills one on-screen box.
for (const output of [1920, 3840])
  test(`backs the preview at 1, 1/2 and 1/4 of a ${output}px export, in the same box and geometry`, async ({
    page,
  }) => {
    await openEditor(page);
    await choose(page.getByRole('combobox', { name: 'Export resolution' }), String(output));
    await expectChoice(quality(page), 'full');
    const full = await layout(page);
    expect(full).toMatchObject({ width: output, height: (output * 9) / 16 });
    await expect(canvas(page)).toHaveAttribute('data-backing', `${output}x${(output * 9) / 16}`);
    const box = await canvas(page).boundingBox();
    for (const [name, divisor] of [
      ['half', 2],
      ['quarter', 4],
    ] as const) {
      await choose(quality(page), name);
      const [width, height] = [output / divisor, (output * 9) / 16 / divisor];
      await expect(canvas(page)).toHaveAttribute('data-backing', `${width}x${height}`);
      await expect.poll(() => layout(page).then((l) => l.width)).toBe(width);
      expect((await layout(page)).height).toBe(height);
      // The mask takes the same share of the stage, to the pixel the smaller layout can hold.
      expect(Math.abs((await layout(page)).mask - full.mask)).toBeLessThan(0.002);
      expect(await canvas(page).boundingBox()).toEqual(box);
    }
    await choose(quality(page), 'full');
    await expect.poll(() => layout(page).then((l) => l.width)).toBe(output);
  });

test.describe('at device pixel ratio 2', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });

  // A 1080p backing is wider than the preview box at DPR 2, Half and Quarter narrower: detail
  // falls at each step. The measure is the variance of the 4-neighbour Laplacian over the box.
  test('detail drops from Full to Half to Quarter at a fixed frame', async ({ page }, info) => {
    await openEditor(page);
    await page.getByRole('slider', { name: 'Timeline playhead' }).fill('100');
    const detail: Record<string, number> = {};
    const shots: Record<string, Buffer> = {};
    for (const name of ['full', 'half', 'quarter'] as const) {
      await choose(quality(page), name);
      await page.waitForTimeout(600);
      shots[name] = await canvas(page).screenshot({ path: info.outputPath(`${name}.png`) });
      detail[name] = laplacian(info.outputPath(`${name}.png`));
    }
    info.annotations.push({ type: 'laplacian variance', description: JSON.stringify(detail) });
    expect(detail.full).toBeGreaterThan(detail.half * 1.1);
    expect(detail.half).toBeGreaterThan(detail.quarter * 1.1);
    // And the pictures differ, beyond encoder noise, between Full and Quarter.
    expect(shots.full.equals(shots.quarter)).toBe(false);
  });
});

// The 4-neighbour Laplacian's variance over a PNG's grey levels.
function laplacian(file: string): number {
  const [w, h] = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=width,height',
    '-of',
    'csv=p=0',
    file,
  ])
    .toString()
    .trim()
    .split(',')
    .map(Number);
  const grey = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    '-',
  ]);
  const at = (x: number, y: number) => grey[y * w + x];
  let [sum, squares, n] = [0, 0, 0];
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const l = 4 * at(x, y) - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1);
      sum += l;
      squares += l * l;
      n++;
    }
  return squares / n - (sum / n) ** 2;
}

// The webm container differs run to run, so the export is compared by its decoded video frames.
test('Copy frame writes the same bytes and export the same frames at every preview quality', async ({
  page,
}) => {
  test.setTimeout(300000);
  await openEditor(page);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('100');
  const copied = async () => {
    await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
    await expect(page.locator('.app-footer [role="status"]')).toContainText('copied');
    return page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const bytes = new Uint8Array(await (await item.getType('image/png')).arrayBuffer());
      return Array.from(bytes).join();
    });
  };
  const exported = async () => {
    await page.getByRole('button', { name: 'Export video', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export video' });
    await choose(dialog.getByRole('combobox', { name: 'Format' }), 'webm');
    await page.getByRole('button', { name: 'Render video', exact: true }).click();
    await expect(page.locator('.app-footer [role="status"]')).toContainText('Video exported', {
      timeout: 120000,
    });
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Save video', exact: true }).click();
    const file = (await (await downloaded).path())!;
    await page.keyboard.press('Escape');
    // → one md5 per decoded video frame
    return execFileSync(
      'ffmpeg',
      ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'],
      {
        encoding: 'utf8',
      },
    );
  };
  const [frame, video] = [await copied(), await exported()];
  await choose(quality(page), 'quarter');
  expect(await copied()).toBe(frame);
  expect(await exported()).toBe(video);
});

test('Copy frame stays at the full 1920px output size when the preview is Quarter, and the frame holds', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('100');
  const timecode = await page.getByTestId('timecode').textContent();
  await choose(quality(page), 'quarter');
  await expect.poll(() => layout(page).then((l) => l.width)).toBe(480);
  await expect(page.getByTestId('timecode')).toHaveText(timecode!);
  await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
  await expect(page.locator('.app-footer [role="status"]')).toContainText('1920 × 1080', {
    timeout: 30000,
  });
  const size = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    return [bitmap.width, bitmap.height];
  });
  expect(size).toEqual([1920, 1080]);
});

test('keeps square preview and Copy frame in sync through Undo and reopen', async ({ page }) => {
  await openEditor(page);
  const resolution = page.getByRole('combobox', { name: 'Export resolution' });
  const monitor = page.getByTestId('compose-monitor');
  const save = async () => {
    const saving = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save project', exact: true }).click();
    return (await (await saving).path())!;
  };
  const caption = page.locator('.inspector-section h3', { hasText: 'Composition' });
  await expect(caption).toHaveText('Composition 16:9');
  const wide = await readFile(await save());
  await choose(resolution, '1080');
  await expect(caption).toHaveText('Composition 1:1');
  for (const [name, width] of [
    ['full', 1080],
    ['half', 540],
    ['quarter', 270],
  ] as const) {
    await choose(quality(page), name);
    await expect
      .poll(async () => {
        const size = await layout(page);
        return [size.width, size.height];
      })
      .toEqual([width, width]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => {
      const box = await monitor.boundingBox();
      return box && Math.abs(box.width - box.height);
    })
    .toBeLessThan(2);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
  await expect(page.locator('.app-footer [role="status"]')).toContainText('1080 × 1080');
  const size = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    return [bitmap.width, bitmap.height];
  });
  expect(size).toEqual([1080, 1080]);

  const saved = await save();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expectChoice(resolution, '1920');
  await expect(caption).toHaveText('Composition 16:9');
  await expect.poll(() => layout(page).then((size) => size.width)).toBe(480);
  expect((await readFile(await save())).equals(wide)).toBe(true);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByLabel('Open local project').setInputFiles(saved);
  await expectChoice(resolution, '1080');
  await expect(caption).toHaveText('Composition 1:1');
  await expect.poll(() => layout(page).then((size) => size.width)).toBe(270);
});

test('remembers the choice on this device, starts at Full, and ignores a value it does not know', async ({
  page,
}) => {
  await openEditor(page);
  await expectChoice(quality(page), 'full');
  await choose(quality(page), 'half');
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await expectChoice(quality(page), 'half');
  await expect.poll(() => layout(page).then((l) => l.width)).toBe(960);
  await page.evaluate(() => localStorage.setItem('clipper.previewQuality', 'constructor'));
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await expectChoice(quality(page), 'full');
  // It is a device setting, never part of the saved project.
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const text = (await import('node:fs')).readFileSync((await (await saved).path())!, 'utf8');
  expect(text).not.toMatch(/preview|quality/i);
});

for (const [width, height, preview] of [
  [1080, 1080, 1080],
  [3840, 2160, 3840],
] as const)
  test(`writes ${width}px × ${height}px with the Full preview ${preview} wide`, async ({
    page,
  }, info) => {
    test.setTimeout(240000);
    await openEditor(page);
    await choose(page.getByRole('combobox', { name: 'Export resolution' }), String(width));
    await expect.poll(() => layout(page).then((l) => l.width)).toBe(preview);
    await page.getByRole('button', { name: 'Export video', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export video' });
    await choose(dialog.getByRole('combobox', { name: 'Format' }), 'webm');
    await page.getByRole('button', { name: 'Render video', exact: true }).click();
    await expect(page.locator('.app-footer [role="status"]')).toContainText(
      `Video exported at ${width} × ${height}`,
      {
        timeout: 200000,
      },
    );
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Save video', exact: true }).click();
    const file = (await (await downloaded).path())!;
    const probe = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        file,
      ],
      { encoding: 'utf8' },
    );
    expect(probe.trim()).toBe(`${width},${height}`);
    expect((await layout(page)).width).toBe(preview);
    info.annotations.push({
      type: 'export',
      description: `one real ${width} × ${height} WebM render`,
    });
  });

// The preview's colour at the centre of a mask, read off the screen: the worker owns the canvas.
async function maskColour(page: Page, mask = 'screen-mask') {
  const box = (await page.getByTestId(mask).boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  const png = await page.screenshot({ clip: { x, y, width: 2, height: 2 } });
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const paint = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    paint.drawImage(bitmap, 0, 0);
    return [...paint.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, png.toString('base64'));
}
const near = (actual: number[], expected: number[]) =>
  actual.every((value, index) => Math.abs(value - expected[index]) <= 24);

// A one-still project: its clip and asset IDs stay the same whatever the colour.
const stillProject = (page: Page, colour: string) =>
  page.evaluate((colour) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = colour;
    paint.fillRect(0, 0, 640, 360);
    return JSON.stringify({
      version: 3,
      fps: 30,
      clips: [{ id: 'a', assetId: 'still', track: 'screen', start: 0, duration: 90, offset: 0 }],
      zooms: [],
      muted: [],
      layout: { radius: 0, screenX: 50, screenY: 50, cameraX: 0, cameraY: 50 },
      media: [{ id: 'still', kind: 'image', name: 'still.png', data: canvas.toDataURL() }],
    });
  }, colour);

const openProject = async (page: Page, text: string) => {
  await page.getByLabel('Open local project').setInputFiles({
    name: 'still.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
};

test('a reopened project with the same clip and asset IDs shows its own picture', async ({
  page,
}) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await openEditor(page);
  for (const [colour, rgb] of [
    ['#ff0000', [255, 0, 0]],
    ['#00ff00', [0, 255, 0]],
    ['#0000ff', [0, 0, 255]],
  ] as const) {
    await openProject(page, await stillProject(page, colour));
    await page.getByRole('slider', { name: 'Timeline playhead' }).fill('42');
    await expect.poll(async () => near(await maskColour(page), [...rgb])).toBe(true);
  }
});

// A worker that cannot start leaves the DOM stage painting the picture, through seeks and a
// quality switch.
for (const [failure, setup] of [
  ['its script fails to load', (page: Page) => page.route('**/preview-worker*', (r) => r.abort())],
  [
    'the worker cannot be constructed',
    (page: Page) =>
      page.addInitScript(() => {
        window.Worker = class {
          constructor() {
            throw new DOMException('Workers are blocked.', 'SecurityError');
          }
        } as unknown as typeof Worker;
      }),
  ],
  [
    'the canvas cannot be transferred',
    (page: Page) =>
      page.addInitScript(() => {
        HTMLCanvasElement.prototype.transferControlToOffscreen = () => {
          throw new Error('no OffscreenCanvas');
        };
      }),
  ],
] as const)
  test(`the preview still shows the picture when the worker fails because ${failure}`, async ({
    page,
  }) => {
    await setup(page);
    await openEditor(page);
    await openProject(page, await stillProject(page, '#00ff00'));
    const green = async () => near(await maskColour(page), [0, 255, 0]);
    await page.getByRole('slider', { name: 'Timeline playhead' }).fill('42');
    await expect.poll(green).toBe(true);
    await choose(quality(page), 'half');
    await page.getByRole('slider', { name: 'Timeline playhead' }).fill('12');
    await expect.poll(green).toBe(true);
    // The DOM stage that paints instead is still one named picture.
    await expect
      .poll(() => page.locator('.__remotion-player').ariaSnapshot())
      .toBe('- img "Preview"');
  });

// The cursor fixture, its last sample moved to 14 s to match the demo recording it attaches to.
const cursorFixture = {
  ...recorded,
  samples: recorded.samples.map((s, i, all) =>
    i === all.length - 1 ? { ...s, timeMs: 14000 } : s,
  ),
};

// What the preview worker holds: decoded pictures and cursor bitmaps.
const held = (page: Page) =>
  canvas(page).evaluate(
    (element) =>
      new Promise<{ pictures: number; cursors: number }>((resolve) => {
        const worker = (element as unknown as { previewWorker: Worker }).previewWorker;
        worker.addEventListener('message', ({ data }) => resolve(data), { once: true });
        worker.postMessage({ stats: true });
      }),
  );

test('the worker holds only the pictures of mounted clips and the cursors of the edit', async ({
  page,
}) => {
  page.on('dialog', (dialog) => void dialog.accept());
  await openEditor(page);
  await page.getByLabel('Attach cursor sidecar').setInputFiles({
    name: 'synthetic.mp4.cursor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(cursorFixture)),
  });
  await expect.poll(async () => (await held(page)).cursors).toBeGreaterThan(0);
  // Fourteen stills, two seconds apart, each its own picture.
  const text = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const paint = canvas.getContext('2d')!;
    const media = Array.from({ length: 14 }, (_, index) => {
      paint.fillStyle = `hsl(${index * 25}, 80%, 50%)`;
      paint.fillRect(0, 0, 320, 180);
      return { id: `s${index}`, kind: 'image', name: `s${index}.png`, data: canvas.toDataURL() };
    });
    return JSON.stringify({
      version: 3,
      fps: 30,
      clips: media.map(({ id }, index) => ({
        id,
        assetId: id,
        track: 'screen',
        start: index * 60,
        duration: 60,
        offset: 0,
      })),
      zooms: [],
      muted: [],
      layout: { radius: 0, screenX: 50, screenY: 50, cameraX: 0, cameraY: 50 },
      media,
    });
  });
  await openProject(page, text);
  for (let index = 0; index < 14; index++) {
    await page.getByRole('slider', { name: 'Timeline playhead' }).fill(String(index * 60 + 30));
    await page.waitForTimeout(150);
  }
  await choose(quality(page), 'half');
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill(String(13 * 60 + 30));
  const mounted = await page.locator('[data-picture]').count();
  expect(mounted).toBeLessThan(4);
  await expect.poll(async () => (await held(page)).pictures).toBeLessThanOrEqual(mounted);
  expect((await held(page)).cursors).toBe(0); // → the stills carry no cursor
});

// A still whose decode ends after its element unmounted must not leave a picture in the worker.
test('a still decoded after its clip unmounted leaves no picture behind', async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
  // Each still decode takes 800 ms, so it lands after the seek below has unmounted its element.
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) =>
      args[0] instanceof HTMLImageElement
        ? new Promise((resolve) => setTimeout(() => resolve(decode(...args)), 800))
        : decode(...args)) as typeof createImageBitmap;
  });
  await openEditor(page);
  const text = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [320, 180];
    const paint = canvas.getContext('2d')!;
    const media = ['#ff0000', '#0000ff'].map((colour, index) => {
      paint.fillStyle = colour;
      paint.fillRect(0, 0, 320, 180);
      return { id: `s${index}`, kind: 'image', name: `s${index}.png`, data: canvas.toDataURL() };
    });
    return JSON.stringify({
      version: 3,
      fps: 30,
      clips: media.map(({ id }, index) => ({
        id,
        assetId: id,
        track: 'screen',
        start: index * 300,
        duration: 60,
        offset: 0,
      })),
      zooms: [],
      muted: [],
      layout: { radius: 0, screenX: 50, screenY: 50, cameraX: 0, cameraY: 50 },
      media,
    });
  });
  await openProject(page, text);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('330');
  await expect(page.locator('[data-picture]')).toHaveCount(1);
  await page.waitForTimeout(2000); // → every delayed decode has landed
  const mounted = await page.locator('[data-picture]').count();
  expect((await held(page)).pictures).toBeLessThanOrEqual(mounted);
});

test('a video the browser refuses a frame from does not break the preview', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const Frame = window.VideoFrame;
    const counts = { refused: 0, taken: 0 };
    Object.assign(window, { counts });
    window.VideoFrame = new Proxy(Frame, {
      construct(target, args: [CanvasImageSource], newTarget) {
        if (!(args[0] instanceof HTMLVideoElement))
          return Reflect.construct(target, args, newTarget);
        if (counts.refused < 5) {
          counts.refused++;
          throw new DOMException('Invalid source state', 'InvalidStateError');
        }
        counts.taken++;
        return Reflect.construct(target, args, newTarget);
      },
    });
  });
  await openEditor(page);
  await page.locator('body').click({ position: { x: 12, y: 100 } });
  await page.keyboard.press('l');
  const counts = () =>
    page.evaluate(
      () => (window as unknown as { counts: { refused: number; taken: number } }).counts,
    );
  // Refusals come first, then the preview keeps taking frames as the video plays.
  await expect.poll(async () => (await counts()).taken).toBeGreaterThan(3);
  expect((await counts()).refused).toBe(5);
  expect(errors).toEqual([]);
});
