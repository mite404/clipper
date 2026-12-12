import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// CLIP-24: masks paint over the screen panel through the one drawFrame that Copy frame, export
// and the preview worker share. The screen is a still: a grey ramp from left to right with 4 px
// texture stripes over it, so a blur flattens the stripes but keeps the ramp, and a mosaic turns
// the ramp into flat steps one block wide.

const LAYOUT = { radius: 0, screenX: 50, screenY: 50, cameraX: 0, cameraY: 50 };
const RECT = { x: 0.2, y: 0.3, width: 0.4, height: 0.4 };

type Probe = { x: number; y: number }; // → fractions of the screen panel
type Rendered = {
  panel: { x: number; y: number; width: number; height: number }; // → output pixels
  camera: { scale: number; x: number; y: number };
  /** The grey level at a point: the red channel, as the ramp is grey and masks are black. */
  at: (probe: Probe) => number;
};

// Everything a check needs, computed in the page: Copy frame of the ramp still with `masks` at
// frame 15, its pixels, and the screen panel's rect in output pixels.
async function copyFrame(page: Page, masks: object[], extra: object = {}) {
  return page.evaluate(
    async ([masks, extra, layout]) => {
      const exportModule = '/src/export.ts';
      const mediaModule = '/src/media.ts';
      const stageModule = '/src/stage.ts';
      const framingModule = '/src/framing.ts';
      const { prepareFraming, framingAt } = await import(framingModule);
      const { renderFrameImage } = await import(exportModule);
      const { readMedia } = await import(mediaModule);
      const { maskRect, stageSize } = await import(stageModule);
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [1600, 1000];
      const paint = canvas.getContext('2d')!;
      for (let x = 0; x < 1600; x++) {
        const grey = Math.round((x / 1600) * 200) + (Math.floor(x / 4) % 2 ? 40 : 0);
        paint.fillStyle = `rgb(${grey}, ${grey}, ${grey})`;
        paint.fillRect(x, 0, 1, 1000);
      }
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)));
      const asset = await readMedia(blob, 'ramp.png');
      const options = {
        assets: [asset],
        clips: [{ id: 'a', assetId: asset.id, track: 'screen', start: 0, duration: 30, offset: 0 }],
        zooms: [],
        layout,
        masks,
        width: 1920,
        frame: 15,
        ...extra,
      };
      const png = await renderFrameImage(options);
      // The zoom camera at the frame, from the framing model, not the painter.
      const modelModule = '/src/timeline-model.ts';
      const { DEFAULT_TRACKS } = await import(modelModule);
      const tracks = (extra as { tracks?: unknown }).tracks ?? DEFAULT_TRACKS;
      const paths = prepareFraming(options.zooms, options.clips, [asset], layout, tracks);
      const camera = framingAt(options.zooms, paths, 15);
      URL.revokeObjectURL(asset.url);
      const bitmap = await createImageBitmap(png);
      const read = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      read.drawImage(bitmap, 0, 0);
      // The red channel, as base64: one byte a pixel crosses back to the test quickly.
      const rgba = read.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const red = new Uint8Array(rgba.length / 4).map((_, i) => rgba[i * 4]);
      let binary = '';
      for (let i = 0; i < red.length; i += 0x8000)
        binary += String.fromCharCode(...red.subarray(i, i + 0x8000));
      const scale = bitmap.width / stageSize(layout).width;
      const stage = maskRect('screen', layout);
      return {
        width: bitmap.width,
        red: btoa(binary),
        camera,
        panel: {
          x: stage.x * scale,
          y: stage.y * scale,
          width: stage.width * scale,
          height: stage.height * scale,
        },
      };
    },
    [masks, extra, LAYOUT] as const,
  );
}

const rendered = async (page: Page, masks: object[], extra?: object): Promise<Rendered> => {
  const { width, red, panel, camera } = await copyFrame(page, masks, extra);
  const grey = Buffer.from(red, 'base64');
  const at = ({ x, y }: Probe) => {
    const [px, py] = [
      Math.round(panel.x + x * panel.width),
      Math.round(panel.y + y * panel.height),
    ];
    return grey[py * width + px];
  };
  return { panel, at, camera };
};

// A row of grey levels across the middle of RECT, inset by `inset` panel fractions on each side.
const row = (image: Rendered, inset = 0.02) => {
  const out: number[] = [];
  const [from, to] = [RECT.x + inset, RECT.x + RECT.width - inset];
  for (let x = from; x <= to; x += 1 / image.panel.width)
    out.push(image.at({ x, y: RECT.y + RECT.height / 2 }));
  return out;
};
const jumps = (values: number[], over: number) =>
  values.slice(1).filter((value, i) => Math.abs(value - values[i]) > over).length;
const runs = (values: number[]) => {
  const lengths = [1];
  for (let i = 1; i < values.length; i++)
    if (values[i] === values[i - 1]) lengths[lengths.length - 1]++;
    else lengths.push(1);
  return lengths;
};
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const inside: Probe = { x: RECT.x + RECT.width / 2, y: RECT.y + RECT.height / 2 };
const outside: Probe = { x: 0.85, y: 0.15 };

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('solid covers its rect at its opacity and leaves the rest of the panel', async ({ page }) => {
  const sharp = await rendered(page, []);
  const full = await rendered(page, [
    { id: 'm', kind: 'solid', start: 0, duration: 30, ...RECT, opacity: 1 },
  ]);
  const half = await rendered(page, [
    { id: 'm', kind: 'solid', start: 0, duration: 30, ...RECT, opacity: 0.5 },
  ]);
  expect(full.at(inside)).toBe(0);
  expect(Math.abs(half.at(inside) - sharp.at(inside) / 2)).toBeLessThanOrEqual(2);
  expect(full.at(outside)).toBe(sharp.at(outside));
  // Off its frames it paints nothing.
  const later = await rendered(
    page,
    [{ id: 'm', kind: 'solid', start: 20, duration: 10, ...RECT, opacity: 1 }],
    {},
  );
  expect(later.at(inside)).toBe(sharp.at(inside));
});

test('blur flattens the texture under its rect and keeps the ramp', async ({ page }) => {
  const sharp = row(await rendered(page, []));
  const blurred = row(
    await rendered(page, [
      { id: 'm', kind: 'blur', start: 0, duration: 30, ...RECT, strength: 0.02 },
    ]),
  );
  expect(jumps(sharp, 20)).toBeGreaterThan(50); // → the 4 px stripes
  expect(jumps(blurred, 20)).toBe(0);
  expect(Math.abs(mean(blurred) - mean(sharp))).toBeLessThan(6);
  expect(blurred.at(-1)! - blurred[0]).toBeGreaterThan(30); // → the ramp survives
});

test('mosaic turns its rect into flat blocks one strength wide', async ({ page }) => {
  const image = await rendered(page, [
    { id: 'm', kind: 'pixelate', start: 0, duration: 30, ...RECT, strength: 0.02 },
  ]);
  const block = 0.02 * image.panel.width; // → output pixels
  // Whole blocks only: the first and last runs may be cut by the inset.
  const lengths = runs(row(image)).slice(1, -1);
  expect(lengths.length).toBeGreaterThan(5);
  for (const length of lengths) expect(Math.abs(length - block)).toBeLessThanOrEqual(1.5);
});

test('overlapping spotlights dim only outside them all, at the strongest opacity', async ({
  page,
}) => {
  const sharp = await rendered(page, []);
  const a = { x: 0.1, y: 0.1, width: 0.4, height: 0.4 };
  const b = { x: 0.3, y: 0.3, width: 0.4, height: 0.4 };
  const lit = await rendered(page, [
    { id: 'a', kind: 'spotlight', start: 0, duration: 30, ...a, opacity: 0.5 },
    { id: 'b', kind: 'spotlight', start: 0, duration: 30, ...b, opacity: 0.8 },
  ]);
  for (const probe of [
    { x: 0.2, y: 0.2 }, // → only in a
    { x: 0.6, y: 0.6 }, // → only in b
    { x: 0.4, y: 0.4 }, // → in both
  ])
    expect(lit.at(probe), JSON.stringify(probe)).toBe(sharp.at(probe));
  for (const probe of [outside, { x: 0.05, y: 0.9 }]) {
    const expected = Math.round(sharp.at(probe) * 0.2);
    expect(Math.abs(lit.at(probe) - expected), JSON.stringify(probe)).toBeLessThanOrEqual(2);
  }
});

test('a mask follows the zoom camera with the content it covers', async ({ page }) => {
  const mask = { id: 'm', kind: 'solid', start: 0, duration: 30, ...RECT, opacity: 1 };
  const zoom = { id: 'z', start: 0, duration: 30, scale: 2, x: 50, y: 50, instant: true };
  const still = await rendered(page, [mask]);
  const zoomed = await rendered(page, [mask], { zooms: [zoom] });
  const { scale, x, y } = zoomed.camera;
  expect(scale).toBe(2);
  // Where the camera moves a panel point, as stage.ts's cameraTransform places the content.
  const moved = (p: Probe) => ({
    x: (1 - scale) / 2 + x / 100 + p.x * scale,
    y: (1 - scale) / 2 + y / 100 + p.y * scale,
  });
  // The rect scaled and moved: black just inside its far corner, content just outside it, where
  // the still frame shows content too.
  const corner = { x: RECT.x + RECT.width, y: RECT.y + RECT.height };
  expect(zoomed.at(moved({ x: corner.x - 0.01, y: corner.y - 0.01 }))).toBe(0);
  expect(zoomed.at(moved({ x: corner.x + 0.01, y: corner.y + 0.01 }))).toBeGreaterThan(20);
  expect(still.at({ x: corner.x - 0.01, y: corner.y - 0.01 })).toBe(0);
  expect(still.at({ x: corner.x + 0.01, y: corner.y + 0.01 })).toBeGreaterThan(20);
});

test('a hidden screen layer shows no mask', async ({ page }) => {
  const tracks = [
    { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen', hidden: true },
    { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
  ];
  const bare = await rendered(page, [], { tracks });
  const masked = await rendered(
    page,
    [{ id: 'm', kind: 'solid', start: 0, duration: 30, ...RECT, opacity: 1 }],
    { tracks },
  );
  expect(masked.at(inside)).toBe(bare.at(inside));
});

test('export redacts the same rect as Copy frame', async ({ page }) => {
  test.setTimeout(90000);
  const mask = { id: 'm', kind: 'solid', start: 0, duration: 30, ...RECT, opacity: 1 };
  const copy = await rendered(page, [mask]);
  const probes = [inside, outside, { x: RECT.x + 0.01, y: RECT.y + 0.01 }];
  const exported = await page.evaluate(
    async ([mask, layout, probes, panel]) => {
      const bunnyModule = '/node_modules/mediabunny/dist/bundles/mediabunny.mjs';
      const exportModule = '/src/export.ts';
      const mediaModule = '/src/media.ts';
      const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await import(bunnyModule);
      const { renderVideo } = await import(exportModule);
      const { readMedia } = await import(mediaModule);
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [1600, 1000];
      const paint = canvas.getContext('2d')!;
      for (let x = 0; x < 1600; x++) {
        const grey = Math.round((x / 1600) * 200) + (Math.floor(x / 4) % 2 ? 40 : 0);
        paint.fillStyle = `rgb(${grey}, ${grey}, ${grey})`;
        paint.fillRect(x, 0, 1, 1000);
      }
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)));
      const asset = await readMedia(blob, 'ramp.png');
      const video = await renderVideo({
        assets: [asset],
        clips: [{ id: 'a', assetId: asset.id, track: 'screen', start: 0, duration: 30, offset: 0 }],
        zooms: [],
        layout,
        masks: [mask],
        muted: [],
        width: 1920,
        onProgress: () => {},
      });
      URL.revokeObjectURL(asset.url);
      const input = new Input({ source: new BlobSource(video), formats: ALL_FORMATS });
      try {
        const track = await input.getPrimaryVideoTrack();
        const frame = (await new CanvasSink(track, { width: 1920 }).getCanvas(15.01 / 30)).canvas;
        const read = new OffscreenCanvas(frame.width, frame.height).getContext('2d')!;
        read.drawImage(frame, 0, 0);
        return probes.map(({ x, y }) => {
          const px = Math.round(panel.x + x * panel.width);
          const py = Math.round(panel.y + y * panel.height);
          return read.getImageData(px, py, 1, 1).data[0];
        });
      } finally {
        input.dispose();
      }
    },
    [mask, LAYOUT, probes, copy.panel] as const,
  );
  // The encoder blurs edges by a few levels; the probes sit well inside their regions.
  probes.forEach((probe, i) =>
    expect(Math.abs(exported[i] - copy.at(probe)), JSON.stringify(probe)).toBeLessThanOrEqual(12),
  );
  expect(exported[0]).toBeLessThanOrEqual(12);
});

// A version 6 project of one flat grey still on the screen lane for 90 frames, with `masks`.
const stillProject = (page: Page, masks: object[]) =>
  page.evaluate(
    ([masks, layout]) => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [640, 360];
      const paint = canvas.getContext('2d')!;
      paint.fillStyle = '#c0c0c0';
      paint.fillRect(0, 0, 640, 360);
      return JSON.stringify({
        version: 6,
        fps: 30,
        tracks: [
          { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
          { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
          { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
          { id: 'music', label: 'Music', kind: 'audio', gain: 0.35 },
        ],
        clips: [{ id: 'a', assetId: 'still', track: 'screen', start: 0, duration: 90, offset: 0 }],
        zooms: [],
        masks,
        muted: [],
        layout,
        media: [{ id: 'still', kind: 'image', name: 'still.png', data: canvas.toDataURL() }],
      });
    },
    [masks, LAYOUT] as const,
  );

// Opens a project file's text and waits for it to land.
async function openProject(page: Page, text: string) {
  // Replacing an open project asks first; a second open adds a second listener, so either may answer.
  page.on('dialog', (dialog) => void dialog.accept().catch(() => {}));
  await page.getByLabel('Open local project').setInputFiles({
    name: 'masks.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
}

// The preview's grey level at a panel point, read off the screen.
async function previewLevel(page: Page, { x, y }: Probe) {
  const box = (await page.getByTestId('screen-mask').boundingBox())!;
  const clip = { x: box.x + x * box.width, y: box.y + y * box.height, width: 1, height: 1 };
  const png = await page.screenshot({ clip });
  return page.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const read = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    read.drawImage(bitmap, 0, 0);
    return read.getImageData(0, 0, 1, 1).data[0];
  }, png.toString('base64'));
}

test('the preview paints the masks of a reopened version 6 project, and saves them back', async ({
  page,
}) => {
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const masks = [{ id: 'm', kind: 'solid', start: 0, duration: 90, ...RECT, opacity: 1 }];
  await openProject(page, await stillProject(page, masks));
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('30');
  const level = (probe: Probe) => previewLevel(page, probe);
  await expect.poll(() => level(inside)).toBeLessThanOrEqual(8);
  expect(await level(outside)).toBeGreaterThan(150);
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const saved = JSON.parse(await readFile((await (await saving).path())!, 'utf8'));
  expect(saved).toMatchObject({ version: 6, masks });
});

test('a saved range keeps a two-frame spotlight exactly, never opening it over the next one', async ({
  page,
}) => {
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  // The review's case: opaque spotlights on the left half over [30, 60) and the right over [60, 90),
  // and the range 58..79, which keeps 2 frames of the left one.
  const spot = (id: string, start: number, x: number) => ({
    id,
    kind: 'spotlight',
    start,
    duration: 30,
    x,
    y: 0,
    width: 0.5,
    height: 1,
    opacity: 1,
  });
  await openProject(page, await stillProject(page, [spot('left', 30, 0), spot('right', 60, 0.5)]));
  const playhead = page.getByRole('slider', { name: 'Timeline playhead' });
  await page.getByTestId('track-screen').getByRole('button').first().click();
  await playhead.fill('58');
  await page.keyboard.press('i');
  await playhead.fill('79');
  await page.keyboard.press('o');
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save range', exact: true }).click();
  const range = await readFile((await (await saving).path())!, 'utf8');
  const saved = JSON.parse(range) as { masks: { id: string; start: number; duration: number }[] };
  expect(saved.masks.map((m) => [m.id, m.start, m.duration])).toEqual([
    ['left', 0, 2],
    ['right', 2, 20],
  ]);

  // Reopened, frame 2 is the right spotlight's alone and frame 1 still the left one's.
  await openProject(page, range);
  const [left, right] = [
    { x: 0.25, y: 0.5 },
    { x: 0.75, y: 0.5 },
  ];
  await playhead.fill('2');
  await expect.poll(() => previewLevel(page, right)).toBeGreaterThan(150);
  expect(await previewLevel(page, left)).toBeLessThanOrEqual(8);
  await playhead.fill('1');
  await expect.poll(() => previewLevel(page, left)).toBeGreaterThan(150);
  expect(await previewLevel(page, right)).toBeLessThanOrEqual(8);
});

// drawFrame of a screen panel showing `image` (a flat colour, or 4 px stripes of two) over a
// `fill` backdrop, with `masks`. Returns the RGB of every pixel the panel's rounded outline and a
// mask's rect cover fully, mask by mask: the pixels a mask paints and owns outright.
type PanelCase = { fill: string; image: string[]; radius: number; masks: object[] };
const panelFrame = (page: Page, input: PanelCase) =>
  page.evaluate(async ({ fill, image, radius, masks }) => {
    const exportModule = '/src/export.ts';
    const stageModule = '/src/stage.ts';
    const modelModule = '/src/timeline-model.ts';
    const { drawFrame } = await import(exportModule);
    const { maskRect, stageSize } = await import(stageModule);
    const { DEFAULT_TRACKS } = await import(modelModule);
    const layout = { radius, screenX: 50, screenY: 50, cameraX: 0, cameraY: 50, fill };
    const stage = stageSize(layout);
    const canvas = new OffscreenCanvas(stage.width, stage.height);
    const picture = new OffscreenCanvas(64, 64);
    const ink = picture.getContext('2d')!;
    for (let x = 0; x < 64; x += 4) {
      ink.fillStyle = image[(x / 4) % image.length];
      ink.fillRect(x, 0, 4, 64);
    }
    const layer = { track: 'screen', image: picture, sizing: {} };
    const context = canvas.getContext('2d')!;
    drawFrame(context, layout, DEFAULT_TRACKS, { scale: 1, x: 0, y: 0 }, [layer], [], masks);
    const panel = maskRect('screen', layout);
    // Covered pixels are the ones a change of backdrop alone leaves alone, with no masks.
    const bare = (backdrop: string) => {
      const plain = new OffscreenCanvas(stage.width, stage.height).getContext('2d')!;
      const flat = { ...layout, fill: backdrop };
      drawFrame(plain, flat, DEFAULT_TRACKS, { scale: 1, x: 0, y: 0 }, [layer], [], []);
      return new Uint32Array(plain.getImageData(0, 0, stage.width, stage.height).data.buffer);
    };
    const [onRed, onGreen] = [bare('#ff0000'), bare('#00ff00')];
    const covered = (x: number, y: number) =>
      onRed[y * stage.width + x] === onGreen[y * stage.width + x];
    const rgba = context.getImageData(0, 0, stage.width, stage.height).data;
    return (masks as { x: number; y: number; width: number; height: number }[]).map((mask) => {
      const [x0, y0] = [panel.x + mask.x * panel.width, panel.y + mask.y * panel.height];
      const [x1, y1] = [x0 + mask.width * panel.width, y0 + mask.height * panel.height];
      const out: number[][] = [];
      for (let y = Math.ceil(y0); y + 1 <= y1; y++)
        for (let x = Math.ceil(x0); x + 1 <= x1; x++)
          if (covered(x, y))
            out.push([...rgba.subarray((y * stage.width + x) * 4, (y * stage.width + x) * 4 + 3)]);
      return out;
    });
  }, input);

const BLUE = [35, 121, 171];
// How many pixels differ between two runs; a count keeps a failure readable.
const differing = (a: number[][], b: number[][]) =>
  a.filter((rgb, i) => rgb.some((v, c) => v !== b[i]?.[c])).length;
const mask = (kind: string, rect: object, extra: object) => ({
  id: `${kind}-${JSON.stringify(rect)}`,
  kind,
  start: 0,
  duration: 30,
  ...rect,
  ...extra,
});
// The reviewers' probes: the right straight edge and the top-left rounded corner.
const EDGE = { x: 0.87, y: 0.3, width: 0.13, height: 0.4 };
const CORNER = { x: 0, y: 0, width: 0.2, height: 0.2 };

// Blur and mosaic sample only the screen panel: the backdrop around it, and behind its rounded
// corners, never reaches the masked pixels. Only the backdrop changes between the two frames.
test('blur and mosaic read no backdrop at the panel edge or a rounded corner', async ({ page }) => {
  for (const kind of ['blur', 'pixelate']) {
    const masks = [EDGE, CORNER].map((rect) => mask(kind, rect, { strength: 0.1 }));
    const image = ['#ffffff', '#2379ab'];
    const red = await panelFrame(page, { fill: '#ff0000', image, radius: 22, masks });
    const green = await panelFrame(page, { fill: '#00ff00', image, radius: 22, masks });
    expect(red.flat().length).toBeGreaterThan(1000);
    expect(differing(green.flat(), red.flat()), kind).toBe(0);
  }
});

// A flat panel has nothing to hide, so blur and mosaic leave it exactly its colour, up to its
// straight edge and its rounded corner, at the weakest and the strongest setting: no edge pixel
// takes its colour from the backdrop or from coverage too thin to carry one.
test('blur and mosaic keep a flat panel its exact colour at its edges', async ({ page }) => {
  for (const kind of ['blur', 'pixelate'])
    for (const strength of [0.005, 0.1]) {
      const masks = [EDGE, CORNER].map((rect) => mask(kind, rect, { strength }));
      const image = ['#2379ab'];
      const frame = await panelFrame(page, { fill: '#ff00ff', image, radius: 30, masks });
      for (const pixels of frame) {
        expect(pixels.length).toBeGreaterThan(100);
        const wrong = pixels.filter((rgb) => rgb.some((v, i) => v !== BLUE[i]));
        expect(wrong.slice(0, 3), `${kind} at ${strength}`).toEqual([]);
      }
    }
});

// Each mask samples the panel as the masks before it left it: a mosaic over an opaque solid
// stays black, whatever the picture under the solid was.
test('a mask samples the panel after the masks before it', async ({ page }) => {
  const masks = [
    mask('blur', { x: 0, y: 0, width: 0.1, height: 1 }, { strength: 0.1 }),
    mask('solid', { x: 0.2, y: 0.2, width: 0.6, height: 0.6 }, { opacity: 1 }),
    mask('pixelate', { x: 0.3, y: 0.3, width: 0.4, height: 0.4 }, { strength: 0.005 }),
  ];
  const flat = await panelFrame(page, { fill: '#ff0000', image: ['#2379ab'], radius: 30, masks });
  const stripes = await panelFrame(page, {
    fill: '#ff0000',
    image: ['#ffffff', '#ff00ff'],
    radius: 30,
    masks,
  });
  expect(stripes[2].length).toBe(flat[2].length);
  expect(differing(stripes[2], flat[2])).toBe(0);
  expect(flat[2].filter((rgb) => rgb.some((v) => v !== 0)).slice(0, 3)).toEqual([]);
});
