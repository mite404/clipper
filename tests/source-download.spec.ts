import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

test('downloads the selected original bytes by pointer and keyboard before and after reopen', async ({
  page,
}, info) => {
  const muxed = info.outputPath('Screen with audio.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    'public/media/landscape.mp4',
    '-i',
    'tests/fixtures/jfk.m4a',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c',
    'copy',
    '-t',
    '1',
    muxed,
  ]);
  const sources = [
    { name: 'Screen with audio.mp4', bytes: await readFile(muxed), mimeType: 'video/mp4' },
    { name: 'Voice.wav', bytes: await readFile('public/media/voice.wav'), mimeType: 'audio/wav' },
  ];
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30_000 });
  await page
    .getByLabel('Import local media')
    .setInputFiles(sources.map(({ name, bytes, mimeType }) => ({ name, buffer: bytes, mimeType })));
  await expect(page.getByTestId('media-status')).toHaveText('6 assets ready');

  const checkDownloads = async () => {
    for (const { name, bytes } of sources) {
      await page.getByRole('button', { name: `Select ${name}`, exact: true }).click();
      const link = page.getByRole('link', { name: 'Download original', exact: true });
      await expect(link).toBeVisible();
      const started = page.waitForEvent('download');
      if (name.endsWith('.mp4')) await link.click();
      else await link.press('Enter');
      const downloaded = await started;
      expect(downloaded.suggestedFilename()).toBe(name);
      expect(await readFile(await downloaded.path())).toEqual(bytes);
    }
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  };
  await checkDownloads();

  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const saved = await saving;
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30_000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: saved.suggestedFilename(),
    buffer: await readFile(await saved.path()),
    mimeType: 'application/json',
  });
  await expect(page.getByTestId('media-status')).toHaveText('6 assets ready');
  await checkDownloads();
});

// CLIP-42: each stream of a muxed source downloads as its own file, its packets copied (the
// streamhash equals the source stream's) and its start kept, named from the file's own tracks.
const ffprobe = (file: string) =>
  JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString(),
  ).streams as { codec_name: string; start_time: string }[];
const streamhash = (file: string, map: string) =>
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-map',
    map,
    '-c',
    'copy',
    '-f',
    'streamhash',
    '-hash',
    'md5',
    '-',
  ])
    .toString()
    .trim()
    .split('=')
    .pop();
// An MPEG-TS H.264 stream's hash without its start codes: mediabunny writes every start code as
// 4 bytes, where ffmpeg wrote some as 3, so its packets are the same NAL units framed differently.
// Remuxed to MP4, both are length-prefixed and hash alike exactly when the NAL units do.
const nalHash = (file: string, map: string) => {
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    file,
    '-map',
    map,
    '-c',
    'copy',
    `${file}.mp4`,
  ]);
  return streamhash(`${file}.mp4`, '0:0');
};

test('extracts each stream of a muxed source as its own copied file, keeping its start', async ({
  page,
}, info) => {
  const mux = info.outputPath('Screen mux.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    'public/media/landscape.mp4',
    '-i',
    'tests/fixtures/jfk.m4a',
    '-itsoffset',
    '0.5',
    '-i',
    'public/media/voice.wav',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-map',
    '2:a:0',
    '-c:v',
    'copy',
    '-c:a:0',
    'copy',
    '-c:a:1',
    'aac',
    '-metadata:s:a:0',
    'title=Mic',
    '-metadata:s:a:1',
    'title=System',
    '-t',
    '2',
    mux,
  ]);
  const webm = info.outputPath('Webm mux.webm');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    'public/media/landscape.mp4',
    '-i',
    'tests/fixtures/jfk.m4a',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c:v',
    'libvpx-vp9',
    '-deadline',
    'realtime',
    '-b:v',
    '200k',
    '-c:a',
    'libopus',
    '-t',
    '1',
    webm,
  ]);
  const ts = info.outputPath('Ts mux.ts');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    'public/media/landscape.mp4',
    '-i',
    'tests/fixtures/jfk.m4a',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-c',
    'copy',
    '-t',
    '1',
    ts,
  ]);
  const silent = info.outputPath('Silent.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    'public/media/landscape.mp4',
    '-map',
    '0:v:0',
    '-c',
    'copy',
    '-t',
    '1',
    silent,
  ]);
  const source = ffprobe(mux);
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Import local media').setInputFiles([
    { name: 'Screen mux.mp4', buffer: await readFile(mux), mimeType: 'video/mp4' },
    { name: 'Webm mux.webm', buffer: await readFile(webm), mimeType: 'video/webm' },
    { name: 'Ts mux.ts', buffer: await readFile(ts), mimeType: 'video/mp2t' },
    { name: 'Silent.mp4', buffer: await readFile(silent), mimeType: 'video/mp4' },
    { name: 'Voice.wav', buffer: await readFile('public/media/voice.wav'), mimeType: 'audio/wav' },
  ]);
  const select = (name: string) =>
    page.getByRole('button', { name: `Select ${name}`, exact: true }).click();
  const streams = page.getByRole('group', { name: 'Extract streams' });

  await select('Screen mux.mp4');
  await expect(streams.getByRole('button')).toHaveText([
    'Video',
    'Audio 1 · Mic',
    'Audio 2 · System',
  ]);
  for (const [label, name, map, at] of [
    ['Video', 'Screen mux (video).mp4', '0:v:0', 0],
    ['Audio 1 · Mic', 'Screen mux (audio 1 · Mic).m4a', '0:a:0', 1],
    ['Audio 2 · System', 'Screen mux (audio 2 · System).m4a', '0:a:1', 2],
  ] as const) {
    const button = streams.getByRole('button', { name: label, exact: true });
    const downloading = page.waitForEvent('download');
    // One by keyboard, the rest by pointer.
    if (at === 1) {
      await button.focus();
      await page.keyboard.press('Enter');
    } else await button.click();
    const file = await downloading;
    expect(file.suggestedFilename()).toBe(name);
    const path = (await file.path())!;
    const [stream, ...rest] = ffprobe(path);
    expect(rest).toEqual([]);
    expect(stream.codec_name).toBe(source[at].codec_name);
    expect(streamhash(path, '0:0')).toBe(streamhash(mux, map));
    expect(Number(stream.start_time)).toBeCloseTo(Number(source[at].start_time), 2);
  }
  expect(Number(source[2].start_time)).toBeGreaterThan(0.4);

  await select('Webm mux.webm');
  const opus = page.waitForEvent('download');
  await streams.getByRole('button', { name: 'Audio 1', exact: true }).click();
  const webmAudio = await opus;
  expect(webmAudio.suggestedFilename()).toBe('Webm mux (audio 1).webm');
  expect(ffprobe((await webmAudio.path())!).map((s) => s.codec_name)).toEqual(['opus']);
  expect(streamhash((await webmAudio.path())!, '0:0')).toBe(streamhash(webm, '0:a:0'));

  // MPEG-TS copies into MPEG-TS, keeping its start time.
  await select('Ts mux.ts');
  await expect(streams.getByRole('button')).toHaveText(['Video', 'Audio 1']);
  const tsSource = ffprobe(ts);
  for (const [label, name, map, at] of [
    ['Video', 'Ts mux (video).ts', '0:v:0', 0],
    ['Audio 1', 'Ts mux (audio 1).ts', '0:a:0', 1],
  ] as const) {
    const downloading = page.waitForEvent('download');
    await streams.getByRole('button', { name: label, exact: true }).click();
    const file = await downloading;
    expect(file.suggestedFilename()).toBe(name);
    const path = (await file.path())!;
    const [stream, ...rest] = ffprobe(path);
    expect(rest).toEqual([]);
    expect(stream.codec_name).toBe(tsSource[at].codec_name);
    if (at === 0) expect(nalHash(path, '0:0')).toBe(nalHash(ts, map));
    else expect(streamhash(path, '0:0')).toBe(streamhash(ts, map));
    expect(Number(stream.start_time)).toBeCloseTo(Number(tsSource[at].start_time), 2);
  }

  // One stream is already its own file: only Download original.
  for (const name of ['Silent.mp4', 'Voice.wav']) {
    await select(name);
    await expect(page.getByRole('link', { name: 'Download original', exact: true })).toBeVisible();
    await expect(streams).toHaveCount(0);
  }
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('a long unbroken track name wraps inside a 390 px library and every stream stays reachable', async ({
  page,
}, info) => {
  const name = 'SystemAudioLoopbackCaptureFromTheBlackmagicDeviceOnTheSecondRecordingDeskChannel12';
  expect(name).toHaveLength(82);
  const mux = info.outputPath('Long.mp4');
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-i',
    'public/media/landscape.mp4',
    '-i',
    'tests/fixtures/jfk.m4a',
    '-i',
    'tests/fixtures/jfk.m4a',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-map',
    '2:a:0',
    '-c',
    'copy',
    '-metadata:s:a:0',
    `title=${name}`,
    '-t',
    '1',
    mux,
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page
    .getByLabel('Import local media')
    .setInputFiles([{ name: 'Long.mp4', buffer: await readFile(mux), mimeType: 'video/mp4' }]);
  await page.getByRole('button', { name: 'Select Long.mp4', exact: true }).click();
  const streams = page.getByRole('group', { name: 'Extract streams' });
  // The accessible name keeps the whole track name; only its visible label wraps.
  await expect(streams.getByRole('button')).toHaveText(['Video', `Audio 1 · ${name}`, 'Audio 2']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const button of await streams.getByRole('button').all()) {
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // What a tap at the button's centre lands on is the button itself.
    const hit = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent,
      [box.x + box.width / 2, box.y + box.height / 2],
    );
    expect(hit).toBe(await button.textContent());
  }
});
