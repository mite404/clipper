import { test, expect, type Page } from '@playwright/test';

// CLIP-18: a single-key action moves to another key from the Shortcuts dialog. A taken key is
// refused, the choice stays in this browser, the command menu shows it, and Reset all undoes it.

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Keyboard shortcuts' });
const keyFor = (page: Page, action: string) =>
  dialog(page).getByRole('button', { name: `Change key for ${action}`, exact: true });
const message = (page: Page) => dialog(page).getByRole('status');
const razor = (page: Page) => page.getByRole('button', { name: 'Razor tool', exact: true });
const selection = (page: Page) => page.getByRole('button', { name: 'Selection tool', exact: true });

async function ready(page: Page) {
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function shortcuts(page: Page) {
  await page.getByRole('button', { name: 'Shortcuts', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

async function backToEditing(page: Page) {
  await dialog(page).getByRole('button', { name: 'Back to editing' }).click();
  await expect(dialog(page)).toBeHidden();
}

// Presses `key` and says whether Razor is the tool afterwards.
async function armsRazor(page: Page, key: string) {
  await page.keyboard.press('v');
  await expect(selection(page)).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press(key);
  return (await razor(page).getAttribute('aria-pressed')) === 'true';
}

test('Razor moves to R, refusing a taken key, and keeps R after a reload until Reset all', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  await shortcuts(page);
  await expect(keyFor(page, 'Razor tool')).toHaveText('C');

  await keyFor(page, 'Razor tool').click();
  await page.keyboard.press('v');
  await expect(message(page)).toHaveText('V is taken by Selection tool.');
  // S cuts a focused caption, so it stays with the caption lane.
  await page.keyboard.press('s');
  await expect(message(page)).toContainText('stay fixed');
  await page.keyboard.press('Meta+r');
  await expect(message(page)).toContainText('without Shift');
  await page.keyboard.press('r');
  await expect(message(page)).toHaveText('Razor tool is now R.');
  await expect(keyFor(page, 'Razor tool')).toHaveText('R');
  await expect(keyFor(page, 'Selection tool')).toHaveText('V');
  await backToEditing(page);

  expect(await armsRazor(page, 'c')).toBe(false);
  expect(await armsRazor(page, 'r')).toBe(true);
  await expect(razor(page)).toHaveAttribute('aria-keyshortcuts', 'R');
  await expect(selection(page)).toHaveAttribute('aria-keyshortcuts', 'V');

  await page.getByRole('button', { name: 'Search commands' }).click();
  const menu = page.getByRole('dialog', { name: 'Command menu' });
  await expect(menu.getByRole('option', { name: /^Razor tool/ })).toContainText('R');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await page.reload();
  await ready(page);
  expect(await armsRazor(page, 'r')).toBe(true);

  await shortcuts(page);
  await expect(keyFor(page, 'Razor tool')).toHaveText('R');
  await dialog(page).getByRole('button', { name: 'Reset all' }).click();
  await expect(keyFor(page, 'Razor tool')).toHaveText('C');
  await backToEditing(page);
  expect(await armsRazor(page, 'r')).toBe(false);
  expect(await armsRazor(page, 'c')).toBe(true);
});

test('Escape while waiting for a key keeps the old key and the dialog open', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await shortcuts(page);
  await keyFor(page, 'Create zoom at playhead (4 seconds)').click();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeVisible();
  await expect(keyFor(page, 'Create zoom at playhead (4 seconds)')).toHaveText('B');
});

test('a saved set that gives two actions one key is dropped whole for the defaults', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('clipper.shortcuts', JSON.stringify({ 'razor-tool': 'V' })),
  );
  await page.goto('/');
  await ready(page);
  await expect(razor(page)).toHaveAttribute('aria-keyshortcuts', 'C');
  await shortcuts(page);
  await expect(keyFor(page, 'Razor tool')).toHaveText('C');
  await expect(keyFor(page, 'Selection tool')).toHaveText('V');
});
