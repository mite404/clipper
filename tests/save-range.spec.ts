import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

type SavedClip = { id: string; track: string; start: number; duration: number; assetId: string };
type SavedFile = { clips: SavedClip[]; media: { id: string }[]; chapters?: { frame: number }[] };

const saveRange = (page: Page) => page.getByRole('button', { name: 'Save range', exact: true });
const status = (page: Page) => page.locator('.app-footer [role="status"]');
const playhead = (page: Page) => page.getByRole('slider', { name: 'Timeline playhead' });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const inPoint = (page: Page) => page.getByTestId('timeline-in-point');
const outPoint = (page: Page) => page.getByTestId('timeline-out-point');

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
  return {
    name: file.suggestedFilename(),
    json: JSON.parse(readFileSync((await file.path())!, 'utf8')) as SavedFile,
  };
}

test('Save range is off until In and Out are set, and says what to do', async ({ page }) => {
  await openEditor(page);
  await expect(saveRange(page)).toBeDisabled();
  await expect(saveRange(page)).toHaveAttribute('title', 'Set In and Out first');
  await setPoints(page, 60, 200);
  await expect(saveRange(page)).toBeEnabled();
  // In after Out leaves nothing to save, so it is off again.
  await playhead(page).fill('50');
  await page.keyboard.press('o');
  await expect(saveRange(page)).toBeDisabled();
});

test('Save range downloads the range as its own project and leaves this one alone', async ({
  page,
}) => {
  await openEditor(page);
  // A fifth source no clip uses: the whole project embeds it, the range must not.
  await page.getByLabel('Import local media').setInputFiles(['tests/fixtures/jfk.m4a']);
  await expect(page.getByTestId('media-status')).toHaveText('5 assets ready');
  const whole = await download(page, () =>
    page.getByRole('button', { name: 'Save project', exact: true }).click(),
  );
  await setPoints(page, 90, 239);
  const before = await page.getByTestId('track-screen').locator('.timeline-clip').count();
  const range = await download(page, () => saveRange(page).click());
  await expect(status(page)).toContainText('Range saved');

  // A file of its own: a name that says so, 150 frames from frame 0, only the media it uses.
  expect(range.name).toBe('developer-walkthrough-range-90-240.clipper.json');
  const end = Math.max(...range.json.clips.map((c) => c.start + c.duration));
  expect(Math.min(...range.json.clips.map((c) => c.start))).toBe(0);
  expect(end).toBe(150);
  const used = new Set(range.json.clips.map((c) => c.assetId));
  expect(range.json.media.map((m) => m.id).sort()).toEqual([...used].sort());
  expect([whole.json.media.length, range.json.media.length]).toEqual([5, 4]);

  // The open project, its history and its points are as they were.
  await expect(undo(page)).toBeDisabled();
  await expect(page.getByTestId('track-screen').locator('.timeline-clip')).toHaveCount(before);
  await expect(inPoint(page)).toHaveAttribute('aria-label', 'Timeline in at 00:03:00');
  await expect(outPoint(page)).toHaveAttribute('aria-label', 'Timeline out at 00:07:29');

  // Opening the range gives that clip back.
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: range.name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(range.json)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await expect(page.getByTestId('media-status')).toHaveText(
    `${range.json.media.length} assets ready`,
  );
});

test('a last range that ends in a gap is refused with its reason, and the points stay', async ({
  page,
}) => {
  await openEditor(page);
  const file = (
    await download(page, () =>
      page.getByRole('button', { name: 'Save project', exact: true }).click(),
    )
  ).json as SavedFile & { version: number };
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
  await setPoints(page, 0, 19);
  await saveRange(page).click();
  await expect(status(page)).toContainText(
    'Could not save range. Range 1: ends 10 frames after its last clip',
  );
  await expect(inPoint(page)).toHaveAttribute('aria-label', 'Timeline in at 00:00:00');
  await expect(outPoint(page)).toHaveAttribute('aria-label', 'Timeline out at 00:00:19');
});
