import { test, expect, type Page } from '@playwright/test';

const storybookURL = process.env.STORYBOOK_URL || 'http://127.0.0.1:6006';

async function openLane(page: Page) {
  await page.goto(`${storybookURL}/iframe.html?id=editor-caption-lane--normal&viewMode=story`);
  const first = page.getByRole('button', { name: /^Select caption: Welcome/ });
  await expect(first).toBeVisible();
  await first.focus();
  // Where each keydown ends up once the lane is done with it: a key it handled stops at the lane.
  await page.evaluate(() => {
    Reflect.set(window, '__keys', []);
    window.addEventListener('keydown', (event) => {
      Reflect.get(window, '__keys').push({ key: event.key, prevented: event.defaultPrevented });
    });
  });
  return first;
}
const splits = (page: Page) => page.getByTestId('splits');
const reached = (page: Page) => page.evaluate(() => Reflect.get(window, '__keys') as unknown[]);

test('S cuts a caption at the playhead, once, however long it is held', async ({ page }) => {
  await openLane(page);
  await page.keyboard.press('s');
  await expect(splits(page)).toHaveText('1');
  await expect(page.getByTestId('captions')).toHaveText('3');
  // A held key repeats: the first press is the cut, the repeats are ignored.
  await page.keyboard.down('s');
  await page.keyboard.down('s');
  await page.keyboard.down('s');
  await page.keyboard.up('s');
  await expect(splits(page)).toHaveText('2');
});

for (const combo of ['Control+s', 'Meta+s', 'Alt+s', 'Shift+s', 'Control+Shift+s']) {
  test(`${combo} is not a cut: nothing splits and the key is left for the browser`, async ({
    page,
  }) => {
    await openLane(page);
    await page.keyboard.press(combo);
    // The key went on past the lane, so Save and the like still hear it, unprevented.
    await expect.poll(() => reached(page)).toHaveLength(combo.split('+').length);
    const keys = (await reached(page)) as { key: string; prevented: boolean }[];
    expect(keys.at(-1)).toEqual({ key: expect.stringMatching(/^s$/i), prevented: false });
    await expect(splits(page)).toHaveText('0');
  });
}
