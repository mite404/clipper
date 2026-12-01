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
    barPaint.fillStyle = 'rgba(255, 0, 255, 0.5)'; // → half opacity: layers must not blend per draw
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
    const pixels = async (picture: Blob | OffscreenCanvas | HTMLCanvasElement) => {
      const canvas = document.createElement('canvas');
      const image = picture instanceof Blob ? await createImageBitmap(picture) : picture;
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    // A frame rendered with the cursor's clock moved by `shift` timeline frames: the sharp frame
    // the cursor would be drawn in at that offset, through no blur code at all.
    const copy = (frame: number, cursorBlur?: number, shift = 0, hidden = false) =>
      renderFrameImage({
        assets: [
          {
            ...asset,
            cursor: {
              ...asset.cursor,
              offsetMs: asset.cursor.offsetMs + (shift * 1000) / 30,
              settings: { ...asset.cursor.settings, hidden },
            },
          },
        ],
        clips,
        zooms: [],
        layout: { ...base, ...(cursorBlur === undefined ? {} : { cursorBlur }) },
        width: 1920,
        frame,
      });
    // Pixels whose channels differ by more than `tolerance` levels.
    const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray, tolerance: number) => {
      let count = 0;
      for (let i = 0; i < a.length; i += 4)
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c]))) > tolerance) count++;
      return count;
    };
    const same = async (a: Blob, b: Blob) => {
      const [x, y] = [new Uint8Array(await a.arrayBuffer()), new Uint8Array(await b.arrayBuffer())];
      return x.length === y.length && x.every((v, i) => v === y[i]);
    };
    const exported = await renderVideo({
      assets: [asset],
      clips: [{ ...clips[0], duration: 6 }],
      zooms: [],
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
      // The oracle: a strength of 1 over a fast cursor is eight samples, a frame wide, centred
      // on the frame, so offsets (2i - 7) / 14. Each is a separately rendered sharp frame, and the
      // blurred frame is their mean. Eight half-opacity cursors over the grey are checked in
      // every pixel, ghosts and the unchanged backdrop, screen and empty camera panel alike.
      const frames = await Promise.all(
        Array.from({ length: 8 }, async (_, i) =>
          pixels(await copy(1, undefined, (2 * i - 7) / 14)),
        ),
      );
      const mean = new Uint8ClampedArray(blurred.length);
      for (let i = 0; i < mean.length; i++)
        mean[i] = Math.round(frames.reduce((sum, frame) => sum + frame[i], 0) / 8);
      const gone = await pixels(await copy(9, undefined, 0, true));
      const rest = await pixels(await copy(9));
      return {
        restShowsCursor: differing(rest, gone, 20),
        zeroIsAbsent: await same(await copy(1, 0), await copy(1)),
        restIsSharp: await same(await copy(9, 1), await copy(9)),
        blurredChanged: differing(blurred, sharp, 20),
        exportChanged: differing(encoded, sharp, 20),
        ghostsSeen: differing(mean, sharp, 20),
        offOracle: differing(blurred, mean, 6),
        pixels: blurred.length / 4,
      };
    } finally {
      input.dispose();
      URL.revokeObjectURL(asset.url);
    }
  });
  expect(result.restShowsCursor).toBeGreaterThan(1000); // → a sharp rest below is not a hidden cursor
  expect(result.zeroIsAbsent).toBe(true);
  expect(result.restIsSharp).toBe(true);
  expect(result.blurredChanged).toBeGreaterThan(3000);
  expect(result.exportChanged).toBeGreaterThan(3000); // → the encoded export is blurred too
  // The mean of eight sharp frames is a long trail, and Copy frame is that mean to within the
  // rounding of seven composites of 8-bit pixels: no pixel is more than 6 levels off (4 is the
  // most seen). A dropped sample moves the ghosts by 14 levels or more, so this catches it.
  expect(result.ghostsSeen).toBeGreaterThan(3000);
  expect(result.offOracle).toBe(0);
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

// A fast cursor on an upper screen layer the eye hides: that layer owns nothing, so Copy frame,
// export and preview draw no ghosts, and the shown screen below owns the frame with its own cursor.
test('draws no blurred cursor for a hidden upper screen in Copy frame, export or preview', async ({
  page,
}) => {
  test.setTimeout(90000);
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const result = await page.evaluate(async () => {
    const bunnyModule = '/node_modules/mediabunny/dist/bundles/mediabunny.mjs';
    const bunny = await import(bunnyModule);
    const { Input, BlobSource, ALL_FORMATS, CanvasSink, CanvasSource } = bunny;
    const { Output, WebMOutputFormat, BufferTarget } = bunny;
    const exportModule = '/src/export.ts';
    const mediaModule = '/src/media.ts';
    const { renderFrameImage, renderVideo } = await import(exportModule);
    const { readMedia } = await import(mediaModule);
    const bar = document.createElement('canvas');
    bar.width = 100;
    bar.height = 20;
    bar.getContext('2d')!.fillStyle = '#ff00ff';
    bar.getContext('2d')!.fillRect(0, 0, 100, 20);
    const cursor = (samples: [number, number][]) => ({
      recording: {
        version: 2,
        provider: 'native',
        samples: samples.map(([timeMs, cx]) => ({ timeMs, cx, cy: 0.5, assetId: 'bar' })),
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
    });
    // Short videos: the preview draws a cursor for video sources.
    const webm = async (color: string) => {
      const screen = document.createElement('canvas');
      screen.width = 1600;
      screen.height = 1000;
      screen.getContext('2d')!.fillStyle = color;
      screen.getContext('2d')!.fillRect(0, 0, 1600, 1000);
      const target = new BufferTarget();
      const output = new Output({ format: new WebMOutputFormat(), target });
      const video = new CanvasSource(screen, { codec: 'vp9', bitrate: 500000 });
      output.addVideoTrack(video, { frameRate: 30 });
      await output.start();
      for (let frame = 0; frame < 12; frame++) await video.add(frame / 30, 1 / 30);
      video.close();
      await output.finalize();
      const blob = new Blob([target.buffer], { type: 'video/webm' });
      const url = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.readAsDataURL(blob);
      });
      return { blob, url };
    };
    // The lower screen's cursor rests: shown alone it is one sharp copy. The upper's flies.
    const rest = cursor([
      [0, 0.3],
      [100, 0.3],
      [300, 0.3],
      [400, 0.3],
    ]);
    const fast = cursor([
      [0, 0.2],
      [100, 0.8],
      [400, 0.8],
    ]);
    const [low, high] = [await webm('#181818'), await webm('#303030')];
    const data = { lower: low.url, upper: high.url };
    const lower = { ...(await readMedia(low.blob, 'lower.webm')), cursor: rest };
    const upper = { ...(await readMedia(high.blob, 'upper.webm')), cursor: fast };
    const tracks = (hidden: boolean) => [
      { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
      {
        id: 'top',
        label: 'Screen 2',
        kind: 'visual',
        role: 'screen',
        ...(hidden ? { hidden } : {}),
      },
      { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
      { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
    ];
    const clips = [
      { id: 'a', assetId: lower.id, track: 'screen', start: 0, duration: 6, offset: 0 },
      { id: 'b', assetId: upper.id, track: 'top', start: 0, duration: 6, offset: 0 },
    ];
    const layout = {
      radius: 22,
      screenX: 25,
      screenY: 80,
      cameraX: 50,
      cameraY: 50,
      cursorBlur: 1,
    };
    const pixels = async (picture: Blob | OffscreenCanvas | HTMLCanvasElement) => {
      const canvas = document.createElement('canvas');
      const image = picture instanceof Blob ? await createImageBitmap(picture) : picture;
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
      let count = 0;
      for (let i = 0; i < a.length; i += 4)
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(a[i + c] - b[i + c]))) > 20) count++;
      return count;
    };
    const copy = (hidden: boolean, only = false) =>
      renderFrameImage({
        assets: [lower, upper],
        clips: only ? clips.slice(0, 1) : clips,
        zooms: [],
        layout,
        tracks: tracks(hidden),
        width: 1920,
        frame: 1,
      });
    const alone = await pixels(await copy(true, true));
    // A frame of an export, decoded: compared encode to encode, so the codec's edges cancel.
    const exportFrame = async (only: boolean) => {
      const exported = await renderVideo({
        assets: [lower, upper],
        clips: only ? clips.slice(0, 1) : clips,
        zooms: [],
        layout,
        tracks: tracks(true),
        muted: [],
        width: 1920,
        onProgress: () => {},
      });
      const input = new Input({ source: new BlobSource(exported), formats: ALL_FORMATS });
      try {
        const track = await input.getPrimaryVideoTrack();
        const sink = new CanvasSink(track, { width: 1920 });
        return await pixels((await sink.getCanvas(1.01 / 30)).canvas);
      } finally {
        input.dispose();
      }
    };
    try {
      const project = (hidden: boolean) =>
        JSON.stringify({
          version: 4,
          fps: 30,
          tracks: tracks(hidden),
          clips,
          zooms: [],
          layout,
          muted: [],
          media: [
            { id: lower.id, name: 'lower.webm', data: data.lower, cursor: rest },
            { id: upper.id, name: 'upper.webm', data: data.upper, cursor: fast },
          ],
        });
      return {
        shownChanged: differing(await pixels(await copy(false)), alone),
        hiddenChanged: differing(await pixels(await copy(true)), alone),
        exportChanged: differing(await exportFrame(false), await exportFrame(true)),
        hidden: project(true),
        shown: project(false),
      };
    } finally {
      URL.revokeObjectURL(lower.url);
      URL.revokeObjectURL(upper.url);
    }
  });
  expect(result.shownChanged).toBeGreaterThan(3000); // → shown, the upper screen and ghosts paint
  expect(result.hiddenChanged).toBe(0); // → exactly the lower screen and its cursor alone
  expect(result.exportChanged).toBe(0); // → exactly the lower screen's export, no trail
  const cursors = page.getByTestId('cursor-preview');
  const open = async (text: string) => {
    await page.getByLabel('Open local project').setInputFiles({
      name: 'hidden.clipper.json',
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
    await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
    await page.getByLabel('Timeline playhead', { exact: true }).fill('1');
  };
  await open(result.shown);
  await expect.poll(() => cursors.count()).toBeGreaterThan(1);
  await open(result.hidden);
  await expect.poll(() => cursors.count()).toBe(1); // → the lower screen's own resting cursor
});
