import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The demo's clips end at frame 360; the first screen clip ends at 180. Deleting the rest shortens
// the sequence to 180 frames.
const LATER = ['s2', 'c1', 'a1', 'a2'];

const blocks = (page: Page) => page.getByRole('button', { name: 'Select zoom', exact: true });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

async function addZoomAt(page: Page, frame: number) {
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill(String(frame));
  await page.getByRole('button', { name: 'Add zoom at playhead', exact: true }).first().click();
  await expect(blocks(page)).toHaveCount(1);
}

async function shorten(page: Page) {
  for (const id of LATER) {
    await page.locator(`[data-clip="${id}"]`).click();
    await page.keyboard.press('Delete');
  }
  await expect(page.getByRole('slider', { name: 'Timeline playhead' })).toHaveAttribute(
    'max',
    '179',
  );
}

async function savedZooms(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8')).zooms as unknown[];
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
});

test('a zoom that starts past the new end is hidden, kept in the file, and back after Undo', async ({
  page,
}) => {
  await addZoomAt(page, 300);
  await shorten(page);
  await expect(blocks(page)).toHaveCount(0);
  expect(await savedZooms(page)).toHaveLength(1);
  await undo(page).click(); // the last deletion: the sequence is 360 frames again
  await expect(blocks(page)).toHaveCount(1);
});

test('a zoom that starts inside the new sequence and ends past it stays visible', async ({
  page,
}) => {
  await addZoomAt(page, 150); // frames 150 to 270
  await shorten(page);
  await expect(blocks(page)).toHaveCount(1);
});
