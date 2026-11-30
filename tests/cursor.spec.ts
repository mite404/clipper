import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { cursorFixture as recorded } from '../src/cursor.fixture';
import { choose, expectChoice } from './choice';
import { markRange, rangeIn, rangeOut } from './source-range';
// The fixture ends at 34.4 s; attaching refuses data more than 10% off the 14 s demo recording,
// so attach tests use a copy whose last sample lands at 14 s.
const cursorFixture = {
  ...recorded,
  samples: recorded.samples.map((s, i, all) =>
    i === all.length - 1 ? { ...s, timeMs: 14000 } : s,
  ),
};

test('attaches source-local cursor telemetry, rejects bad replacements and restores it after reload', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') uploads.push(request.url());
  });
  const attach = page.getByLabel('Attach cursor sidecar');
  await markRange(page, 60, 360);
  await attach.setInputFiles({
    name: 'synthetic.mp4.cursor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(cursorFixture)),
  });
  await expect(page.getByTestId('cursor-status')).toHaveText('5 samples · 1 cursor asset');
  await expect(rangeIn(page)).toHaveText('2 s');
  await expect(rangeOut(page)).toHaveText('12 s');
  await page.getByText('Source data', { exact: true }).click();
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('0');
  await page.getByLabel('Cursor time offset (ms)').fill('-78');
  await choose(page.getByLabel('Cursor motion', { exact: true }), 'raw');
  await page.getByLabel('Cursor size', { exact: true }).fill('');
  await page.getByLabel('Cursor size', { exact: true }).pressSequentially('2.5');
  await expect(page.getByLabel('Cursor size', { exact: true })).toHaveValue('2.5');
  await page.getByLabel('Hide cursor', { exact: true }).check();
  await choose(page.getByLabel('Cursor style', { exact: true }), 'touch');
  const animation = page.getByLabel('Cursor animation style', { exact: true });
  await expectChoice(animation, 'smooth');
  await expect(animation).toBeDisabled();
  await choose(page.getByLabel('Cursor motion', { exact: true }), 'smooth');
  await choose(animation, 'rapid');
  await choose(page.getByLabel('Cursor motion', { exact: true }), 'raw');
  await page.getByLabel('Hide when idle (1 s)', { exact: true }).check();
  await page.getByLabel('Remove small shakes', { exact: true }).check();
  await page.getByLabel('Stabilize recorded shapes', { exact: true }).check();
  await expect(page.getByLabel('Rotate with movement', { exact: true })).not.toBeChecked();
  await page.getByLabel('Rotate with movement', { exact: true }).check();
  await choose(page.getByLabel('Cursor ending', { exact: true }), 'loop');
  await page.getByLabel('Hide cursor from (source seconds)').fill('0.15');
  await page.getByLabel('Hide cursor until (source seconds)').fill('0.1');
  await page.getByRole('button', { name: 'Add hidden range', exact: true }).click();
  expect(
    await page
      .getByLabel('Hide cursor until (source seconds)')
      .evaluate((element: HTMLInputElement) => element.validationMessage),
  ).toBe('End must be after start.');
  await expect(page.getByText('No hidden ranges.', { exact: true })).toBeVisible();
  await page.getByLabel('Hide cursor until (source seconds)').fill('0.3');
  await page.getByRole('button', { name: 'Add hidden range', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Remove hidden range 1', exact: true }),
  ).toBeVisible();
  await attach.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{'),
  });
  await expect(page.locator('.cursor-error[role="alert"]')).toContainText(
    'Could not attach cursor',
  );
  await expect(page.getByTestId('cursor-status')).toHaveText('5 samples · 1 cursor asset');
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('-78');
  const corrupt = { ...cursorFixture, assets: [{ ...cursorFixture.assets[0], width: 2 }] };
  await attach.setInputFiles({
    name: 'corrupt.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(corrupt)),
  });
  await expect(page.locator('.cursor-error[role="alert"]')).toContainText('dimensions');
  await expect(page.getByTestId('cursor-status')).toHaveText('5 samples · 1 cursor asset');
  const pngHeader = Buffer.from(
    cursorFixture.assets[0].imageDataUrl.split(',')[1],
    'base64',
  ).subarray(0, 24);
  await attach.setInputFiles({
    name: 'undecodable.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        ...cursorFixture,
        assets: [
          {
            ...cursorFixture.assets[0],
            imageDataUrl: `data:image/png;base64,${pngHeader.toString('base64')}`,
          },
        ],
      }),
    ),
  });
  await expect(page.locator('.cursor-error[role="alert"]')).toContainText(
    'Could not attach cursor',
  );
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('-78');
  await page.getByRole('button', { name: 'Select A conversation' }).click();
  await expect(page.getByTestId('cursor-status')).toHaveText('No cursor sidecar');
  await page.getByRole('button', { name: 'Select Flower study' }).click();
  await page.getByText('Source data', { exact: true }).click();
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('-78');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const path = (await (await downloaded).path())!;
  const saved = JSON.parse(await readFile(path, 'utf8'));
  expect(saved.media.find((asset: { id: string }) => asset.id === 'landscape').cursor).toEqual({
    recording: cursorFixture,
    offsetMs: -78,
    settings: {
      mode: 'raw',
      size: 2.5,
      hidden: true,
      style: 'touch',
      hideIdle: true,
      removeShakes: true,
      stabilizeShapes: true,
      rotate: true,
      animationStyle: 'rapid',
      ending: 'loop',
      hiddenRanges: [{ startMs: 150, endMs: 300 }],
    },
  });
  expect(
    saved.media.find((asset: { id: string }) => asset.id === 'portrait').cursor,
  ).toBeUndefined();
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles(path);
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened', {
    timeout: 30000,
  });
  await expect(page.getByTestId('cursor-status')).toHaveText('5 samples · 1 cursor asset');
  await page.getByText('Source data', { exact: true }).click();
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('-78');
  await expectChoice(page.getByLabel('Cursor motion', { exact: true }), 'raw');
  await expect(page.getByLabel('Cursor size', { exact: true })).toHaveValue('2.5');
  await expect(page.getByLabel('Hide cursor', { exact: true })).toBeChecked();
  await expectChoice(page.getByLabel('Cursor style', { exact: true }), 'touch');
  await expect(page.getByLabel('Hide when idle (1 s)', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Remove small shakes', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Stabilize recorded shapes', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Rotate with movement', { exact: true })).toBeChecked();
  await expectChoice(animation, 'rapid');
  await expect(animation).toBeDisabled();
  await expectChoice(page.getByLabel('Cursor ending', { exact: true }), 'loop');
  await expect(page.getByText('0.15 to 0.3 s', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove hidden range 1', exact: true }).click();
  await expect(page.getByText('No hidden ranges.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove cursor sidecar' }).click();
  await expect(page.getByTestId('cursor-status')).toHaveText('No cursor sidecar');
  expect(uploads).toEqual([]);
});

test('cursor controls retain actions with long filenames, empty telemetry and large counts at narrow widths', async ({
  page,
}) => {
  // About 90 menu choices, each waiting out the menu's open and close transitions.
  test.setTimeout(60000);
  const storybook = process.env.STORYBOOK_URL || 'http://localhost:6006';
  await page.goto(
    `${storybook}/iframe.html?id=clipper-shared-library--cursor-sidecar&viewMode=story`,
  );
  for (const [width, zoom] of [
    [1440, 1],
    [320, 1],
    [640, 2],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate((value) => {
      document.documentElement.style.zoom = String(value);
    }, zoom);
    for (const [mode, status] of [
      ['Demo data', '5 samples · 1 cursor asset'],
      ['Worst case', '8,001 samples · 1 cursor asset'],
      ['Empty', '0 samples · 1 cursor asset'],
      ['One', '1 sample · 1 cursor asset'],
      ['Idle and shakes', '280 samples · 1 cursor asset'],
    ]) {
      await page.getByRole('button', { name: mode, exact: true }).click();
      await expect(page.getByTestId('cursor-status')).toHaveText(status);
      await page.getByText('Source data', { exact: true }).click();
      await page
        .getByRole('button', { name: 'Attach sidecar', exact: true })
        .scrollIntoViewIfNeeded();
      await expect(
        page.getByRole('button', { name: 'Attach sidecar', exact: true }),
      ).toBeInViewport();
      await page.getByRole('button', { name: 'Remove cursor sidecar' }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: 'Remove cursor sidecar' })).toBeInViewport();
      await choose(page.getByLabel('Cursor style', { exact: true }), 'touch');
      await choose(page.getByLabel('Cursor ending', { exact: true }), 'stop');
      await page.getByLabel('Hide when idle (1 s)', { exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByLabel('Hide when idle (1 s)', { exact: true })).toBeInViewport();
      await page.getByLabel('Remove small shakes', { exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByLabel('Remove small shakes', { exact: true })).toBeInViewport();
      const stabilize = page.getByLabel('Stabilize recorded shapes', { exact: true });
      await stabilize.scrollIntoViewIfNeeded();
      await stabilize.check();
      await expect(stabilize).toBeChecked();
      const rotate = page.getByLabel('Rotate with movement', { exact: true });
      await rotate.scrollIntoViewIfNeeded();
      await rotate.check();
      await expect(rotate).toBeChecked();
      const animation = page.getByLabel('Cursor animation style', { exact: true });
      await animation.scrollIntoViewIfNeeded();
      for (const style of ['smooth', 'medium', 'rapid', 'none']) {
        await choose(animation, style);
        await expectChoice(animation, style);
      }
      await page.getByLabel('Cursor ending', { exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByLabel('Cursor ending', { exact: true })).toBeInViewport();
      const addRange = page.getByRole('button', { name: 'Add hidden range', exact: true });
      await addRange.scrollIntoViewIfNeeded();
      await expect(addRange).toBeInViewport();
      if (mode === 'Worst case') {
        const removeRange = page.getByRole('button', {
          name: 'Remove hidden range 2',
          exact: true,
        });
        await removeRange.scrollIntoViewIfNeeded();
        await expect(removeRange).toBeInViewport();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  }
});

// CLIP-11b: an OpenScreen sidecar dropped or picked onto one recording attaches to that recording
// only, as one undo step, and never inserts, moves or selects anything.
type Sidecar = { name: string; type: string; text: string };
const sidecar = (overrides: Partial<Sidecar> = {}): Sidecar => ({
  name: 'synthetic.mp4.cursor.json',
  type: 'application/json',
  text: JSON.stringify(cursorFixture),
  ...overrides,
});
// A native external file drag, as the OS hands it to the page: dragenter, dragover, then drop.
async function dropFiles(
  page: Page,
  target: Locator,
  files: Sidecar[],
  at?: { clientX: number; clientY: number },
) {
  const data = await page.evaluateHandle((list) => {
    const transfer = new DataTransfer();
    for (const f of list) transfer.items.add(new File([f.text], f.name, { type: f.type }));
    return transfer;
  }, files);
  for (const type of ['dragenter', 'dragover', 'drop'])
    await target.dispatchEvent(type, { dataTransfer: data, ...at });
}
const warnsOnUnload = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
// The saved project's cursor track per media id, and its clips, from a real Save download.
async function savedCursors(page: Page) {
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const saved = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
  const cursors = Object.fromEntries(
    saved.media.map((m: { id: string; cursor?: unknown }) => [m.id, m.cursor]),
  );
  return { cursors, clips: saved.clips as unknown[], layout: saved.layout as unknown };
}
const tile = (page: Page, name: string) =>
  page.getByRole('button', { name: `Select ${name}`, exact: true });
const footer = (page: Page) => page.locator('.app-footer [role="status"]');

async function openDemo(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

test('a sidecar dropped on a Project media tile attaches to that recording, not the selected one', async ({
  page,
}) => {
  await openDemo(page);
  const before = await savedCursors(page);
  await tile(page, 'A conversation').click();
  await dropFiles(page, tile(page, 'Flower study'), [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await expect(footer(page)).toContainText('offset and settings reset');
  // Selection stays on the tile the person chose; the drop never selects.
  await expect(tile(page, 'A conversation')).toHaveAttribute('aria-pressed', 'true');
  const after = await savedCursors(page);
  expect(after.cursors.landscape).toEqual({ recording: cursorFixture, offsetMs: 0 });
  expect(after.cursors.portrait).toBeUndefined();
  expect(after.clips).toEqual(before.clips);
  expect(after.layout).toEqual(before.layout);
  // Both cuts of the recording share it: either screen clip shows the same cursor data.
  for (const at of [0, 1]) {
    await page
      .getByTestId('track-screen')
      .getByRole('button', { name: /seconds/ })
      .nth(at)
      .click();
    await expect(page.getByTestId('cursor-status')).toHaveText('5 samples · 1 cursor asset');
  }
});

test('a sidecar dropped on a timeline screen clip attaches to its recording; other lanes refuse', async ({
  page,
}) => {
  await openDemo(page);
  const camera = page
    .getByTestId('track-camera')
    .getByRole('button', { name: /seconds/ })
    .first();
  await camera.click();
  const before = await savedCursors(page);
  await dropFiles(page, camera, [sidecar()]);
  await expect(footer(page)).toContainText('Drop cursor data on a screen recording');
  expect((await savedCursors(page)).cursors).toEqual(before.cursors);
  const screen = page
    .getByTestId('track-screen')
    .getByRole('button', { name: /seconds/ })
    .last();
  await dropFiles(page, screen, [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await expect(camera).toHaveAttribute('aria-pressed', 'true');
  const after = await savedCursors(page);
  expect(after.cursors.landscape).toEqual({ recording: cursorFixture, offsetMs: 0 });
  expect(after.clips).toEqual(before.clips);
});

test('a sidecar dropped on the composition attaches to the screen recording under the pointer', async ({
  page,
}) => {
  await openDemo(page);
  const stage = page.locator('.compose-frame');
  const point = async (role: string) => {
    const box = (await page.locator(`[data-role="${role}"]`).first().boundingBox())!;
    return { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  };
  await dropFiles(page, stage, [sidecar()], await point('camera'));
  await expect(footer(page)).toContainText('Drop cursor data on a screen recording');
  expect((await savedCursors(page)).cursors.landscape).toBeUndefined();
  await dropFiles(page, stage, [sidecar()], await point('screen'));
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  expect((await savedCursors(page)).cursors.landscape).toEqual({
    recording: cursorFixture,
    offsetMs: 0,
  });
});

test('rejected sidecar drops keep the existing cursor track and add no undo step', async ({
  page,
}) => {
  await openDemo(page);
  const target = tile(page, 'Flower study');
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await target.click();
  await page.getByText('Source data', { exact: true }).click();
  await page.getByLabel('Cursor time offset (ms)').fill('-40');
  const kept = (await savedCursors(page)).cursors.landscape;
  expect(kept).toMatchObject({ offsetMs: -40 });
  const corrupt = { ...cursorFixture, assets: [{ ...cursorFixture.assets[0], width: 2 }] };
  const cases: [Sidecar[], string][] = [
    [[sidecar(), sidecar({ name: 'other.json' })], 'one cursor sidecar'],
    [[sidecar(), sidecar({ name: 'clip.mp4', type: 'video/mp4' })], 'one cursor sidecar'],
    [[sidecar({ name: 'notes.txt', type: 'text/plain' })], 'JSON'],
    [[sidecar({ text: '{' })], 'Could not attach cursor'],
    [[sidecar({ text: JSON.stringify({ version: 1 }) })], 'Could not attach cursor'],
    [[sidecar({ text: JSON.stringify(corrupt) })], 'dimensions'],
  ];
  for (const [files, says] of cases) {
    await dropFiles(page, target, files);
    await expect(footer(page)).toContainText(says);
  }
  expect((await savedCursors(page)).cursors.landscape).toEqual(kept);
  // Undo still reaches the offset change, then the attachment: rejections added no steps.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await savedCursors(page)).cursors.landscape).toMatchObject({ offsetMs: 0 });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await savedCursors(page)).cursors.landscape).toBeUndefined();
});

test('attaching is one undo step in time order, with saved state tracked across Undo', async ({
  page,
}) => {
  await openDemo(page);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  expect(await warnsOnUnload(page)).toBe(false);
  // Attach then Undo before saving returns to the clean loaded project.
  await dropFiles(page, tile(page, 'Flower study'), [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  expect(await warnsOnUnload(page)).toBe(true);
  await undo.click();
  expect(await warnsOnUnload(page)).toBe(false);
  // clean → attach → dirty → save → clean → undo → dirty → save → clean.
  await dropFiles(page, tile(page, 'Flower study'), [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  expect(await warnsOnUnload(page)).toBe(true);
  expect((await savedCursors(page)).cursors.landscape).toBeTruthy();
  expect(await warnsOnUnload(page)).toBe(false);
  await undo.click();
  expect(await warnsOnUnload(page)).toBe(true);
  expect((await savedCursors(page)).cursors.landscape).toBeUndefined();
  expect(await warnsOnUnload(page)).toBe(false);
  // Interleaved: attach, then a layout edit; Undo takes the layout edit first.
  await dropFiles(page, tile(page, 'Flower study'), [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  const was = await radius.inputValue();
  await radius.focus();
  await radius.press('ArrowRight');
  await expect(radius).not.toHaveValue(was);
  await undo.click();
  await expect(radius).toHaveValue(was);
  expect((await savedCursors(page)).cursors.landscape).toBeTruthy();
  await undo.click();
  expect((await savedCursors(page)).cursors.landscape).toBeUndefined();
});

test('a replacement resets offset and settings, Undo restores the exact prior track', async ({
  page,
}) => {
  await openDemo(page);
  await dropFiles(page, tile(page, 'Flower study'), [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await tile(page, 'Flower study').click();
  await expect(page.getByRole('region', { name: 'Source cursor data' })).toContainText(
    "Attaching replaces this recording's cursor data, for all its uses, and resets its offset and settings.",
  );
  await page.getByText('Source data', { exact: true }).click();
  await page.getByLabel('Cursor time offset (ms)').fill('-78');
  await page.getByLabel('Hide cursor', { exact: true }).check();
  const prior = (await savedCursors(page)).cursors.landscape;
  expect(prior).toMatchObject({ offsetMs: -78, settings: { hidden: true } });
  await page.getByLabel('Attach cursor sidecar').setInputFiles({
    name: 'replacement.cursor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(cursorFixture)),
  });
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('0');
  expect((await savedCursors(page)).cursors.landscape).toEqual({
    recording: cursorFixture,
    offsetMs: 0,
  });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await savedCursors(page)).cursors.landscape).toEqual(prior);
});

test('a sidecar still reading when a later one lands or its project reopens never commits', async ({
  page,
}) => {
  await openDemo(page);
  // The saved demo, to reopen later.
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const file = await readFile((await (await downloaded).path())!);
  // Holds each read of slow.cursor.json until release(), so other actions land while it reads.
  await page.evaluate(() => {
    const w = window as unknown as { held: Promise<void>; release: () => void };
    const arm = () => {
      w.held = new Promise<void>((resolve) => (w.release = resolve));
    };
    arm();
    const read = Object.getOwnPropertyDescriptor(Blob.prototype, 'text')!.value as (
      this: Blob,
    ) => Promise<string>;
    Blob.prototype.text = async function (this: Blob) {
      if (this instanceof File && this.name === 'slow.cursor.json') {
        await w.held;
        arm();
      }
      return read.call(this);
    };
  });
  const release = () => page.evaluate(() => (window as unknown as { release(): void }).release());
  const slow = sidecar({ name: 'slow.cursor.json' });
  // A later accepted attachment wins over an earlier one still reading; selection never redirects.
  await dropFiles(page, tile(page, 'Flower study'), [slow]);
  await tile(page, 'A conversation').click();
  const later = { ...cursorFixture, samples: [cursorFixture.samples[0], cursorFixture.samples[4]] };
  await dropFiles(page, tile(page, 'Flower study'), [sidecar({ text: JSON.stringify(later) })]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await release();
  await page.waitForTimeout(300);
  expect((await savedCursors(page)).cursors).toMatchObject({
    landscape: { recording: later, offsetMs: 0 },
    portrait: undefined,
  });
  // Reopening the project while a read is held drops it, and the reopened project stays clean.
  await dropFiles(page, tile(page, 'Flower study'), [slow]);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'p.clipper.json',
    mimeType: 'application/json',
    buffer: file,
  });
  await expect(footer(page)).toContainText('Project reopened');
  await release();
  await page.waitForTimeout(300);
  expect(await warnsOnUnload(page)).toBe(false);
  expect((await savedCursors(page)).cursors.landscape).toBeUndefined();
});

test("a sidecar far from its recording's length is refused on attach, but saved data still opens", async ({
  page,
}) => {
  await openDemo(page);
  const target = tile(page, 'Flower study');
  // 34.4 s of cursor data for the 14 s Flower study: refused, nothing attached, no undo step.
  await dropFiles(page, target, [sidecar({ text: JSON.stringify(recorded) })]);
  await expect(footer(page)).toContainText(
    "This cursor file is 0:34 long but the recording is 0:14. It's probably from a different recording.",
  );
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  const { cursors } = await savedCursors(page);
  expect(cursors.landscape).toBeUndefined();
  // A saved project holding that same mismatched track opens with it: only attaching checks.
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const project = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
  project.media.find((m: { id: string }) => m.id === 'landscape').cursor = {
    recording: recorded,
    offsetMs: -20,
  };
  await page.getByLabel('Open local project').setInputFiles({
    name: 'p.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(footer(page)).toContainText('Project reopened');
  // Replacing it with a fitting sidecar, then Undo, restores the mismatched track exactly.
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await savedCursors(page)).cursors.landscape).toEqual({
    recording: recorded,
    offsetMs: -20,
  });
});

// CLIP-11b review round 1.
const ending = (ms: number) =>
  JSON.stringify({
    ...cursorFixture,
    samples: cursorFixture.samples.map((s, i, all) =>
      i === all.length - 1 ? { ...s, timeMs: ms } : s,
    ),
  });
// Holds each read of a slow*.cursor.json file until release(name) lets that one file through.
async function holdReads(page: Page) {
  await page.evaluate(() => {
    const gates = new Map<string, () => void>();
    const held = new Map<string, Promise<void>>();
    const arm = (name: string) =>
      held.set(name, new Promise<void>((resolve) => gates.set(name, resolve)));
    (window as unknown as { release: (name: string) => void }).release = (name) => {
      if (!gates.has(name)) arm(name);
      gates.get(name)!();
    };
    const read = Object.getOwnPropertyDescriptor(Blob.prototype, 'text')!.value as (
      this: Blob,
    ) => Promise<string>;
    Blob.prototype.text = async function (this: Blob) {
      if (this instanceof File && this.name.startsWith('slow')) {
        if (!held.has(this.name)) arm(this.name);
        await held.get(this.name);
        arm(this.name);
      }
      return read.call(this);
    };
  });
  return (name = 'slow.cursor.json') =>
    page.evaluate(
      (file) => (window as unknown as { release(name: string): void }).release(file),
      name,
    );
}

test('saved state survives undo history running out', async ({ page }) => {
  await openDemo(page);
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await radius.fill('22');
  await savedCursors(page);
  await radius.fill('23');
  // 50 cursor edits push the radius step out of the 50-step undo history.
  await dropFiles(page, tile(page, 'Flower study'), [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await tile(page, 'Flower study').click();
  await page.getByText('Source data', { exact: true }).click();
  const offset = page.getByLabel('Cursor time offset (ms)');
  for (let ms = 1; ms < 50; ms++) await offset.fill(String(ms));
  for (let i = 0; i < 50; i++) await undo.click();
  await expect(undo).toBeDisabled();
  await expect(radius).toHaveValue('23');
  expect(await warnsOnUnload(page)).toBe(true);
});

test('a sidecar exactly 10% off its recording attaches; just past that is refused', async ({
  page,
}) => {
  await openDemo(page);
  const target = tile(page, 'Flower study');
  for (const ms of [12600, 15400]) {
    await dropFiles(page, target, [sidecar({ text: ending(ms) })]);
    await expect(footer(page)).toContainText('Cursor attached to Flower study');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
  }
  await dropFiles(page, target, [sidecar({ text: ending(15401) })]);
  await expect(footer(page)).toContainText("It's probably from a different recording.");
});

test('reattaching the saved sidecar changes nothing and stays saved', async ({ page }) => {
  await openDemo(page);
  const target = tile(page, 'Flower study');
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  const saved = (await savedCursors(page)).cursors.landscape;
  expect(await warnsOnUnload(page)).toBe(false);
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Flower study already has this cursor data.');
  expect(await warnsOnUnload(page)).toBe(false);
  expect((await savedCursors(page)).cursors.landscape).toEqual(saved);
});

test('a cursor change made while a sidecar reads wins over it', async ({ page }) => {
  await openDemo(page);
  const target = tile(page, 'Flower study');
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  await target.click();
  await page.getByText('Source data', { exact: true }).click();
  const release = await holdReads(page);
  await dropFiles(page, target, [sidecar({ name: 'slow.cursor.json', text: ending(13000) })]);
  await page.getByLabel('Cursor time offset (ms)').fill('37');
  await release();
  await expect(footer(page)).toContainText('changed while the sidecar was read');
  await expect(page.getByLabel('Cursor time offset (ms)')).toHaveValue('37');
  expect((await savedCursors(page)).cursors.landscape).toMatchObject({
    recording: cursorFixture,
    offsetMs: 37,
  });
});

test('a malformed file dropped later never cancels a good sidecar still reading', async ({
  page,
}) => {
  await openDemo(page);
  const release = await holdReads(page);
  await dropFiles(page, tile(page, 'Flower study'), [sidecar({ name: 'slow.cursor.json' })]);
  await dropFiles(page, tile(page, 'Flower study'), [sidecar({ text: '{' })]);
  await expect(footer(page)).toContainText('Could not attach cursor');
  await release();
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  expect((await savedCursors(page)).cursors.landscape).toEqual({
    recording: cursorFixture,
    offsetMs: 0,
  });
});

test('the Source panel attaches to its own source, whatever the timeline selects', async ({
  page,
}) => {
  await openDemo(page);
  await tile(page, 'A conversation').click();
  // Selecting a screen clip points the Inspector at Flower study; the Source panel stays put.
  await page
    .getByTestId('track-screen')
    .getByRole('button', { name: /seconds/ })
    .first()
    .click();
  await page.getByLabel('Cursor data for this source').setInputFiles({
    name: 'synthetic.mp4.cursor.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(cursorFixture)),
  });
  await expect(footer(page)).toContainText('Cursor attached to A conversation');
  const { cursors } = await savedCursors(page);
  expect(cursors.portrait).toEqual({ recording: cursorFixture, offsetMs: 0 });
  expect(cursors.landscape).toBeUndefined();
});

test('a composition drop over two overlapping screen recordings is refused', async ({ page }) => {
  await openDemo(page);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const project = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
  // A second masked screen track plays A conversation over the first screen cut.
  project.version = 4;
  project.tracks = [
    { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
    { id: 'screen-2', label: 'Screen 2 · Masked', kind: 'visual', role: 'screen' },
    { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
    { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
    { id: 'music', label: 'Music', kind: 'audio', gain: 0.22 },
  ];
  project.clips.push({
    id: 'o1',
    assetId: 'portrait',
    track: 'screen-2',
    start: 0,
    duration: 180,
    offset: 0,
  });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'p.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(footer(page)).toContainText('Project reopened');
  const box = (await page.locator('[data-role="screen"]').first().boundingBox())!;
  await dropFiles(page, page.locator('.compose-frame'), [sidecar()], {
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
  });
  await expect(footer(page)).toContainText('Drop cursor data on a screen recording');
  const { cursors } = await savedCursors(page);
  expect([cursors.landscape, cursors.portrait]).toEqual([undefined, undefined]);
});

// CLIP-11b review round 2.
test('the newest of two sidecars read at once wins, whichever finishes first', async ({ page }) => {
  const lastSample = async () =>
    (await savedCursors(page)).cursors.landscape.recording.samples.at(-1).timeMs;
  for (const order of [
    ['slow.cursor.json', 'slow2.cursor.json'],
    ['slow2.cursor.json', 'slow.cursor.json'],
  ]) {
    await openDemo(page);
    const release = await holdReads(page);
    await dropFiles(page, tile(page, 'Flower study'), [sidecar({ name: 'slow.cursor.json' })]);
    await dropFiles(page, tile(page, 'Flower study'), [
      sidecar({ name: 'slow2.cursor.json', text: ending(13000) }),
    ]);
    for (const name of order) await release(name);
    await expect(footer(page)).toContainText('Cursor attached to Flower study');
    await expect.poll(lastSample).toBe(13000);
  }
});

test('a composition drop reaches the screen under an empty upper screen track', async ({
  page,
}) => {
  await openDemo(page);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const project = JSON.parse(await readFile((await (await downloaded).path())!, 'utf8'));
  // A second masked screen track with no clips paints nothing over the first.
  project.version = 4;
  project.tracks = [
    { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
    { id: 'screen-2', label: 'Screen 2 · Masked', kind: 'visual', role: 'screen' },
    { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
    { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
    { id: 'music', label: 'Music', kind: 'audio', gain: 0.22 },
  ];
  await page.getByLabel('Open local project').setInputFiles({
    name: 'p.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(footer(page)).toContainText('Project reopened');
  const box = (await page.getByTestId('screen-mask').boundingBox())!;
  await dropFiles(page, page.locator('.compose-frame'), [sidecar()], {
    clientX: box.x + box.width / 2,
    clientY: box.y + box.height / 2,
  });
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  const { cursors } = await savedCursors(page);
  expect(cursors.landscape).toEqual({ recording: cursorFixture, offsetMs: 0 });
});

// CLIP-11b review round 3.
test('an equal reattach still outranks an older read in flight', async ({ page }) => {
  await openDemo(page);
  const target = tile(page, 'Flower study');
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  const release = await holdReads(page);
  await dropFiles(page, target, [sidecar({ name: 'slow.cursor.json', text: ending(13000) })]);
  await dropFiles(page, target, [sidecar()]);
  await expect(footer(page)).toContainText('Flower study already has this cursor data.');
  await release();
  await page.waitForTimeout(300);
  await expect(footer(page)).toContainText('Flower study already has this cursor data.');
  expect((await savedCursors(page)).cursors.landscape).toEqual({
    recording: cursorFixture,
    offsetMs: 0,
  });
});

test('an opened project keeps nothing of the last one’s cursor tracks alive', async ({ page }) => {
  await openDemo(page);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const file = await readFile((await (await downloaded).path())!);
  const marker = `retained-${Date.now()}`;
  const tagged = { ...cursorFixture, futureMetadata: { display: marker } };
  await dropFiles(page, tile(page, 'Flower study'), [sidecar({ text: JSON.stringify(tagged) })]);
  await expect(footer(page)).toContainText('Cursor attached to Flower study');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'p.clipper.json',
    mimeType: 'application/json',
    buffer: file,
  });
  await expect(footer(page)).toContainText('Project reopened');
  // Two renders retire React's previous-render copies of the old closures.
  await tile(page, 'A conversation').click();
  await tile(page, 'Flower study').click();
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    let snapshot = '';
    cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => (snapshot += chunk));
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
    return snapshot;
  };
  expect((await heap()).includes(marker)).toBe(false);
});

test('a composition drop through visible overlay text is refused', async ({ page }) => {
  await openDemo(page);
  const box = (await page.getByTestId('screen-mask').boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // Text with no background of its own, laid over the screen recording on the stage.
  await page.getByTestId('screen-mask').evaluate((el) => {
    const mask = el as HTMLElement;
    const label = document.createElement('span');
    label.textContent = 'Overlay caption';
    Object.assign(label.style, {
      position: 'absolute',
      left: `${mask.offsetLeft + mask.offsetWidth / 2}px`,
      top: `${mask.offsetTop + mask.offsetHeight / 2}px`,
      transform: 'translate(-50%, -50%)',
      font: '96px sans-serif',
      color: 'white',
    });
    mask.parentElement!.append(label);
  });
  expect(
    await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.tagName, [x, y]),
  ).toBe('SPAN');
  await dropFiles(page, page.locator('.compose-frame'), [sidecar()], { clientX: x, clientY: y });
  await expect(footer(page)).toContainText('Drop cursor data on a screen recording');
  expect((await savedCursors(page)).cursors.landscape).toBeUndefined();
});
