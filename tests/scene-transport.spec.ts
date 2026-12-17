import { expect, test, type Page } from '@playwright/test';

test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

async function openSlide(page: Page) {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  return page.getByRole('region', { name: 'Timeline', exact: true });
}

test('transport plays the marked range once, wraps, or reverses', async ({ page }) => {
  const timeline = await openSlide(page);
  const transport = timeline.getByRole('group', { name: 'Scene transport' });
  const frame = timeline.getByRole('slider', { name: 'Scene frame' });
  const readout = transport.getByLabel('Playhead frame');
  const play = transport.getByRole('button', { name: 'Play scene' });
  const start = transport.getByRole('button', { name: 'Go to start' });
  await start.click();
  await expect(readout).toHaveText('0 f');
  for (let i = 0; i < 4; i++) await frame.press('ArrowRight');
  await expect(readout).toHaveText('4 f');
  await transport.getByRole('button', { name: 'Set In at playhead' }).click();
  for (let i = 0; i < 8; i++) await frame.press('ArrowRight');
  await expect(readout).toHaveText('12 f');
  await transport.getByRole('button', { name: 'Set Out at playhead' }).click();

  await start.click();
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect(readout).toHaveText('12 f');

  const pingPong = transport.getByRole('button', { name: 'Ping-pong' });
  await pingPong.click();
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect(readout).toHaveText('4 f');

  await pingPong.click();
  const loop = transport.getByRole('button', { name: 'Loop', exact: true });
  await loop.click();
  await play.click();
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(4);
  await expect.poll(async () => Number(await frame.inputValue()), { intervals: [16] }).toBe(4);
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await start.click();
  await expect(readout).toHaveText('0 f');
  await expect(play).toHaveAttribute('aria-pressed', 'false');
});

test('a two-frame forward loop shows both In and Out', async ({ page }) => {
  const timeline = await openSlide(page);
  const transport = timeline.getByRole('group', { name: 'Scene transport' });
  const readout = transport.getByLabel('Playhead frame');
  const play = transport.getByRole('button', { name: 'Play scene' });
  await transport.getByRole('button', { name: 'Go to start' }).click();
  await timeline.getByRole('slider', { name: 'Scene frame' }).press('ArrowRight');
  await expect(readout).toHaveText('1 f');
  await transport.getByRole('button', { name: 'Set Out at playhead' }).click();
  await transport.getByRole('button', { name: 'Loop', exact: true }).click();
  await play.click();
  await expect.poll(() => readout.textContent(), { intervals: [16] }).toBe('0 f');
  await expect.poll(() => readout.textContent(), { intervals: [16] }).toBe('1 f');
  await expect.poll(() => readout.textContent(), { intervals: [16] }).toBe('0 f');
  await expect(play).toHaveAttribute('aria-pressed', 'true');
});

test('transport stays centered and snap applies only when enabled', async ({ page }) => {
  const timeline = await openSlide(page);
  const transport = timeline.getByRole('group', { name: 'Scene transport' });
  const readout = transport.getByLabel('Playhead frame');
  const snap = transport.getByRole('button', { name: 'Snap', exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(transport).toBeVisible();
    const bounds = await timeline.boundingBox();
    const bar = await transport.boundingBox();
    if (!bounds || !bar) throw new Error('Timeline and transport must have visible bounds');
    expect(Math.abs(bar.x + bar.width / 2 - (bounds.x + bounds.width / 2))).toBeLessThan(2);
    for (const control of await transport.getByRole('button').all()) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const ruler = timeline.locator('.ig-clock');
  await expect(timeline).toContainText('Composition duration: 300 frames');
  const width = await ruler.evaluate((el) => el.getBoundingClientRect().width);
  const position = { x: (width * 17) / 300, y: 8 };
  await expect(snap).toHaveAttribute('aria-pressed', 'true');
  await ruler.click({ position });
  await expect(readout).toHaveText('15 f');
  await snap.click();
  await ruler.click({ position });
  await expect(readout).toHaveText('17 f');
});
