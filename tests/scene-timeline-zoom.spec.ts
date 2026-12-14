import { expect, test } from '@playwright/test';

// Slide editing crashes the old headless shell's renderer; see tests/infographics.spec.ts.
test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

test('the slide scale, zoom keys and fit share one display-only timeline scale', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const scale = timeline.getByRole('slider', { name: 'Timeline scale' });
  const axis = timeline.locator('.ig-ruler');
  const head = timeline.locator('.ig-playhead');
  const frame = timeline.getByRole('slider', { name: 'Scene frame' });
  await expect(frame).toBeVisible();
  await expect(scale).toBeVisible();
  await scale.press('\\');
  const fit = Number(await scale.inputValue());
  const width = async () => (await axis.boundingBox())!.width;
  const fitWidth = await width();
  const sliderBox = (await scale.boundingBox())!;
  const panel = (await timeline.boundingBox())!;
  expect(sliderBox.y + sliderBox.height).toBeLessThan((await axis.boundingBox())!.y);
  expect(panel.x + panel.width - sliderBox.x - sliderBox.width).toBeCloseTo(24, -1);

  await axis.click({ position: { x: fitWidth * 0.6, y: 32 } });
  const at = await frame.inputValue();
  const x = (await head.boundingBox())!.x;
  await page.keyboard.press('=');
  expect(Number(await scale.inputValue())).toBeCloseTo(fit * Math.SQRT2, 3);
  expect(await width()).toBeCloseTo(fitWidth * Math.SQRT2, 0);
  expect(Math.abs((await head.boundingBox())!.x - x)).toBeLessThan(1);
  await page.keyboard.press('-');
  await expect(scale).toHaveAttribute('aria-valuetext', '1.0 times fit');
  await timeline.getByRole('button', { name: 'Zoom in on composition' }).click();
  expect(Number(await scale.inputValue())).toBeCloseTo(fit * Math.SQRT2, 3);
  await timeline.getByRole('button', { name: 'Zoom out of composition' }).click();
  await expect(scale).toHaveAttribute('aria-valuetext', '1.0 times fit');

  await scale.click({ position: { x: sliderBox.width * 0.75, y: sliderBox.height / 2 } });
  const zoomed = await scale.inputValue();
  expect(await width()).toBeGreaterThan(fitWidth * 2);
  for (const chord of ['Control+=', 'Meta+-', 'Alt+\\']) await page.keyboard.press(chord);
  expect(await scale.inputValue()).toBe(zoomed);
  await page.getByRole('button', { name: 'Toggle scene chat' }).click();
  const draft = page.getByRole('textbox', { name: 'Describe the scene or a change' });
  await draft.pressSequentially('=-\\');
  await expect(draft).toHaveValue('=-\\');
  expect(await scale.inputValue()).toBe(zoomed);
  await scale.press('\\');
  expect(await width()).toBeCloseTo(fitWidth, 0);
  await expect(scale).toHaveAttribute('aria-valuetext', '1.0 times fit');
  await expect(frame).toHaveValue(at);
});

test('a layer bar trims at the same edge again after a trim, without moving', async ({ page }) => {
  await page.route('**/scenes/agent-flow.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      '</style>',
      '#shape-box-1 {animation-name: none}</style>',
    );
    await route.fulfill({ response, body });
  });
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const bar = timeline
    .locator('.ig-track')
    .filter({ has: page.locator('.ig-bar-grip', { hasText: 'shape-box-1' }) });
  const start = bar.getByRole('slider', { name: 'shape-box-1 start' });
  const end = bar.getByRole('slider', { name: 'shape-box-1 end' });
  const indicator = bar.locator('[data-slot="slider-indicator"]');
  await expect(end).toBeVisible();
  const from = await start.inputValue();
  // Drag 8px in from each edge in turn, twice per edge; each drag trims and never moves the bar.
  for (const [edge, dx] of [
    ['end', -8],
    ['end', -8],
    ['start', 8],
    ['start', 8],
  ] as const) {
    const box = (await indicator.boundingBox())!;
    const x = edge === 'end' ? box.x + box.width - 2 : box.x + 2;
    const y = box.y + box.height / 2;
    const before = [Number(await start.inputValue()), Number(await end.inputValue())];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 4 });
    await page.mouse.up();
    const after = [Number(await start.inputValue()), Number(await end.inputValue())];
    if (edge === 'end') {
      expect(after[0]).toBe(before[0]);
      expect(after[1]).toBeLessThan(before[1]);
    } else {
      expect(after[0]).toBeGreaterThan(before[0]);
      expect(after[1]).toBe(before[1]);
    }
  }
  expect(Number(await start.inputValue())).toBeGreaterThan(Number(from));
});
