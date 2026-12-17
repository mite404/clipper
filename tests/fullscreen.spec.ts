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
  // The starter slide is the one under test, so the bundled demo slides stay out of the pool.
  await page.route('**/scenes/demo/*.html', (route) => route.fulfill({ status: 404 }));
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

const fitName = { name: 'Fit', exact: true } as const;
const lines = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('.ig-stage canvas')!;
    const edge = (element: Element) => {
      const css = getComputedStyle(element);
      return [css.borderTopWidth, css.outlineStyle === 'none' ? '0px' : css.outlineWidth];
    };
    return [...edge(canvas), ...edge(document.fullscreenElement!)];
  });

test('Graphics fits the whole composition when zoomed, and the zoom returns on exit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openGraphics(page);
  const canvas = page.getByLabel('Scene', { exact: true });
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -400);
  const zoom = () => canvas.evaluate((el) => (el as HTMLElement).style.transform);
  await expect.poll(zoom).not.toBe('');
  const zoomed = await zoom();
  await page.getByRole('button', fitName).click();
  await expect.poll(() => fullscreenClass(page)).toContain('ig-stage');
  const full = (await canvas.boundingBox())!;
  expect(full.x).toBeGreaterThanOrEqual(0);
  expect(full.y).toBeGreaterThanOrEqual(0);
  expect(full.x + full.width).toBeLessThanOrEqual(1441);
  expect(full.y + full.height).toBeLessThanOrEqual(1001);
  // The wheel does not move a zoom nobody can see.
  await page.mouse.wheel(0, -400);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullscreenClass(page)).toBeNull();
  expect(await zoom()).toBe(zoomed);
});

for (const [mode, open] of [
  ['Video', openVideo],
  ['Graphics', openGraphics],
] as const)
  test(`${mode}: F and Fit never throw when fullscreen is refused or absent`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      const rejections: string[] = [];
      Object.assign(window, { rejections });
      addEventListener('unhandledrejection', (event) => rejections.push(String(event.reason)));
      Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('refused'));
    });
    await open(page);
    await page.locator('body').click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('f');
    await page.getByRole('button', fitName).click();
    await page.waitForTimeout(300);
    expect(await fullscreenClass(page)).toBeNull();
    expect(
      await page.evaluate(() => (window as unknown as { rejections: string[] }).rejections),
    ).toEqual([]);
    expect(errors).toEqual([]);
    // No Fullscreen API at all: the caption is static and F does nothing.
    await page.evaluate(() => {
      Reflect.deleteProperty(Element.prototype, 'requestFullscreen');
      Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined });
    });
    await page.keyboard.press('f');
    await page.waitForTimeout(300);
    expect(errors).toEqual([]);
  });

test('Graphics: Esc after a keyboard Fit puts focus back on Fit', async ({ page }) => {
  await openGraphics(page);
  const fit = page.getByRole('button', fitName);
  await fit.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => fullscreenClass(page)).toContain('ig-stage');
  expect(await lines(page)).toEqual(['0px', '0px', '0px', '0px']);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullscreenClass(page)).toBeNull();
  await expect(fit).toBeFocused();
  expect(await fit.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
  await expect(fit).toHaveAttribute('aria-pressed', 'false');
});

test('Graphics: a drag in fullscreen edits nothing, and editing and the selection survive Esc', async ({
  page,
}) => {
  await openGraphics(page);
  const heading = page.locator('canvas #text-heading');
  await heading.click();
  const selected = page.getByRole('option', { selected: true });
  await expect(selected).toContainText('text-heading');
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('clipper.slides')!).slides[0].html as string,
    );
  const drag = async () => {
    const box = (await heading.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y + 30, { steps: 8 });
    await page.mouse.up();
  };
  const before = await saved();
  await page.getByRole('button', fitName).click();
  await expect.poll(() => fullscreenClass(page)).toContain('ig-stage');
  await drag();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullscreenClass(page)).toBeNull();
  expect(await saved()).toBe(before);
  await expect(selected).toContainText('text-heading');
  // Out of fullscreen the same drag moves the layer.
  await drag();
  await expect.poll(saved).not.toBe(before);
});

test('Graphics: an armed Record move waits through fullscreen, and records after Esc', async ({
  page,
}) => {
  await openGraphics(page);
  const heading = page.locator('canvas #text-heading');
  await heading.click();
  await page.getByRole('button', { name: 'Record move' }).click();
  await page.getByLabel('Arrival frame').fill('180');
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('clipper.slides')!).slides[0].html as string,
    );
  const drag = async () => {
    const box = (await heading.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y + 30, { steps: 8 });
    await page.mouse.up();
  };
  const before = await saved();
  await page.getByRole('button', fitName).click();
  await expect.poll(() => fullscreenClass(page)).toContain('ig-stage');
  await drag();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullscreenClass(page)).toBeNull();
  expect(await saved()).toBe(before);
  // Still armed: the same drag now records the move.
  await drag();
  await expect.poll(saved).toContain('clipper-position');
});

test('Graphics: an Alt+Shift+P key chord in fullscreen adds no keyframe', async ({ page }) => {
  await openGraphics(page);
  await page.locator('canvas #text-heading').click();
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('clipper.slides')!).slides[0].html as string,
    );
  const before = await saved();
  await page.getByRole('button', fitName).click();
  await expect.poll(() => fullscreenClass(page)).toContain('ig-stage');
  await page.keyboard.press('Alt+Shift+KeyP');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullscreenClass(page)).toBeNull();
  expect(await saved()).toBe(before);
  // The chord is back after the exit.
  await page.keyboard.press('Alt+Shift+KeyP');
  await expect.poll(saved).not.toBe(before);
});

test('Graphics: other Alt keys still reach the page in fullscreen', async ({ page }) => {
  await page.addInitScript(() => {
    const seen = { count: 0 };
    Object.assign(window, { seen });
    document.addEventListener('keydown', (event) => {
      if (event.altKey && event.code === 'KeyJ') seen.count++;
    });
  });
  await openGraphics(page);
  await page.locator('canvas #text-heading').click();
  const count = () =>
    page.evaluate(() => (window as unknown as { seen: { count: number } }).seen.count);
  await page.keyboard.press('Alt+KeyJ');
  expect(await count()).toBe(1);
  await page.getByRole('button', fitName).click();
  await expect.poll(() => fullscreenClass(page)).toContain('ig-stage');
  await page.keyboard.press('Alt+KeyJ');
  expect(await count()).toBe(2);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullscreenClass(page)).toBeNull();
  await page.keyboard.press('Alt+KeyJ');
  expect(await count()).toBe(3);
});
