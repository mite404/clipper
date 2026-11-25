import { test, expect, type Locator, type Page } from '@playwright/test';

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function drag(page: Page, handle: Locator, pixels: number) {
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + pixels, y, { steps: 8 });
  await page.mouse.up();
}

test('a zoom draws a solid hold with each ramp fading out to the region edge', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('60');
  await page.getByRole('button', { name: 'Add zoom', exact: true }).click();
  const zoom = page.getByRole('button', { name: 'Select zoom', exact: true });
  const hold = zoom.locator('.zoom-hold');
  const enter = page.getByRole('spinbutton', { name: 'Ramp in frames' });
  const exit = page.getByRole('spinbutton', { name: 'Ramp out frames' });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  // Where the hold sits inside the region, in frames of the 120-frame zoom.
  const holdFrames = async () => {
    const block = (await zoom.boundingBox())!;
    const box = (await hold.boundingBox())!;
    const frames = (px: number) => Math.round((px / block.width) * 120);
    return [frames(box.x - block.x), frames(block.x + block.width - box.x - box.width)];
  };

  // The labelled, bordered hold lies between the 24-frame auto ramps; the region fills the rest.
  await expect(hold).toContainText('× zoom');
  await expect(hold).toHaveCSS('border-top-width', '1px');
  await expect(zoom).toHaveCSS('border-top-width', '0px');
  expect(await holdFrames()).toEqual([24, 24]);
  const region = (await zoom.boundingBox())!;

  // The ramp grips sit on the hold's edges; dragging the ramp out inward lengthens its fade into
  // the hold, and the region keeps its place and length.
  const grip = zoom.locator('[data-ramp="rampOut"]');
  const gripBox = (await grip.boundingBox())!;
  const holdBox = (await hold.boundingBox())!;
  expect(gripBox.x + gripBox.width / 2).toBeCloseTo(holdBox.x + holdBox.width, 0);
  await drag(page, grip, -(region.width * 12) / 120);
  await expect(exit).toHaveValue('36');
  expect(await holdFrames()).toEqual([24, 36]);
  expect(await zoom.boundingBox()).toEqual(region);
  await undo.click();
  expect(await holdFrames()).toEqual([24, 24]);

  // A typed ramp eats into the hold the same way; a zero ramp has no fade at all.
  await enter.fill('0');
  await enter.press('Enter');
  expect(await holdFrames()).toEqual([0, 24]);
  await enter.fill('60');
  await enter.press('Enter');
  expect(await holdFrames()).toEqual([60, 24]);
  expect(await zoom.boundingBox()).toEqual(region);

  // Ramps that fill the zoom leave a sliver of hold at the peak and hide the label.
  await exit.fill('60');
  await exit.press('Enter');
  const peak = (await hold.boundingBox())!;
  expect(peak.width).toBeGreaterThanOrEqual(2);
  await expect(hold.locator('> span')).toBeHidden();

  // An instant zoom plays no ramps, so its hold is the whole region.
  await page.getByRole('checkbox', { name: 'Instant zoom' }).check();
  expect(await holdFrames()).toEqual([0, 0]);
});

test('zoom grips never take a pointer outside the region', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openEditor(page);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('60');
  await page.getByRole('button', { name: 'Add zoom', exact: true }).click();
  const zoom = page.getByRole('button', { name: 'Select zoom', exact: true });
  const enter = page.getByRole('spinbutton', { name: 'Ramp in frames' });
  for (const frames of ['0', '1']) {
    await enter.fill(frames);
    await enter.press('Enter');
    const region = (await zoom.boundingBox())!;
    // Just left of the region, near its top, is outside every zoom target.
    const inside = await page.evaluate(
      ([x, y]) => !!document.elementFromPoint(x, y)?.closest('.zoom-block'),
      [region.x - 1, region.y + 3],
    );
    expect(inside).toBe(false);
  }
});

test('a focused zoom outlines its whole region, however small its hold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEditor(page);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('60');
  await page.getByRole('button', { name: 'Add zoom', exact: true }).click();
  const zoom = page.getByRole('button', { name: 'Select zoom', exact: true });
  for (const name of ['Ramp in frames', 'Ramp out frames']) {
    const field = page.getByRole('spinbutton', { name });
    await field.fill('60');
    await field.press('Enter');
  }
  // After keyboard input, focus shows its ring.
  await zoom.focus();
  await expect(zoom).toHaveCSS('outline-style', 'solid');
  await expect(zoom).toHaveCSS('outline-width', '2px');
});
