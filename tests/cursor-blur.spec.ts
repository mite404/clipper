import { expect, test } from '@playwright/test';

// A still screen with a cursor that crosses 60% of it in three frames, then rests. Frame 1 is
// mid-flight and frame 9 is at rest.
test('blurs a fast cursor alike in Copy frame and export, and leaves still and off frames sharp', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const bunnyModule = '/node_modules/mediabunny/dist/bundles/mediabunny.mjs';
    const exportModule = '/src/export.ts';
    const mediaModule = '/src/media.ts';
    const { Input, BlobSource, ALL_FORMATS, CanvasSink } = await import(bunnyModule);
    const { renderFrameImage, renderVideo } = await import(exportModule);
    const { readMedia } = await import(mediaModule);
    const screen = document.createElement('canvas');
    screen.width = 1600;
    screen.height = 1000;
    const paint = screen.getContext('2d')!;
    paint.fillStyle = '#181818';
    paint.fillRect(0, 0, 1600, 1000);
    const bar = document.createElement('canvas');
    bar.width = 100;
    bar.height = 20;
    const barPaint = bar.getContext('2d')!;
    barPaint.fillStyle = '#ff00ff';
    barPaint.fillRect(0, 0, 100, 20);
    const asset = {
      ...(await readMedia(
        await new Promise<Blob>((resolve) => screen.toBlob((b) => resolve(b!), 'image/png')),
        'screen.png',
      )),
      cursor: {
        recording: {
          version: 2,
          provider: 'native',
          samples: [
            { timeMs: 0, cx: 0.2, cy: 0.5, assetId: 'bar' },
            { timeMs: 100, cx: 0.8, cy: 0.5, assetId: 'bar' },
            { timeMs: 300, cx: 0.8, cy: 0.5, assetId: 'bar' },
            { timeMs: 400, cx: 0.8, cy: 0.5, assetId: 'bar' },
          ],
          assets: [
            {
              id: 'bar',
              platform: 'synthetic',
              imageDataUrl: bar.toDataURL(),
              width: 100,
              height: 20,
              hotspotX: 4.5,
              hotspotY: 2.5,
            },
          ],
        },
        offsetMs: 0,
        settings: { mode: 'raw', size: 2, hidden: false, hideIdle: false },
      },
    };
    const clips = [
      { id: 'a', assetId: asset.id, track: 'screen', start: 0, duration: 12, offset: 0 },
    ];
    const base = { radius: 22, screenX: 25, screenY: 80, cameraX: 50, cameraY: 50 };
    const options = { assets: [asset], clips, zooms: [] };
    const pixels = async (picture: Blob | OffscreenCanvas | HTMLCanvasElement) => {
      const canvas = document.createElement('canvas');
      const image = picture instanceof Blob ? await createImageBitmap(picture) : picture;
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const copy = (frame: number, cursorBlur?: number) =>
      renderFrameImage({
        ...options,
        layout: { ...base, ...(cursorBlur === undefined ? {} : { cursorBlur }) },
        width: 1920,
        frame,
      });
    // Pixels that are neither the screen's grey nor the cursor's magenta: blended ones.
    const mixed = (data: Uint8ClampedArray) => {
      let count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] > 60 && data[i] < 220 && data[i + 1] < 20 && data[i + 2] > 60) count++;
      return count;
    };
    const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let total = 0;
      for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
      return total / a.length;
    };
    const same = async (a: Blob, b: Blob) => {
      const [x, y] = [new Uint8Array(await a.arrayBuffer()), new Uint8Array(await b.arrayBuffer())];
      return x.length === y.length && x.every((v, i) => v === y[i]);
    };
    const exported = await renderVideo({
      ...options,
      clips: [{ ...clips[0], duration: 6 }],
      layout: { ...base, cursorBlur: 1 },
      muted: [],
      width: 1920,
      onProgress: () => {},
    });
    const input = new Input({ source: new BlobSource(exported), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      const sink = new CanvasSink(track, { width: 1920 });
      const encoded = await pixels((await sink.getCanvas(1.01 / 30)).canvas);
      const sharp = await pixels(await copy(1));
      const blurred = await pixels(await copy(1, 1));
      const rest = await pixels(await copy(9));
      return {
        restShowsCursor: rest.some((v, i) => i % 4 === 2 && v > 200),
        zeroIsAbsent: await same(await copy(1, 0), await copy(1)),
        restIsSharp: await same(await copy(9, 1), await copy(9)),
        sharpMixed: mixed(sharp),
        blurredMixed: mixed(blurred),
        exportMixed: mixed(encoded),
        exportVsBlurred: difference(encoded, blurred),
        exportVsSharp: difference(encoded, sharp),
      };
    } finally {
      input.dispose();
      URL.revokeObjectURL(asset.url);
    }
  });
  expect(result.restShowsCursor).toBe(true); // → so a sharp rest below is not a hidden cursor
  expect(result.zeroIsAbsent).toBe(true);
  expect(result.restIsSharp).toBe(true);
  expect(result.sharpMixed).toBeLessThan(700);
  expect(result.blurredMixed).toBeGreaterThan(3000);
  expect(result.exportMixed).toBeGreaterThan(3000);
  // The encoder is lossy, so export is near Copy frame's ghosts, and nearer them than to a sharp frame.
  expect(result.exportVsBlurred).toBeLessThan(result.exportVsSharp / 3);
});

test('previews a fast cursor as several faint copies, and a resting or unblurred one as one', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const project = await page.evaluate(async () => {
    const bunnyModule = '/node_modules/mediabunny/dist/bundles/mediabunny.mjs';
    const { Output, WebMOutputFormat, BufferTarget, CanvasSource } = await import(bunnyModule);
    const screen = document.createElement('canvas');
    screen.width = 1600;
    screen.height = 1000;
    const paint = screen.getContext('2d')!;
    paint.fillStyle = '#181818';
    paint.fillRect(0, 0, 1600, 1000);
    const target = new BufferTarget();
    const output = new Output({ format: new WebMOutputFormat(), target });
    const video = new CanvasSource(screen, { codec: 'vp9', bitrate: 500000 });
    output.addVideoTrack(video, { frameRate: 30 });
    await output.start();
    for (let frame = 0; frame < 12; frame++) await video.add(frame / 30, 1 / 30);
    video.close();
    await output.finalize();
    const data = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(new Blob([target.buffer], { type: 'video/webm' }));
    });
    const bar = document.createElement('canvas');
    bar.width = 100;
    bar.height = 20;
    const barPaint = bar.getContext('2d')!;
    barPaint.fillStyle = '#ff00ff';
    barPaint.fillRect(0, 0, 100, 20);
    const cursor = {
      recording: {
        version: 2,
        provider: 'native',
        samples: [
          { timeMs: 0, cx: 0.2, cy: 0.5, assetId: 'bar' },
          { timeMs: 100, cx: 0.8, cy: 0.5, assetId: 'bar' },
          { timeMs: 300, cx: 0.8, cy: 0.5, assetId: 'bar' },
          { timeMs: 400, cx: 0.8, cy: 0.5, assetId: 'bar' },
        ],
        assets: [
          {
            id: 'bar',
            platform: 'synthetic',
            imageDataUrl: bar.toDataURL(),
            width: 100,
            height: 20,
            hotspotX: 4.5,
            hotspotY: 2.5,
          },
        ],
      },
      offsetMs: 0,
      settings: { mode: 'raw', size: 2, hidden: false, hideIdle: false },
    };
    const layout = { radius: 22, screenX: 25, screenY: 80, cameraX: 50, cameraY: 50 };
    const text = (cursorBlur?: number) =>
      JSON.stringify({
        version: 2,
        fps: 30,
        clips: [{ id: 'a', assetId: 'screen', track: 'screen', start: 0, duration: 12, offset: 0 }],
        zooms: [],
        layout: { ...layout, ...(cursorBlur === undefined ? {} : { cursorBlur }) },
        muted: [],
        media: [{ id: 'screen', name: 'screen.webm', data, cursor }],
      });
    return { off: text(), on: text(1) };
  });
  const cursors = page.getByTestId('cursor-preview');
  const open = async (text: string, frame: string) => {
    await page.getByLabel('Open local project').setInputFiles({
      name: 'blur.clipper.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
    await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
    await page.getByLabel('Timeline playhead', { exact: true }).fill(frame);
  };
  await open(project.off, '1');
  await expect.poll(() => cursors.count()).toBe(1);
  await open(project.on, '1');
  await expect.poll(() => cursors.count()).toBeGreaterThan(1);
  await page.getByLabel('Timeline playhead', { exact: true }).fill('9');
  await expect.poll(() => cursors.count()).toBe(1);
  await open(project.off, '1');
  await expect.poll(() => cursors.count()).toBe(1);
});
