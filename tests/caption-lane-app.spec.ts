import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { stage, TEXT, white } from './caption-pixels';

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

type Saved = {
  media: { id: string; transcript?: unknown }[];
  captions?: { items: { id: string; start: number; duration: number; text: string }[] };
};

const status = (page: Page) => page.locator('.app-footer [role="status"]');
const create = (page: Page) => page.getByRole('button', { name: 'Create captions', exact: true });
const lane = (page: Page) => page.getByRole('button', { name: /^Select caption: / });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const playhead = (page: Page) => page.getByRole('slider', { name: 'Timeline playhead' });
// Near-white pixels where bottom captions sit in the preview.
const strip = async (page: Page) => (await white(page, await stage(page).screenshot())).count;

async function save(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8')) as Saved;
}

// Reopens the demo with a transcript on its voice source: what a finished Transcribe leaves.
async function withTranscript(page: Page) {
  const file = await save(page);
  const voice = file.media.find((m) => m.id === 'voice')!;
  voice.transcript = {
    model: 'whisper-tiny.en@794207f',
    segments: [
      { start: 1, end: 4, text: 'Welcome to the walkthrough of the editor.' },
      { start: 5, end: 8, text: 'Every caption is one undo step.' },
    ],
  };
  await page.getByLabel('Open local project').setInputFiles({
    name: 'spoken.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
}

test('captions are off until a Transcribe has finished, then Create captions turns them on', async ({
  page,
}) => {
  await openEditor(page);
  await expect(create(page)).toBeDisabled();
  await expect(lane(page)).toHaveCount(0);
  await withTranscript(page);
  await expect(create(page)).toBeEnabled();
  await expect(lane(page)).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();
  await create(page).click();
  await expect(lane(page)).toHaveCount(2);
  await expect(status(page)).toContainText('Created 2 captions');
  // One step: Undo takes them all away again, and the lane with them.
  await undo(page).click();
  await expect(lane(page)).toHaveCount(0);
});

test('a caption split with S is one Undo, and the captions are saved and reopened', async ({
  page,
}) => {
  await openEditor(page);
  await withTranscript(page);
  await playhead(page).fill('90');
  const bare = await strip(page);
  await create(page).click();
  await expect(lane(page)).toHaveCount(2);
  await playhead(page).fill('60');
  await lane(page).first().focus();
  await page.keyboard.press('s');
  await expect(lane(page)).toHaveCount(3);
  await undo(page).click();
  await expect(lane(page)).toHaveCount(2);
  // Split again for the file: three captions are saved, in the Edit.
  await lane(page).first().focus();
  await page.keyboard.press('s');
  await expect(lane(page)).toHaveCount(3);
  const file = await save(page);
  expect(file.captions!.items).toHaveLength(3);
  await page.getByLabel('Open local project').setInputFiles({
    name: 'captioned.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await expect(lane(page)).toHaveCount(3);
  // The reopened captions are painted: the caption strip at 3 s gains text over the same frame
  // before Create captions.
  await playhead(page).fill('90');
  await expect.poll(async () => (await strip(page)) - bare).toBeGreaterThan(TEXT);
});

test('Ctrl+S and Cmd+S with the caption lane focused are not a cut: nothing splits', async ({
  page,
}) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  await playhead(page).fill('60');
  await lane(page).first().focus();
  await page.evaluate(() => {
    Reflect.set(window, '__saves', []);
    window.addEventListener('keydown', (e) =>
      Reflect.get(window, '__saves').push([e.key, e.ctrlKey, e.metaKey, e.defaultPrevented]),
    );
  });
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Meta+s');
  const keys = await page.evaluate(() => Reflect.get(window, '__saves') as unknown[][]);
  const presses = keys.filter(([key]) => key === 's');
  expect(presses).toHaveLength(2);
  expect(presses.every((press) => press[3] === false)).toBe(true);
  await expect(lane(page)).toHaveCount(2);
  await expect(undo(page)).toBeEnabled(); // the Create step only
  await undo(page).click();
  await expect(lane(page)).toHaveCount(0);
});

test('a caption moved with the arrow key is one Undo', async ({ page }) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  const starts = async () =>
    (await save(page)).captions!.items.map((item) => [item.start, item.duration]);
  const before = await starts();
  await lane(page).first().focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(starts).not.toEqual(before);
  await undo(page).click();
  await expect.poll(starts).toEqual(before);
});

test('deleting the voice clip takes its captions with it in the same Undo', async ({ page }) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  await expect(lane(page)).toHaveCount(2);
  await page.locator('[data-clip="a1"]').click();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-clip="a1"]')).toHaveCount(0);
  await expect(lane(page)).toHaveCount(0);
  await undo(page).click();
  await expect(page.locator('[data-clip="a1"]')).toHaveCount(1);
  await expect(lane(page)).toHaveCount(2);
});

test('the caption lane has its own row: its blocks sit above the New screen track row, not in it', async ({
  page,
}) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  const block = (await lane(page).first().boundingBox())!;
  const row = (await page.getByTestId('create-screen').boundingBox())!;
  const zooms = (await page.getByText('Add a zoom to bring the details closer').boundingBox())!;
  expect(block.height).toBeGreaterThan(15);
  expect(block.y + block.height).toBeLessThanOrEqual(row.y + 1);
  expect(block.y).toBeGreaterThanOrEqual(zooms.y + zooms.height - 1); // below the zoom lane
  await lane(page).first().click(); // a real pointer reaches it: nothing covers it
  await expect(lane(page).first()).toHaveAttribute('class', /selected/);
});

test('the Create captions button leaves the page no wider than a 320 px window', async ({
  page,
}) => {
  await openEditor(page);
  await page.setViewportSize({ width: 320, height: 1000 });
  await expect(create(page)).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320);
});

// In and Out at the given frames, as the keys set them on the timeline.
async function mark(page: Page, from: number, to: number) {
  await page.locator('[data-clip="c1"]').click();
  await playhead(page).fill(String(from));
  await page.keyboard.press('i');
  await playhead(page).fill(String(to));
  await page.keyboard.press('o');
}

test('Create captions over a range that cuts a caption whose split ID is taken keeps the editor up', async ({
  page,
}) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  // A caption `cap` over frames 30 to 120, and a later one already named what its cut would be.
  const file = await save(page);
  const items = [
    { id: 'cap', start: 30, duration: 90, text: 'one two three four five six', clipId: 'a1' },
    { id: 'cap-106', start: 200, duration: 60, text: 'later words here', clipId: 'a1' },
  ];
  await page.getByLabel('Open local project').setInputFiles({
    name: 'named.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...file, captions: { ...file.captions, items } })),
  });
  await expect(status(page)).toContainText('Project reopened');
  await expect(lane(page)).toHaveCount(2);
  await mark(page, 45, 105);
  await create(page).click();
  await expect(status(page)).toContainText('Created');
  const ids = (await save(page)).captions!.items.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toContain('cap');
  expect(ids).toContain('cap-106');
});

test('Create captions is off while In is after Out, and rebuilds everything only with no marks', async ({
  page,
}) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  const ids = async () => (await save(page)).captions!.items.map((item) => item.id);
  const before = await ids();
  await mark(page, 100, 60);
  await expect(create(page)).toBeDisabled();
  await expect(create(page)).toHaveAttribute('title', 'In must come before Out');
  expect(await ids()).toEqual(before);
});

test('two arrow-key moves of a caption are two Undo steps', async ({ page }) => {
  await openEditor(page);
  await withTranscript(page);
  await create(page).click();
  const start = async () => (await save(page)).captions!.items[0].start;
  expect(await start()).toBe(30);
  await lane(page).first().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(start).toBe(32);
  await undo(page).click();
  await expect.poll(start).toBe(31);
  await undo(page).click();
  await expect.poll(start).toBe(30);
});
