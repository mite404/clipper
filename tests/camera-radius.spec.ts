import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// CLIP-22: the camera's own corner radius. A 300 x 300 camera mask beside (Side by side) or over
// (PiP) a screen whose corners keep the shared 22 px radius. White backdrop, strong shadow.
// Probes: the camera's corner, its centre, a point on its lower-left diagonal that a circle leaves
// uncovered but a square covers, and the screen's corner.
const PROBES = [
  [902, 102],
  [1050, 250],
  [933, 367],
  [12, 12],
];
const BLUE = [0, 0, 255];
const GREEN = [0, 255, 0];
const WHITE = [255, 255, 255];
const RED = [255, 0, 0];

for (const mode of ['side', 'pip'] as const) {
  // What shows through where the camera does not cover: the backdrop beside, the screen under.
  const behind = mode === 'pip' ? RED : WHITE;
  const states = {
    follows: [behind, GREEN, BLUE, WHITE],
    square: [BLUE, GREEN, BLUE, WHITE],
    circle: [behind, GREEN, behind, WHITE],
  };
  test(`the camera radius is its own in ${mode} preview, Copy frame and export, the screen keeps the shared one`, async ({
    page,
    context,
  }, info) => {
    test.setTimeout(120000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
    const fixture = await page.evaluate((mode) => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 360;
      const paint = canvas.getContext('2d')!;
      paint.fillStyle = '#ff0000';
      paint.fillRect(0, 0, 640, 360);
      const screen = canvas.toDataURL();
      paint.fillStyle = '#0000ff';
      paint.fillRect(0, 0, 120, 360);
      paint.fillStyle = '#00ff00';
      paint.fillRect(120, 0, 520, 360);
      return JSON.stringify({
        version: 3,
        fps: 30,
        clips: ['screen', 'camera'].map((track) => ({
          id: track,
          assetId: track,
          track,
          start: 0,
          duration: 12,
          offset: 0,
        })),
        zooms: [],
        muted: [],
        layout: {
          ...(mode === 'pip' && { mode }),
          radius: 22,
          fill: '#ffffff',
          shadow: 100,
          screenX: 50,
          screenY: 50,
          cameraX: 0,
          cameraY: 50,
          cameraMask: { x: 900, y: 100, width: 300, height: 300 },
        },
        media: [
          { id: 'screen', kind: 'image', name: 'screen.png', data: screen },
          { id: 'camera', kind: 'image', name: 'camera.png', data: canvas.toDataURL() },
        ],
      });
    }, mode);
    const status = page.locator('.app-footer [role="status"]');
    const open = async (buffer: Buffer) => {
      await page.getByLabel('Open local project').setInputFiles({
        name: 'radius.clipper.json',
        mimeType: 'application/json',
        buffer,
      });
      await expect(status).toContainText('Project reopened');
      await page.locator('[data-clip="camera"]').click(); // the Inspector shows its radius
    };
    const save = async () => {
      const saving = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Save project', exact: true }).click();
      return readFile((await (await saving).path())!);
    };
    const radius = page.getByRole('slider', { name: 'Camera radius' });
    const stage = page.getByTestId('screen-mask').locator('..');
    // The raw RGB under each probe, from a PNG as a base64 string, or from the clipboard.
    const pixels = (png?: Buffer) =>
      page.evaluate(
        async ({ png, probes }) => {
          const blob = png
            ? await (await fetch(`data:image/png;base64,${png}`)).blob()
            : await (await navigator.clipboard.read())[0].getType('image/png');
          const bitmap = await createImageBitmap(blob);
          const ctx = new OffscreenCanvas(1280, 720).getContext('2d')!;
          ctx.drawImage(bitmap, 0, 0, 1280, 720);
          return probes.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data).slice(0, 3));
        },
        { png: png?.toString('base64'), probes: PROBES },
      );
    const preview = () => stage.screenshot({ scale: 'css' }).then(pixels);
    const solid = (raw: number[][]) => raw.map((rgb) => rgb.map((c) => (c > 128 ? 255 : 0)));
    // The shadow darkens the lower-left diagonal point only when it follows the camera's shape.
    const shaded = (raw: number[][]) => Math.max(...raw[2]) < 225;
    const settle = async (value: number, want: number[][]) => {
      await radius.fill(String(value));
      await expect.poll(async () => solid(await preview())).toEqual(want);
    };

    await open(Buffer.from(fixture));
    await expect(page.getByTestId('camera-mask').locator('img')).toBeVisible();
    await expect(radius).toHaveValue('22'); // follows the shared radius
    await expect.poll(async () => solid(await preview())).toEqual(states.follows);
    const legacy = await save();
    expect(JSON.parse(legacy.toString()).layout).not.toHaveProperty('cameraRadius');

    await settle(0, states.square);
    const square = await save();
    expect(JSON.parse(square.toString()).layout.cameraRadius).toBe(0);
    await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
    await expect(status).toContainText('copied');
    expect(solid(await pixels())).toEqual(states.square);

    await settle(150, states.circle);
    expect(shaded(await preview())).toBe(true);
    // PiP's corner targets, editor-only, take the camera's shape: 150 of a 300 px mask is half.
    if (mode === 'pip')
      await expect(page.getByRole('button', { name: 'Camera bottom right' })).toHaveCSS(
        'border-radius',
        '50%',
      );
    const circle = await save();
    expect(JSON.parse(circle.toString()).layout.cameraRadius).toBe(150);
    await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
    await expect(status).toContainText('copied');
    const copied = await pixels();
    expect(solid(copied)).toEqual(states.circle);
    expect(shaded(copied)).toBe(true);

    const rendering = page.waitForEvent('download', { timeout: 90000 });
    await page.getByRole('button', { name: 'Export video', exact: true }).click();
    await page.getByRole('button', { name: 'Render video', exact: true }).click();
    await page.getByRole('link', { name: 'Save video', exact: true }).click({ timeout: 90000 });
    const path = info.outputPath('radius.mp4');
    await (await rendering).saveAs(path);
    const bytes = execFileSync(
      'ffmpeg',
      [
        ...['-v', 'error', '-i', path, '-vf', 'scale=1280:720', '-frames:v', '1'],
        ...['-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
      ],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    const decoded = PROBES.map(([x, y]) =>
      Array.from(bytes.subarray((y * 1280 + x) * 3, (y * 1280 + x) * 3 + 3)),
    );
    expect(solid(decoded)).toEqual(states.circle);
    expect(shaded(decoded)).toBe(true);

    // Undo is the square again, byte for byte; reopening the circle restores it.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(radius).toHaveValue('0');
    await expect.poll(async () => solid(await preview())).toEqual(states.square);
    expect(await save()).toEqual(square);
    await open(circle);
    await expect(radius).toHaveValue('150');
    await expect.poll(async () => solid(await preview())).toEqual(states.circle);

    // Back to the shared radius, the camera follows it and the field leaves the file.
    await settle(22, states.follows);
    expect(await save()).toEqual(legacy);
  });
}

// With the preview worker unavailable the DOM stage paints the picture, so its masks carry the
// radius too: the camera's own, the screen's shared one.
test('the DOM fallback stage rounds the camera by its own radius and the screen by the shared one', async ({
  page,
}) => {
  await page.route('**/preview-worker*', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const file = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const data = canvas.toDataURL();
    return JSON.stringify({
      version: 3,
      fps: 30,
      clips: ['screen', 'camera'].map((track) => ({
        ...{ id: track, assetId: track, track, start: 0, duration: 12, offset: 0 },
      })),
      zooms: [],
      muted: [],
      layout: { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 50 },
      media: [
        { id: 'screen', kind: 'image', name: 'screen.png', data },
        { id: 'camera', kind: 'image', name: 'camera.png', data },
      ],
    });
  });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'radius.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(file),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
  await page.locator('[data-clip="camera"]').click(); // the Inspector shows its radius
  const corner = (id: string) =>
    page.getByTestId(id).evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
  const radius = page.getByRole('slider', { name: 'Camera radius' });
  await expect.poll(() => corner('camera-mask')).toBe(await corner('screen-mask'));
  await radius.fill('0');
  await expect.poll(() => corner('camera-mask')).toBe(0);
  await radius.fill('110');
  await expect
    .poll(async () => (await corner('camera-mask')) / (await corner('screen-mask')))
    .toBeCloseTo(5, 1);
});
