import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { choose, expectChoice, expectChoiceLabel } from './choice';

// CLIP-21: a 9:16 stage stacks screen over camera in thirds (the default, saved as no share) or
// halves (a share of 0.5). The Inspector names the split instead of a wide-stage percentage.

const status = (page: Page) => page.locator('.app-footer [role="status"]');
const split = (page: Page) => page.getByRole('combobox', { name: 'Portrait split' });
const share = (page: Page) => page.getByLabel('screen share percent', { exact: true });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

// The screen panel's height over the camera panel's, measured in the preview.
async function ratio(page: Page) {
  const [screen, camera] = await Promise.all(
    ['screen', 'camera'].map(async (id) => (await page.getByTestId(`${id}-mask`).boundingBox())!),
  );
  return screen.height / camera.height;
}

async function save(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const text = await readFile((await (await saved).path())!, 'utf8');
  return { text, layout: JSON.parse(text).layout as { aspect?: string; screenShare?: number } };
}

async function reopen(page: Page, text: string) {
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'split.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await expect(status(page)).toContainText('Project reopened');
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await choose(page.getByRole('combobox', { name: 'Export resolution' }), 'vertical');
});

test('a 9:16 stage splits in thirds, or halves as one Undo, and saves only halves', async ({
  page,
}) => {
  await expectChoice(split(page), 'thirds');
  await expect(share(page)).toHaveCount(0);
  await expect.poll(() => ratio(page)).toBeCloseTo(2, 1);
  expect('screenShare' in (await save(page)).layout).toBe(false);

  await choose(split(page), 'halves');
  await expect.poll(() => ratio(page)).toBeCloseTo(1, 1);
  const halves = await save(page);
  expect(halves.layout).toMatchObject({ aspect: 'vertical', screenShare: 0.5 });

  await undo(page).click();
  await expectChoice(split(page), 'thirds');
  await expect.poll(() => ratio(page)).toBeCloseTo(2, 1);

  await reopen(page, halves.text);
  await expectChoice(split(page), 'halves');
  await expect.poll(() => ratio(page)).toBeCloseTo(1, 1);

  // The share is one value for every aspect: a wide stage shows the halves as 50%.
  await choose(page.getByRole('combobox', { name: 'Export resolution' }), '1920');
  await expect(split(page)).toHaveCount(0);
  await expect(share(page)).toHaveValue('50');
});

test('a 9:16 project saved with another share shows it as Custom and keeps it', async ({
  page,
}) => {
  const { text } = await save(page);
  const file = JSON.parse(text);
  file.layout = { ...file.layout, aspect: 'vertical', screenShare: 0.6 };
  await reopen(page, JSON.stringify(file));
  await expectChoiceLabel(split(page), 'Custom 60%');
  await expect.poll(() => ratio(page)).toBeCloseTo(1.5, 1);
  expect((await save(page)).layout.screenShare).toBe(0.6);
  await choose(split(page), 'thirds');
  expect('screenShare' in (await save(page)).layout).toBe(false);
});
