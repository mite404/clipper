import { expect, test } from '@playwright/test';

test.use({
  channel: 'chromium',
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test('narrowing an open slide suppresses the move cursor without clearing selection', async ({
  page,
}) => {
  // The starter's #text-heading is the slide under test, so the bundled demo slides stay out.
  await page.route('**/scenes/demo/*.html', (route) => route.fulfill({ status: 404 }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const canvas = page.getByLabel('Scene', { exact: true });
  const heading = canvas.locator('#text-heading');
  await expect(heading).toBeVisible(); // → the layer is drawn before the mouse goes to it
  const hover = async () => {
    const at = (await heading.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 5 });
  };
  await hover();
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await hover();
  await expect(canvas).toHaveCSS('cursor', 'move');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Expand mobile preview' }).click();
  await expect(page.getByRole('button', { name: 'Return to floating preview' })).toBeVisible();
  await expect(page.locator('.ig-handles')).toHaveCount(1);
  await hover();
  await expect(canvas).toHaveCSS('cursor', 'default');
});

test('only a slide floats on a phone and keeps playing through both double taps', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready');
  await expect(page.getByRole('button', { name: 'Expand mobile preview' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Infographics' }).tap();
  await page.getByRole('button', { name: 'New slide' }).tap();
  await page.getByRole('option', { name: /text-step-2/ }).tap();
  const picture = page.locator('.ig-stage');
  const frame = page.getByRole('slider', { name: 'Scene frame', includeHidden: true });
  await expect(picture).toBeVisible();
  const handles = picture.locator('.ig-handles');
  await expect(handles).toHaveCount(1);
  await expect(handles).toBeHidden();
  const before = (await picture.boundingBox())!;
  expect(before.width).toBeLessThan(200);
  expect(before.x + before.width).toBeCloseTo(378, 0);
  expect(before.y + before.height).toBeCloseTo(832, 0);
  await page.getByRole('button', { name: 'Play scene', exact: true }).tap();
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(0);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  for (const [x, y] of [
    [12, 12],
    [378 - before.width, 12],
    [12, 832 - before.height],
    [(390 - before.width) / 2, (844 - before.height) / 2],
  ]) {
    const box = (await picture.boundingBox())!;
    await touch('touchStart', box.x + 35, box.y + 22);
    await touch('touchMove', x + 35, y + 22);
    await touch('touchEnd');
    await expect.poll(async () => Math.round((await picture.boundingBox())!.x)).toBe(Math.round(x));
    await expect.poll(async () => Math.round((await picture.boundingBox())!.y)).toBe(Math.round(y));
  }
  const center = (await picture.boundingBox())!;
  const twice = async (x: number, y: number) => {
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
  };
  await twice(center.x + 45, center.y + 24);
  const restore = page.getByRole('button', { name: 'Return to floating preview' });
  await expect(restore).toBeInViewport();
  await expect(handles).toBeHidden();
  expect((await picture.boundingBox())!.width).toBeCloseTo(390, 0);
  // Tap the selected layer after its entrance, when it can receive pointer events.
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(129);
  const at = await frame.inputValue();
  const layer = (await picture.locator('#text-step-2').boundingBox())!;
  await twice(layer.x + layer.width / 2, layer.y + layer.height / 2);
  await expect(restore).toBeHidden();
  await expect.poll(async () => (await picture.boundingBox())!.x).toBeCloseTo(center.x, 0);
  await expect.poll(async () => (await picture.boundingBox())!.y).toBeCloseTo(center.y, 0);
  await expect.poll(() => frame.inputValue()).not.toBe(at);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.getByRole('button', { name: 'Expand mobile preview' })).toBeHidden();
  expect((await picture.boundingBox())!.width).toBeGreaterThan(200);
});

test('touch Expand shows the composition alone with the exit hint, as Fit does', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).tap();
  await page.getByRole('button', { name: 'New slide' }).tap();
  const hint = page.getByText('Exit fullscreen - Esc');
  await expect(hint).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand mobile preview' }).tap();
  const restore = page.getByRole('button', { name: 'Return to floating preview' });
  await expect(restore).toBeVisible();
  await expect(hint).toBeVisible();
  await expect(page.locator('.ig-pick-dock')).toBeHidden();
  // No line around the frame: not on the canvas, not on the full-screen panel.
  const edges = await page.evaluate(() => {
    const line = (element: Element) => {
      const css = getComputedStyle(element);
      return [css.borderTopWidth, css.outlineStyle === 'none' ? '0px' : css.outlineWidth];
    };
    return [
      ...line(document.querySelector('.ig-stage canvas')!),
      ...line(document.querySelector('.preview-bounds')!),
    ];
  });
  expect(edges).toEqual(['0px', '0px', '0px', '0px']);
  await restore.tap();
  await expect(hint).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Expand mobile preview' })).toBeVisible();
});

test('an armed Record move records nothing on the phone full-screen panel', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).tap();
  await page.getByRole('button', { name: 'New slide' }).tap();
  await page.getByRole('option', { name: /text-step-2/ }).tap();
  await page.getByRole('button', { name: 'Record move' }).tap();
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('clipper.slides')!).slides[0].html as string,
    );
  const before = await saved();
  await page.getByRole('button', { name: 'Expand mobile preview' }).tap();
  await expect(page.getByRole('button', { name: 'Return to floating preview' })).toBeVisible();
  const layer = (await page.locator('#text-step-2').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    });
  const [x, y] = [layer.x + layer.width / 2, layer.y + layer.height / 2];
  await touch('touchStart', x, y);
  for (let step = 1; step <= 8; step++) await touch('touchMove', x + step * 5, y + step * 3);
  await touch('touchEnd');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 24, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await saved()).toBe(before);
});

test('the keyframe chord waits on the phone full-screen panel, and works after Return', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).tap();
  await page.getByRole('button', { name: 'New slide' }).tap();
  await page.getByRole('option', { name: /text-step-2/ }).tap();
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('clipper.slides')!).slides[0].html as string,
    );
  const before = await saved();
  await page.getByRole('button', { name: 'Expand mobile preview' }).tap();
  await expect(page.getByRole('button', { name: 'Return to floating preview' })).toBeVisible();
  await page.keyboard.press('Alt+Shift+KeyP');
  await page.waitForTimeout(300);
  expect(await saved()).toBe(before);
  await page.getByRole('button', { name: 'Return to floating preview' }).tap();
  await expect(page.getByRole('button', { name: 'Expand mobile preview' })).toBeVisible();
  await page.keyboard.press('Alt+Shift+KeyP');
  await expect.poll(saved).not.toBe(before);
});
