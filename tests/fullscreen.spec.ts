import { test, expect, type Page } from '@playwright/test';

// Graphics needs new headless; see tests/infographics.spec.ts.
test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

const hint = (page: Page) => page.getByText('Exit fullscreen - Esc');
const fitButton = (page: Page) => page.getByRole('button', { name: 'Fit', exact: true });
const fullscreenClass = (page: Page) =>
  page.evaluate(() => document.fullscreenElement?.className ?? null);

async function openVideo(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function openGraphics(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  const unsupported = page.getByText('needs a browser with HTML-in-Canvas');
  const empty = page.getByText('This project has no slides yet.');
  await expect(unsupported.or(empty)).toBeVisible();
  test.skip(await unsupported.isVisible(), 'this Chrome cannot draw HTML into a canvas');
  await page.getByRole('button', { name: 'New slide' }).click();
  await expect(page.getByRole('listbox', { name: 'Layers' })).toBeVisible();
}

// The frame carries no line: no border, no outline, on it or its picture.
const frameLines = (page: Page, picture: string) =>
  page.evaluate((picture) => {
    const lines = (element: Element) => {
      const css = getComputedStyle(element);
      return [css.borderTopWidth, css.outlineStyle === 'none' ? '0px' : css.outlineWidth];
    };
    const frame = document.fullscreenElement!;
    return [...lines(frame), ...lines(frame.querySelector(picture)!)];
  }, picture);

for (const [mode, open, stage, picture] of [
  ['Video', openVideo, 'compose-stage', '.compose-frame'],
  ['Graphics', openGraphics, 'ig-stage', 'canvas'],
] as const) {
  test.describe(mode, () => {
    test('plain F and the Fit button play the composition fullscreen, and Esc exits', async ({
      page,
    }) => {
      await open(page);
      await page.locator('body').click({ position: { x: 4, y: 4 } });
      await page.keyboard.press('f');
      await expect.poll(() => fullscreenClass(page)).toContain(stage);
      await expect(hint(page)).toBeVisible();
      expect(await frameLines(page, picture)).toEqual(['0px', '0px', '0px', '0px']);
      await page.keyboard.press('f');
      await expect.poll(() => fullscreenClass(page)).toBeNull();
      await expect(hint(page)).toHaveCount(0);

      await fitButton(page).click();
      await expect.poll(() => fullscreenClass(page)).toContain(stage);
      await expect(hint(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect.poll(() => fullscreenClass(page)).toBeNull();
      await expect(hint(page)).toHaveCount(0);
    });

    test('F types into a text field and leaves the stage alone', async ({ page }) => {
      await open(page);
      // A number field refuses the character, a text field takes it; neither starts fullscreen.
      const [field, typed] =
        mode === 'Video'
          ? [page.getByRole('spinbutton', { name: 'Clip scale percent' }), '']
          : (await page.locator('canvas #text-heading').click(),
            [page.getByRole('textbox', { name: 'Layer name' }), 'f']);
      await field.click();
      const before = await field.inputValue();
      await page.keyboard.press('f');
      await expect(field).toHaveValue(before + typed);
      expect(await fullscreenClass(page)).toBeNull();
    });

    test('the hint stays two seconds, then fades; reduced motion drops it without a fade', async ({
      page,
    }) => {
      await open(page);
      await fitButton(page).click();
      const opacity = () => hint(page).evaluate((el) => getComputedStyle(el).opacity);
      const duration = () => hint(page).evaluate((el) => getComputedStyle(el).animationDuration);
      await expect(hint(page)).toBeVisible();
      expect(await opacity()).toBe('1');
      expect(await duration()).toBe('0.6s');
      await page.waitForTimeout(1200);
      expect(await opacity()).toBe('1');
      await expect.poll(opacity, { timeout: 6000 }).toBe('0');
      await page.keyboard.press('Escape');

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await fitButton(page).click();
      await expect(hint(page)).toBeVisible();
      expect(await duration()).toBe('0.001s');
      expect(await opacity()).toBe('1');
      await expect.poll(opacity, { timeout: 6000 }).toBe('0');
    });
  });
}
