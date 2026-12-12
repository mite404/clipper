import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

type SavedClip = {
  id: string;
  track: string;
  start: number;
  duration: number;
  offset: number;
  assetId: string;
};
type SavedFile = { clips: SavedClip[]; media: { id: string }[]; teaser?: unknown };

const tray = (page: Page) => page.getByRole('region', { name: 'Teaser', exact: true });
const addRange = (page: Page) => tray(page).getByRole('button', { name: 'Add range', exact: true });
const saveTeaser = (page: Page) =>
  tray(page).getByRole('button', { name: 'Save teaser', exact: true });
const parts = (page: Page) => tray(page).getByRole('listitem');
const status = (page: Page) => page.locator('.app-footer [role="status"]');
const playhead = (page: Page) => page.getByRole('slider', { name: 'Timeline playhead' });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

// The timeline's keys belong to it after a press on a clip; In and Out mark the playhead frame.
async function setPoints(page: Page, from: number, to: number) {
  await page.getByTestId('track-screen').getByRole('button').first().click();
  await playhead(page).fill(String(from));
  await page.keyboard.press('i');
  await playhead(page).fill(String(to));
  await page.keyboard.press('o');
}

async function download(page: Page, click: () => Promise<void>) {
  const saved = page.waitForEvent('download');
  await click();
  const file = await saved;
  const json = JSON.parse(readFileSync((await file.path())!, 'utf8')) as SavedFile;
  return { name: file.suggestedFilename(), json };
}

const length = (file: SavedFile) => Math.max(...file.clips.map((c) => c.start + c.duration));

test('the tray adds the range between In and Out, in the order added, and Save teaser joins them', async ({
  page,
}) => {
  await openEditor(page);
  await expect(tray(page)).toContainText('No ranges yet');
  await expect(addRange(page)).toBeDisabled();
  await expect(addRange(page)).toHaveAttribute('title', 'Set In and Out first');
  await expect(saveTeaser(page)).toBeDisabled();

  await setPoints(page, 90, 239);
  await addRange(page).click();
  await setPoints(page, 0, 59);
  await addRange(page).click();
  await expect(parts(page)).toHaveCount(2);
  await expect(parts(page).nth(0)).toContainText('3.0–8.0 s');
  await expect(parts(page).nth(1)).toContainText('0.0–2.0 s');

  const teaser = await download(page, () => saveTeaser(page).click());
  await expect(status(page)).toContainText('Teaser saved: 2 ranges, 210 frames');
  expect(teaser.name).toBe('developer-walkthrough-teaser-2-ranges.clipper.json');
  expect(length(teaser.json)).toBe(210);
  // Order added: the range 3.0 to 8.0 s first, then 0.0 to 2.0 s, which starts at frame 150.
  const screens = teaser.json.clips.filter((c) => c.track === 'screen');
  expect(screens.map((c) => [c.start, c.duration, c.offset])).toEqual([
    [0, 90, 90],
    [90, 60, 210],
    [150, 60, 0],
  ]);

  // The tray, the open project and its history are as they were.
  await expect(parts(page)).toHaveCount(2);
  await expect(undo(page)).toBeDisabled();

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: teaser.name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(teaser.json)),
  });
  await expect(status(page)).toContainText('Project reopened');
  // A new project is not what those ranges were taken from.
  await expect(tray(page)).toContainText('No ranges yet');
  await expect(playhead(page)).toHaveAttribute('max', '209');
});

test('a range can be removed, and the tray is neither undoable nor saved with the project', async ({
  page,
}) => {
  await openEditor(page);
  await setPoints(page, 90, 239);
  await addRange(page).click();
  await setPoints(page, 0, 59);
  await addRange(page).click();
  await expect(undo(page)).toBeDisabled();

  await tray(page).getByRole('button', { name: 'Remove range 1', exact: true }).click();
  await expect(parts(page)).toHaveCount(1);
  await expect(parts(page).nth(0)).toContainText('0.0–2.0 s');
  await expect(undo(page)).toBeDisabled();

  const teaser = await download(page, () => saveTeaser(page).click());
  await expect(status(page)).toContainText('Teaser saved: 1 range, 60 frames');
  expect(length(teaser.json)).toBe(60);

  const project = await download(page, () =>
    page.getByRole('button', { name: 'Save project', exact: true }).click(),
  );
  expect(JSON.stringify(project.json)).not.toMatch(/teaser/i);
  expect(Math.max(...project.json.clips.map((c) => c.start + c.duration))).toBe(360);

  await tray(page).getByRole('button', { name: 'Remove range 1', exact: true }).click();
  await expect(tray(page)).toContainText('No ranges yet');
  await expect(saveTeaser(page)).toBeDisabled();
});

test('a last range that ends in a gap is refused, naming its number, and the tray is kept', async ({
  page,
}) => {
  await openEditor(page);
  const file = (
    await download(page, () =>
      page.getByRole('button', { name: 'Save project', exact: true }).click(),
    )
  ).json;
  // Clips at 0 to 10 and 100 to 110: a range of 0 to 20 holds only 10 playable frames.
  const [first, second] = file.clips.filter((c) => c.track === 'screen');
  file.clips = [
    { ...first, start: 0, duration: 10 },
    { ...second, id: 'late', start: 100, duration: 10 },
  ];
  await page.getByLabel('Open local project').setInputFiles({
    name: 'gappy.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await setPoints(page, 0, 9);
  await addRange(page).click();
  await setPoints(page, 0, 19);
  await addRange(page).click();
  await expect(parts(page)).toHaveCount(2);

  await saveTeaser(page).click();
  await expect(status(page)).toContainText(
    'Could not save teaser. Range 2: ends 10 frames after its last clip',
  );
  await expect(parts(page)).toHaveCount(2);
  // Removing the range that cannot be represented lets the teaser save.
  await tray(page).getByRole('button', { name: 'Remove range 2', exact: true }).click();
  const teaser = await download(page, () => saveTeaser(page).click());
  expect(length(teaser.json)).toBe(10);
});

// Whether the chip list runs past either edge of its box, read from the layout.
const clipping = (page: Page) =>
  tray(page)
    .getByRole('list')
    .evaluate((el) => ({
      start: el.scrollLeft > 1,
      end: el.scrollWidth - el.clientWidth - el.scrollLeft > 1,
      marked: { start: el.hasAttribute('data-clip-start'), end: el.hasAttribute('data-clip-end') },
    }));

test('a chip that runs past the edge of the tray is always signalled, at either end', async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await openEditor(page);
  for (const [from, to] of [
    [90, 239],
    [0, 59],
    [300, 359],
    [120, 179],
  ]) {
    await setPoints(page, from, to);
    await addRange(page).click();
  }
  const list = tray(page).getByRole('list');
  // The marks catch up with the layout within a frame of it changing, and are exactly its facts:
  // a chip is cut off on that side, or none is.
  const check = (start: boolean, end: boolean) =>
    expect
      .poll(async () => {
        const seen = await clipping(page);
        return [seen.start, seen.end, seen.marked.start, seen.marked.end];
      })
      .toEqual([start, end, start, end]);
  await check(false, true);
  await list.evaluate((el) => (el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2));
  await check(true, true);
  await list.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await check(true, false);
  // Tabbing to a chip that is out of view still scrolls it in, and the marks follow.
  await list.evaluate((el) => (el.scrollLeft = 0));
  await tray(page).getByRole('button', { name: 'Remove range 4', exact: true }).focus();
  await expect(
    tray(page).getByRole('button', { name: 'Remove range 4', exact: true }),
  ).toBeInViewport();
  await check(true, false);

  // Fewer chips fit: nothing is cut off and nothing is marked. So does a wider window.
  for (const index of [4, 3, 2])
    await tray(page)
      .getByRole('button', { name: `Remove range ${index}`, exact: true })
      .click();
  await check(false, false);
  await tray(page).getByRole('button', { name: 'Remove range 1', exact: true }).click();
  await expect(tray(page)).toContainText('No ranges yet');
  await setPoints(page, 90, 239);
  for (let i = 0; i < 4; i++) await addRange(page).click();
  await check(false, true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect
    .poll(async () => (await clipping(page)).marked)
    .toEqual({ start: false, end: false });
});

test("the command menu adds a range and saves the teaser, under the tray buttons' rules", async ({
  page,
}) => {
  await openEditor(page);
  const menu = page.getByRole('dialog', { name: 'Command menu' });
  const row = (name: string) => menu.getByRole('option', { name, exact: true });
  const run = async (name: string) => {
    await page.getByRole('button', { name: 'Search commands' }).click();
    await row(name).click();
    await expect(menu).toBeHidden();
  };
  // Nothing marked and nothing in the tray: both are off, as the tray's buttons are.
  await page.getByRole('button', { name: 'Search commands' }).click();
  await expect(row('Add range to teaser')).toHaveAttribute('aria-disabled', 'true');
  await expect(row('Save teaser')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  await setPoints(page, 90, 239);
  await run('Add range to teaser');
  await expect(parts(page)).toHaveCount(1);
  await expect(parts(page).nth(0)).toContainText('3.0–8.0 s');
  // In after Out leaves no range: Add is off again, Save teaser is on.
  await playhead(page).fill('50');
  await page.keyboard.press('o');
  await page.getByRole('button', { name: 'Search commands' }).click();
  await expect(row('Add range to teaser')).toHaveAttribute('aria-disabled', 'true');
  await expect(row('Save teaser')).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');

  const teaser = await download(page, () => run('Save teaser'));
  await expect(status(page)).toContainText('Teaser saved: 1 range, 150 frames');
  expect(length(teaser.json)).toBe(150);
  await expect(parts(page)).toHaveCount(1);
  await expect(undo(page)).toBeDisabled();
});
