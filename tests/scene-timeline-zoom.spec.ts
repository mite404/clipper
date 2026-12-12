import { expect, test } from '@playwright/test';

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
