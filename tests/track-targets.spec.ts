import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expectChoice } from './choice';
import { DEFAULT_TRACKS } from '../src/timeline-model';

type SavedClip = {
  id: string;
  assetId: string;
  track: string;
  start: number;
  duration: number;
  offset: number;
  linkId?: string;
};

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function savedProject(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8'));
}

// Imports a one-second screen take muxed with speech, a video that carries source audio.
async function importTalk(page: Page, file: string) {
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
    file,
  ]);
  await page.getByLabel('Import local media').setInputFiles({
    name: 'Talk.mp4',
    mimeType: 'video/mp4',
    buffer: readFileSync(file),
  });
  await expect(page.getByTestId('media-status')).toHaveText('5 assets ready', { timeout: 30000 });
  await select(page, 'Talk.mp4');
}

const select = (page: Page, name: string) =>
  page.getByRole('button', { name: `Select ${name}`, exact: true }).click();
const target = (page: Page, label: string) =>
  page.getByRole('button', { name: `Target ${label}`, exact: true });
const insert = (page: Page) =>
  page.getByRole('button', { name: 'Insert source at playhead', exact: true }).click();
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const status = (page: Page) => page.locator('.app-footer [role="status"]');
const count = (page: Page, track: string) =>
  page.getByTestId(`track-${track}`).locator('[data-clip]').count();
const linkToggle = (page: Page) => page.getByRole('button', { name: 'Link clips', exact: true });
const pressed = (page: Page) =>
  page.locator('button[aria-label^="Target "][aria-pressed="true"]').count();
// A real pointer drag from a pool item, released over a lane where the timeline shows it.
async function dropOn(page: Page, name: string, label: string) {
  const lane = page
    .locator('.track-row', { has: page.getByText(label, { exact: true }) })
    .locator('.timeline-lane');
  await lane.scrollIntoViewIfNeeded();
  const item = page.getByRole('button', { name: `Select ${name}`, exact: true });
  await item.scrollIntoViewIfNeeded();
  const from = (await item.boundingBox())!;
  const view = (await page.getByTestId('timeline-scroll').boundingBox())!;
  const row = (await lane.boundingBox())!;
  const to = { x: view.x + view.width * 0.6, y: row.y + row.height / 2 };
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x - 30, to.y - 20, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}
// The clips a save holds that the demo did not start with.
const added = async (page: Page, before: SavedClip[]) =>
  ((await savedProject(page)).clips as SavedClip[]).filter(
    (c) => !before.some((b) => b.id === c.id),
  );

test('a video with source audio inserts onto both targets as one linked undo step', async ({
  page,
}, info) => {
  await open(page);
  await importTalk(page, info.outputPath('talk.mp4'));
  // No target starts picked; one per kind once picked. The sound goes to A1 without one.
  expect(await pressed(page)).toBe(0);
  await target(page, 'Screen recording').click();
  await target(page, 'Talking head').click();
  await expect(target(page, 'Talking head')).toHaveAttribute('aria-pressed', 'true');
  await expect(target(page, 'Screen recording')).toHaveAttribute('aria-pressed', 'false');
  expect(await pressed(page)).toBe(1);
  // The source panel reads the target back, with no control of its own.
  await expect(page.getByTestId('source-lane')).toHaveText('Onto V2 · Talking head');
  const before = (await savedProject(page)).clips as SavedClip[];
  const [camera, voice] = [await count(page, 'camera'), await count(page, 'voice')];
  await insert(page);
  await expect(status(page)).toContainText('Inserted Talk.mp4 onto Talking head and Voiceover.');
  const pair = await added(page, before);
  expect(pair.map((c) => c.track).sort()).toEqual(['camera', 'voice']);
  const [video, audio] = ['camera', 'voice'].map((t) => pair.find((c) => c.track === t)!);
  expect(video.linkId).toBeDefined();
  expect(audio.linkId).toBe(video.linkId);
  expect([audio.start, audio.offset, audio.duration]).toEqual([
    video.start,
    video.offset,
    video.duration,
  ]);
  // One Undo takes both away.
  await undo(page).click();
  expect([await count(page, 'camera'), await count(page, 'voice')]).toEqual([camera, voice]);
  await expect(undo(page)).toBeDisabled();
});

test('reopening a linked insert saves version 5 with the link kept', async ({ page }, info) => {
  await open(page);
  await importTalk(page, info.outputPath('talk.mp4'));
  await insert(page);
  const saved = await savedProject(page);
  expect(saved.version).toBe(5);
  await page.getByLabel('Open local project').setInputFiles({
    name: 'linked.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(status(page)).toContainText('Project reopened');
  const again = await savedProject(page);
  expect(again.version).toBe(5);
  const linked = (again.clips as SavedClip[]).filter((c) => c.linkId);
  expect(linked.map((c) => c.track).sort()).toEqual(['screen', 'voice']);
  expect(new Set(linked.map((c) => c.linkId)).size).toBe(1);
});

test('a silent video and an audio-only source each insert one unlinked clip', async ({ page }) => {
  await open(page);
  const before = (await savedProject(page)).clips as SavedClip[];
  // With no targets, each lands on the first lane of its kind; the silent take has no sound.
  await target(page, 'Music').click();
  await select(page, 'Flower study');
  await insert(page);
  await expect(status(page)).toContainText('Inserted Flower study onto Screen recording.');
  // The audio-only source takes the audio target.
  await select(page, 'Voiceover');
  await insert(page);
  await expect(status(page)).toContainText('Inserted Voiceover onto Music.');
  const saved = await savedProject(page);
  const fresh = (saved.clips as SavedClip[]).filter((c) => !before.some((b) => b.id === c.id));
  expect(fresh.map((c) => c.track)).toEqual(['screen', 'music']);
  expect(fresh.every((c) => c.linkId === undefined)).toBe(true);
  expect(saved.version).toBeLessThan(5);
});

test('a pool drop lands each part by target, then the hovered lane, then V1 or A1', async ({
  page,
}, info) => {
  await open(page);
  await importTalk(page, info.outputPath('talk.mp4'));
  const before = (await savedProject(page)).clips as SavedClip[];
  // Talk.mp4's own clips, not the pieces of the clips a drop overwrites.
  const pair = async () =>
    (await added(page, before))
      .filter((c) => !before.some((b) => b.assetId === c.assetId))
      .map((c) => [c.track, Boolean(c.linkId)]);
  // Link on: the hovered kind's lane takes its part, and the other part takes V1 or A1.
  await dropOn(page, 'Talk.mp4', 'Talking head');
  await expect(status(page)).toContainText('Placed Talk.mp4 on Talking head and Voiceover');
  expect(await pair()).toEqual([
    ['camera', true],
    ['voice', true],
  ]);
  await undo(page).click();
  await dropOn(page, 'Talk.mp4', 'Music');
  await expect(status(page)).toContainText('Placed Talk.mp4 on Screen recording and Music');
  await undo(page).click();
  // A picked target wins over the hovered lane.
  await target(page, 'Music').click();
  await dropOn(page, 'Talk.mp4', 'Voiceover');
  await expect(status(page)).toContainText('Placed Talk.mp4 on Screen recording and Music');
  await undo(page).click();
  await target(page, 'Music').click();
  // Link off: only the hovered kind's part, unlinked; Insert gives the picture alone.
  await linkToggle(page).click();
  await dropOn(page, 'Talk.mp4', 'Music');
  await expect(status(page)).toContainText('Placed Talk.mp4 on Music at');
  expect(await pair()).toEqual([['music', false]]);
  await undo(page).click();
  await insert(page);
  await expect(status(page)).toContainText('Inserted Talk.mp4 onto Screen recording.');
  expect(await pair()).toEqual([['screen', false]]);
});

test('a locked target refuses the whole linked insert', async ({ page }, info) => {
  await open(page);
  await importTalk(page, info.outputPath('talk.mp4'));
  await page.getByRole('button', { name: 'Lock Voiceover', exact: true }).click();
  const [screen, voice] = [await count(page, 'screen'), await count(page, 'voice')];
  await insert(page);
  await expect(status(page)).toContainText('Voiceover is locked.');
  expect([await count(page, 'screen'), await count(page, 'voice')]).toEqual([screen, voice]);
  await expect(undo(page)).toBeDisabled();
});

test('a target whose track Undo or a reopen removes is no target', async ({ page }) => {
  await open(page);
  const original = await savedProject(page);
  await select(page, 'Voiceover');
  await page.getByLabel('Place onto').click();
  await page.getByRole('option', { name: 'New audio track', exact: true }).click();
  const chips = () =>
    page
      .getByRole('button', { name: /^Target / })
      .evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')!.replace(/^Target /, '')));
  const labels = await chips();
  await page.getByRole('button', { name: 'Place on timeline' }).click();
  await expect.poll(async () => (await chips()).length).toBe(labels.length + 1);
  const label = (await chips()).find((l) => !labels.includes(l))!;
  await target(page, label).click();
  await expect(target(page, label)).toHaveAttribute('aria-pressed', 'true');
  await undo(page).click();
  await expect(target(page, label)).toHaveCount(0);
  expect(await pressed(page)).toBe(0);
  await insert(page);
  await expect(status(page)).toContainText('Inserted Voiceover onto Voiceover.');
  // A reopened project without the targeted track also leaves no target.
  await target(page, 'Music').click();
  original.version = 4;
  original.tracks = DEFAULT_TRACKS.filter((t) => t.id !== 'music');
  original.clips = original.clips.filter((c: SavedClip) => c.track !== 'music');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'nomusic.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(original)),
  });
  await expect(status(page)).toContainText('Project reopened');
  expect(await pressed(page)).toBe(0);
});

test('a target whose ID now names a lane of the other kind is no target', async ({ page }) => {
  await open(page);
  await target(page, 'Music').click();
  // A valid v4 file reuses the ID music for a visual lane.
  const file = await savedProject(page);
  file.version = 4;
  file.tracks = DEFAULT_TRACKS.map((t) =>
    t.id === 'music' ? { id: 'music', label: 'Overlay', kind: 'visual', role: 'screen' } : t,
  );
  file.clips = file.clips.filter((c: SavedClip) => c.track !== 'music');
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'reused.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await select(page, 'Voiceover');
  await insert(page);
  await expect(status(page)).toContainText('Inserted Voiceover onto Voiceover.');
  expect((await savedProject(page)).version).toBe(4);
});

test('the header targets are the only insert control, and Insert does what they allow', async ({
  page,
}, info) => {
  await open(page);
  // A silent take ignores the audio target: Insert puts it on V1.
  await target(page, 'Music').click();
  await select(page, 'Flower study');
  // UI-9c: the source panel no longer carries UI-8's track list.
  await expect(page.getByLabel('Insert onto track')).toHaveCount(0);
  await expect(page.getByTestId('source-lane')).toHaveText('Onto V1 · Screen recording');
  await insert(page);
  await expect(status(page)).toContainText('Inserted Flower study onto Screen recording.');
  // With only audio lanes, a video with sound and Link on inserts its sound on A1.
  await target(page, 'Music').click();
  await importTalk(page, info.outputPath('talk.mp4'));
  const file = await savedProject(page);
  file.version = 4;
  file.tracks = DEFAULT_TRACKS.filter((t) => t.kind === 'audio');
  file.clips = file.clips.filter((c: SavedClip) => ['voice', 'music'].includes(c.track));
  file.zooms = [];
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'audio-only.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await select(page, 'Talk.mp4');
  await insert(page);
  await expect(status(page)).toContainText('Inserted Talk.mp4 onto Voiceover.');
});

test('untouched Place and Insert both pick the first registry lane of the kind', async ({
  page,
}) => {
  await open(page);
  // A back plate lane listed before Screen recording is V1.
  const file = await savedProject(page);
  file.version = 4;
  file.tracks = [
    { id: 'plate', label: 'Back plate', kind: 'visual', role: 'background' },
    ...DEFAULT_TRACKS,
  ];
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'plate.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await select(page, 'Flower study');
  await expectChoice(page.getByLabel('Place onto'), 'plate');
  await insert(page);
  await expect(status(page)).toContainText('Inserted Flower study onto Back plate.');
});

// UI-9b: a picture probe as fractions of the stage, read from a PNG in the page or a video's first
// frame here, so the preview, Copy frame and export are checked at the same spot.
type Spot = [number, number];
// The clipboard's PNG, or `png` when given, such as a screenshot of the preview canvas.
const pngPixels = (page: Page, spots: Spot[], png?: Buffer) =>
  page.evaluate(
    async ({ spots, png }) => {
      const blob = png
        ? await (await fetch(`data:image/png;base64,${png}`)).blob()
        : await (await navigator.clipboard.read())[0].getType('image/png');
      const image = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(image.width, image.height);
      const g = canvas.getContext('2d')!;
      g.drawImage(image, 0, 0);
      return spots.map(([x, y]) =>
        Array.from(g.getImageData(x * image.width, y * image.height, 1, 1).data.slice(0, 3)),
      );
    },
    { spots, png: png?.toString('base64') },
  );
function videoPixels(file: string, spots: Spot[]) {
  const [w, h] = execFileSync('ffprobe', [
    '-v',
    'error',
    '-select_streams',
    'v:0',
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
  const rgb = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 64 << 20 },
  ); // → one RGB frame, 6 MB at 1080p
  return spots.map(([x, y]) => {
    const i = (Math.floor(y * h) * w + Math.floor(x * w)) * 3;
    return [...rgb.subarray(i, i + 3)];
  });
}
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= 12);
// Whether the preview paints the backdrop at the first spot, as it does at the second.
const previewShowsBackdrop = async (page: Page, spots: Spot[]) => {
  const [at, backdrop] = await pngPixels(
    page,
    spots,
    // The stage's box on screen, whichever element paints it.
    await page.getByTestId('screen-mask').locator('..').screenshot(),
  );
  return near(at, backdrop);
};
// The eye keeps one name; aria-pressed true means the layer is hidden.
const eye = (page: Page, label: string) =>
  page.getByRole('button', { name: `Hide ${label}`, exact: true });

test.describe('the layer eye', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('hides a layer in the preview, Copy frame and export; Undo, save and reopen', async ({
    page,
  }, info) => {
    test.setTimeout(240000);
    await open(page);
    const legacy = await savedProject(page);
    const mask = page.getByTestId('camera-mask');
    // The camera inset's centre, and a stage corner that only the backdrop covers.
    const centre = await mask.evaluate((el) => {
      const stage = el.parentElement!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return [
        (box.x + box.width / 2 - stage.x) / stage.width,
        (box.y + box.height / 2 - stage.y) / stage.height,
      ] as Spot;
    });
    const spots: Spot[] = [centre, [0.005, 0.01]];
    await eye(page, 'Talking head').click();
    await expect(eye(page, 'Talking head')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Show Talking head' })).toHaveCount(0);
    // Keyboard: Enter on the focused eye shows it again under the same name, then hides it.
    await eye(page, 'Talking head').focus();
    await page.keyboard.press('Enter');
    await expect(eye(page, 'Talking head')).toBeFocused();
    await expect(eye(page, 'Talking head')).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Enter');
    await expect(eye(page, 'Talking head')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => previewShowsBackdrop(page, spots)).toBe(true);

    await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
    await expect(status(page)).toContainText('copied');
    const [copied, backdrop] = await pngPixels(page, spots);
    expect(near(copied, backdrop), `copied ${copied.join()} backdrop ${backdrop.join()}`).toBe(
      true,
    );

    await page.getByRole('button', { name: 'Export video', exact: true }).click();
    await page.getByRole('button', { name: 'Render video', exact: true }).click();
    await expect(status(page)).toContainText('Video exported', { timeout: 180000 });
    const downloaded = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Save video', exact: true }).click();
    const download = await downloaded;
    const file = info.outputPath(download.suggestedFilename());
    await download.saveAs(file);
    const [exported, ground] = videoPixels(file, spots);
    expect(near(exported, ground), `exported ${exported.join()} backdrop ${ground.join()}`).toBe(
      true,
    );
    await page.keyboard.press('Escape');

    // One Undo shows it again.
    await undo(page).click();
    await expect.poll(() => previewShowsBackdrop(page, spots)).toBe(false);
    await expect(eye(page, 'Talking head')).toHaveAttribute('aria-pressed', 'false');

    // Save and reopen keep it hidden, in a version 4 registry.
    await eye(page, 'Talking head').click();
    const saved = await savedProject(page);
    expect(saved.version).toBe(4);
    expect(saved.tracks.find((t: { id: string }) => t.id === 'camera')).toMatchObject({
      hidden: true,
    });
    const reopen = async (file: object) => {
      await page.getByLabel('Open local project').setInputFiles({
        name: 'eye.clipper.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(file)),
      });
      await expect(status(page)).toContainText('Project reopened');
    };
    await reopen(saved);
    await expect.poll(() => previewShowsBackdrop(page, spots)).toBe(true);
    await expect(eye(page, 'Talking head')).toHaveAttribute('aria-pressed', 'true');
    // A legacy file, with no registry, opens every layer visible.
    expect(legacy.version).toBeLessThan(4);
    page.once('dialog', (dialog) => dialog.accept());
    await reopen(legacy);
    await expect.poll(() => previewShowsBackdrop(page, spots)).toBe(false);
    await expect(eye(page, 'Talking head')).toHaveAttribute('aria-pressed', 'false');
  });
});
