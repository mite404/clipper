import { test, expect } from '@playwright/test';
import { copyFile, mkdtemp, readFile, truncate, utimes, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { choose, expectChoice } from './choice';

test('opens export settings with MP4 at the app resolution and isolates modal shortcuts', async ({
  page,
}, info) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready');
  await choose(page.getByRole('combobox', { name: 'Export resolution' }), '3840');
  await page.getByLabel('Timeline playhead', { exact: true }).fill('87');
  const open = page.getByRole('button', { name: 'Export video', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Export video' });
  await expect(dialog).toBeVisible();
  await expectChoice(dialog.getByRole('combobox', { name: 'Format' }), 'mp4');
  await expect(dialog).toContainText('3840 × 2160');
  await expect(dialog).toContainText('developer-walkthrough-4k.mp4');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByLabel('Timeline playhead', { exact: true })).toHaveValue('87');
  await choose(dialog.getByRole('combobox', { name: 'Format' }), 'mov');
  await expect(dialog).toContainText('PCM');
  await expect(dialog).toContainText('11.5 MB');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(open).toBeFocused();
  await open.click();
  await expectChoice(dialog.getByRole('combobox', { name: 'Format' }), 'mov');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(open).toBeFocused();
  for (const viewport of [1440, 320]) {
    await page.setViewportSize({ width: viewport, height: 1000 });
    for (const width of [1920, 3840]) {
      await choose(page.getByRole('combobox', { name: 'Export resolution' }), String(width));
      await open.click();
      for (const format of ['mp4', 'mov', 'webm']) {
        await choose(dialog.getByRole('combobox', { name: 'Format' }), format);
        const filename = `developer-walkthrough-${width === 1920 ? '1080p' : '4k'}.${format}`;
        await expect(dialog.getByText(filename, { exact: true })).toBeVisible();
        await expect(dialog).toContainText(
          'The save dialog may hide the extension. The saved file includes it.',
        );
        expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
          true,
        );
        const bounds = (await dialog.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport);
        await dialog.screenshot({
          path: info.outputPath(`filename-${viewport}-${width}-${format}.png`),
        });
      }
      await page.keyboard.press('Escape');
      await expect(open).toBeFocused();
    }
  }
});

test('renders at selected HD and 4K dimensions while preserving fitted framing and held state', async ({
  page,
}, testInfo) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready');
  await page.getByLabel('screen horizontal crop', { exact: true }).fill('17');
  await page.getByRole('slider', { name: 'Corner radius', exact: true }).fill('38');
  await page.getByLabel('Timeline playhead', { exact: true }).fill('87');
  const source = await page.getByTestId('screen-mask').locator('video').first().elementHandle();
  for (const viewport of [1440, 617]) {
    await page.setViewportSize({ width: viewport, height: 1000 });
    const monitor = (await page.getByTestId('compose-monitor').boundingBox())!;
    for (const width of [1920, 3840, 1920]) {
      await choose(page.getByRole('combobox', { name: 'Export resolution' }), String(width));
      const root = await page.getByTestId('screen-mask').evaluate((element) => {
        const style = getComputedStyle(element.parentElement!);
        return { width: parseFloat(style.width), height: parseFloat(style.height) };
      });
      // At Full quality the preview is laid out at the output size, 4K included.
      const layout = width;
      expect(root).toEqual({ width: layout, height: (layout * 9) / 16 });
      const scale = layout / 1280;
      await expect(page.getByTestId('screen-mask')).toHaveCSS('width', `${880 * scale}px`);
      await expect(page.getByTestId('screen-mask')).toHaveCSS('height', `${700 * scale}px`);
      await expect(page.getByTestId('screen-mask')).toHaveCSS('border-radius', `${38 * scale}px`);
      await expect(page.getByLabel('Timeline playhead', { exact: true })).toHaveValue('87');
      await expect(page.getByLabel('screen horizontal crop', { exact: true })).toHaveValue('17');
      expect(
        await page
          .getByTestId('screen-mask')
          .locator('video')
          .first()
          .evaluate((video, original) => video === original, source),
      ).toBe(true);
      const fitted = (await page.getByTestId('compose-monitor').boundingBox())!;
      expect(fitted.width).toBeCloseTo(monitor.width, 1);
      expect(fitted.height).toBeCloseTo(monitor.height, 1);
      await page
        .getByTestId('compose-monitor')
        .screenshot({ path: testInfo.outputPath(`composer-${viewport}-${width}.png`) });
    }
  }
  await page.getByRole('button', { name: 'Play composition', exact: true }).click();
  await choose(page.getByRole('combobox', { name: 'Export resolution' }), '3840');
  await expect(page.getByRole('button', { name: 'Pause playback', exact: true })).toBeVisible();
  await expect
    .poll(() => page.getByLabel('Timeline playhead', { exact: true }).inputValue())
    .not.toBe('87');
  await page.getByRole('button', { name: 'Pause playback', exact: true }).click();
});

test('keeps project delivery controls readable at desktop and narrow widths', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  for (const width of [1440, 960, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    const header = (await page.locator('.app-header').boundingBox())!;
    for (const control of [
      page.getByRole('combobox', { name: 'Export resolution' }),
      page.getByRole('button', { name: 'Save project', exact: true }),
      page.getByRole('button', { name: 'Export video', exact: true }),
    ]) {
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(header.y);
      expect(box.y + box.height).toBeLessThanOrEqual(header.y + header.height);
    }
    expect(
      (await page.getByRole('combobox', { name: 'Export resolution' }).boundingBox())!.width,
    ).toBeGreaterThanOrEqual(115);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await expect(page.locator('.app-footer [role="status"]')).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const musicMute = page.getByRole('button', { name: 'Mute Music', exact: true });
    const muteBox = (await musicMute.boundingBox())!;
    const footerBox = (await page.locator('.app-footer').boundingBox())!;
    expect(muteBox.y + muteBox.height).toBeLessThanOrEqual(footerBox.y);
    await musicMute.click();
    await page.getByRole('button', { name: 'Unmute Music', exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
  }
});

test('puts Media before Save project and saves by pointer and keyboard at 617×1295', async ({
  page,
}) => {
  await page.setViewportSize({ width: 617, height: 1295 });
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await expect(page.locator('.brand')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Developer walkthrough' })).toHaveCount(0);
  const save = page.getByRole('button', { name: 'Save project', exact: true });
  const media = page.getByRole('button', { name: 'Hide media pool pane' });
  // The mode switch has its own top row here; Media leads the row of editor tools below it.
  const modes = (await page.locator('.mode-switch').boundingBox())!;
  const header = { x: modes.x, y: modes.y + modes.height };
  const mediaBox = (await media.boundingBox())!;
  const box = (await save.boundingBox())!;
  await expect(page.locator('.app-header > button').first()).toHaveAttribute(
    'aria-controls',
    'media-drawer',
  );
  expect(mediaBox.x - header.x).toBeLessThanOrEqual(20);
  expect(mediaBox.x + mediaBox.width).toBeLessThan(box.x);
  expect(mediaBox.y).toBe(box.y + (box.height - mediaBox.height) / 2);
  expect(box.y - header.y).toBeLessThanOrEqual(20);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(617);

  const pointer = page.waitForEvent('download');
  await save.click();
  expect((await pointer).suggestedFilename()).toBe('developer-walkthrough.clipper.json');

  await save.focus();
  const keyboard = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await keyboard).suggestedFilename()).toBe('developer-walkthrough.clipper.json');
});

test('swaps frames, trims with edge handles and scrolls to the timeline end', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const screen = page.getByTestId('screen-mask');
  const camera = page.getByTestId('camera-mask');
  const original = await screen.boundingBox();
  await expect(page.locator('.monitor-title button', { hasText: 'Composition' })).toHaveCount(0);
  const layoutPreview = page.locator('.inspector').getByRole('button', {
    name: 'Composition: swap sides',
  });
  await layoutPreview.click();
  expect((await camera.boundingBox())!.x).toBeLessThan((await screen.boundingBox())!.x);
  expect((await screen.boundingBox())!.width).toBeCloseTo(original!.width, 0);
  await layoutPreview.focus();
  await page.keyboard.press('Enter');
  expect((await screen.boundingBox())!.x).toBeLessThan((await camera.boundingBox())!.x);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await camera.boundingBox())!.x).toBeLessThan((await screen.boundingBox())!.x);
  const clip = page.getByTestId('track-screen').getByRole('button').first();
  const before = await clip.boundingBox();
  const handle = clip.getByRole('slider', { name: 'Trim right edge' });
  const box = await handle.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x - 45, box!.y + box!.height / 2, { steps: 10 });
  await page.mouse.up();
  expect((await clip.boundingBox())!.width).toBeLessThan(before!.width - 20);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await clip.boundingBox())!.width).toBeCloseTo(before!.width, 0);
  await page.getByRole('slider', { name: 'Timeline scale' }).fill('160');
  const scroll = page.getByTestId('timeline-scroll');
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await scroll.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  expect(await scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
});

test('marks the mouse position by pressing and dragging on the screen video, as one undo step', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByRole('button', { name: 'Add zoom at playhead' }).first().click();
  // The old armed mode and its copy are gone; the gesture needs no setup.
  await expect(page.getByRole('button', { name: 'Mark mouse position' })).toHaveCount(0);
  await expect(page.getByText(/cursor metadata|Mark focus in the unzoomed frame/)).toHaveCount(0);
  const target = page.getByTestId('mouse-target');
  await choose(page.getByRole('combobox', { name: 'Export resolution' }), '3840');
  await expect(target).toHaveCSS('border-top-left-radius', '2.5% 3.14286%');
  await expect(target).toHaveCSS('touch-action', 'none');
  await page.getByRole('slider', { name: 'Zoom level' }).fill('2');
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('60');
  const content = page.getByTestId('screen-content');
  await expect(content).toHaveCSS('transform', /matrix\(2, 0, 0, 2,/);
  const box = (await target.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  const x = page.getByLabel('Zoom focus X', { exact: true });
  const y = page.getByLabel('Zoom focus Y', { exact: true });

  // Held: the preview is unzoomed and the circle follows the pointer; the edit waits for release.
  await page.mouse.move(...at(0.6, 0.4));
  await page.mouse.down();
  await expect(content).not.toHaveCSS('transform', /matrix\(2, 0, 0, 2,/);
  await page.mouse.move(...at(0.25, 0.65), { steps: 6 });
  await expect(target.locator('span')).toHaveAttribute('style', /left: 25%; top: 65%/);
  await expect(x).toHaveValue('50');
  await page.mouse.up();
  await expect(x).toHaveValue('25');
  await expect(y).toHaveValue('65');
  await expect(content).toHaveCSS('transform', /matrix\(2, 0, 0, 2,/);

  // A plain click commits the press point.
  await page.mouse.click(...at(0.7, 0.3));
  await expect(x).toHaveValue('70');
  await expect(y).toHaveValue('30');
  // Each gesture is one undo step.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(x).toHaveValue('25');
  await expect(y).toHaveValue('65');
});

test('a trim grip commits only real trims, on the clip as it is at release', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const clips = page.getByTestId('track-screen').getByRole('button');
  const grip = clips.first().getByRole('slider', { name: 'Trim right edge' });
  const center = async () => {
    const box = (await grip.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  // A click without a drag, and an arrow key in the direction a grip cannot move, edit nothing.
  let at = await center();
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await clips.first().getByRole('slider', { name: 'Trim left edge' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(undo).toBeDisabled();
  // Split under a held grip: releasing must trim the shortened clip, not restore the old one.
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('45');
  await clips.first().click();
  at = await center();
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 20, at.y, { steps: 5 });
  await page.keyboard.press('Alt+KeyK');
  await expect(clips).toHaveCount(3);
  await page.mouse.up();
  const first = (await clips.nth(0).boundingBox())!;
  const second = (await clips.nth(1).boundingBox())!;
  expect(first.x + first.width).toBeLessThanOrEqual(second.x + 0.5);
});

test('trim grips extend over a neighbour, overwriting it on release, one undo step each', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const clips = page.getByTestId('track-screen').getByRole('button');
  const grip = (clip: number, edge: 'left' | 'right') =>
    clips.nth(clip).getByRole('slider', { name: `Trim ${edge} edge` });
  // The grip's value is the frame its edge sits on, so it reports the clamped preview mid-drag.
  const frame = async (clip: number, edge: 'left' | 'right') =>
    Number(await grip(clip, edge).getAttribute('aria-valuenow'));
  const perFrame = (await page.getByTestId('track-screen').boundingBox())!.width / 360;
  const drag = async (clip: number, edge: 'left' | 'right', frames: number, release = true) => {
    // Changes to the same values within 800 ms fold into one undo step, so pause between gestures.
    await page.waitForTimeout(1200);
    const box = (await grip(clip, edge).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + frames * perFrame, y, { steps: 8 });
    if (release) await page.mouse.up();
  };
  const undoAll = async () => {
    while (await undo.isEnabled()) await undo.click();
  };
  // s1 is 0..180 and s2 is 180..360 on source 210..390 of a 420-frame source.
  expect([await frame(0, 'right'), await frame(1, 'left'), await frame(1, 'right')]).toEqual([
    180, 180, 360,
  ]);

  // An outward arrow at a touching neighbour overwrites one frame of it.
  await grip(0, 'right').focus();
  await page.keyboard.press('ArrowRight');
  expect([await frame(0, 'right'), await frame(1, 'left')]).toEqual([181, 181]);
  await undo.click();
  await expect(undo).toBeDisabled();

  // Shorten then extend by dragging the same edge restores it; each gesture is one undo step.
  await drag(0, 'right', -60);
  expect(await frame(0, 'right')).toBe(120);
  await drag(0, 'right', 40);
  expect(await frame(0, 'right')).toBe(160);
  await undo.click();
  expect(await frame(0, 'right')).toBe(120);
  await undo.click();
  expect(await frame(0, 'right')).toBe(180);
  await expect(undo).toBeDisabled();

  // Shorten s1, then pull s2's left edge 100 frames out over it. While held, s2 overlaps s1 and
  // s1 is whole; released, s1 loses what s2 now covers.
  await drag(0, 'right', -60);
  await drag(1, 'left', -100, false);
  expect([await frame(1, 'left'), await frame(0, 'right')]).toEqual([80, 120]);
  await page.mouse.up();
  expect([await frame(0, 'right'), await frame(1, 'left'), await frame(1, 'right')]).toEqual([
    80, 80, 360,
  ]);
  await undo.click();
  expect([await frame(0, 'right'), await frame(1, 'left')]).toEqual([120, 180]);

  // Right edge stops at the source tail (390 of 420 would end at 390), left arrows go both ways.
  await drag(1, 'right', 100);
  expect(await frame(1, 'right')).toBe(390);
  await undoAll();
  await grip(0, 'right').focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await grip(1, 'left').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  expect(await frame(1, 'left')).toBe(178);
  await page.keyboard.press('ArrowRight');
  expect(await frame(1, 'left')).toBe(179);

  // A click on a grip commits nothing, even at a limit.
  await undoAll();
  const box = (await grip(1, 'left').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(undo).toBeDisabled();
});

test('a clip body drag draws over its neighbours, overwrites on release and changes only same-kind lanes', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const lane = (id: string) => page.getByTestId(`track-${id}`);
  // Clip start times per lane in timeline order, from the clips' accessible names.
  const starts = async (id: string) =>
    (
      await lane(id)
        .locator('.timeline-clip')
        .evaluateAll((clips) => clips.map((c) => c.getAttribute('aria-label')!.split(' at ')[1]))
    ).sort((a, b) => parseFloat(a) - parseFloat(b));
  // A press on a lane's clip at a timeline frame.
  const press = async (from: string, frame: number) => {
    const box = (await lane(from).boundingBox())!;
    const point = { x: box.x + ((frame + 0.5) / 360) * box.width, y: box.y + box.height / 2 };
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    return { ...point, perFrame: box.width / 360 };
  };
  // A press moved `frames` along and onto `to`'s lane, then released unless told to hold.
  const drag = async (from: string, frame: number, frames: number, to = from, release = true) => {
    // Changes to the same values within 800 ms fold into one undo step, so pause between gestures.
    await page.waitForTimeout(1200);
    const start = await press(from, frame);
    const target = (await lane(to).boundingBox())!;
    await page.mouse.move(start.x + frames * start.perFrame, target.y + target.height / 2, {
      steps: 8,
    });
    if (release) await page.mouse.up();
  };
  // s1 0..6 s and s2 6..12 s on the screen lane; c1 0..12 s on the camera lane.
  expect([await starts('screen'), await starts('camera')]).toEqual([
    ['0.0 seconds', '6.0 seconds'],
    ['0.0 seconds'],
  ]);

  // A press that moves under 4 px is a click: it selects, edits nothing and leaves playback going.
  await page.keyboard.press('l');
  await expect(page.getByTestId('transport-state')).not.toHaveText('Paused');
  const click = await press('screen', 240);
  await page.mouse.move(click.x + 3, click.y, { steps: 3 });
  await page.mouse.up();
  await expect(lane('screen').locator('.timeline-clip').nth(1)).toHaveClass(/selected/);
  await expect(page.getByTestId('transport-state')).not.toHaveText('Paused');
  await page.keyboard.press('k');
  await expect(page.getByTestId('transport-state')).toHaveText('Paused');
  await expect(undo).toBeDisabled();
  // Razor still cuts on a click.
  await page.keyboard.press('c');
  await press('screen', 90);
  await page.mouse.up();
  expect(await starts('screen')).toEqual(['0.0 seconds', '3.0 seconds', '6.0 seconds']);
  await undo.click();
  await page.keyboard.press('v');

  // Held 2 s right, s1 draws over s2 and s2 stays whole; released, s2 loses its first 2 s.
  await drag('screen', 90, 60, 'screen', false);
  expect(await starts('screen')).toEqual(['2.0 seconds', '6.0 seconds']);
  const [held, under] = await lane('screen').locator('.timeline-clip').all();
  expect((await held.boundingBox())!.x + (await held.boundingBox())!.width).toBeGreaterThan(
    (await under.boundingBox())!.x + 1,
  );
  // Nothing of s2 shows through s1: across s1's title band where it covers s2's label, every pixel
  // matches s1's own plain background in that row over the empty lane just before s2.
  const [front, back] = [(await held.boundingBox())!, (await under.boundingBox())!];
  const band = (await held.locator('.clip-still').boundingBox())!.y - front.y - 2;
  const shot = await page.screenshot({
    clip: { x: back.x - 20, y: front.y + 1, width: 120, height: band },
    scale: 'css',
  });
  const stray = await page.evaluate(async (png) => {
    const image = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${png}`)).blob(),
    );
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    let count = 0;
    for (let y = 0; y < height; y++)
      for (let x = 24; x < width; x++)
        for (let c = 0; c < 3; c++)
          if (Math.abs(data[(y * width + x) * 4 + c] - data[y * width * 4 + c]) > 2) count++;
    return count;
  }, shot.toString('base64'));
  expect(stray).toBe(0);
  await page.mouse.up();
  expect(await starts('screen')).toEqual(['2.0 seconds', '8.0 seconds']);
  // s2 still shows the source frames it showed there, so its tail still ends at 13 s (390).
  const tail = lane('screen').locator('.timeline-clip').nth(1).getByRole('slider', {
    name: 'Trim right edge',
  });
  await page.waitForTimeout(1200);
  await tail.focus();
  for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect(tail).toHaveAttribute('aria-valuenow', '390');
  await undo.click();
  await undo.click();
  expect(await starts('screen')).toEqual(['0.0 seconds', '6.0 seconds']);

  // Escape mid-drag puts the clip back and edits nothing.
  await drag('screen', 90, 60, 'screen', false);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await starts('screen')).toEqual(['0.0 seconds', '6.0 seconds']);
  await expect(undo).toBeDisabled();

  // A cut under a held clip: the release moves s1 as it is then (0..1.5 s, to 2 s), so the piece the
  // cut made keeps 1.5..2 s and 3.5..6 s, and s2 stays whole. A copy taken at the press would land
  // 0..6 s at 2 s, over that piece and s2's head.
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('45');
  await drag('screen', 90, 60, 'screen', false);
  await page.keyboard.press('Alt+KeyK');
  await page.mouse.up();
  expect(await starts('screen')).toEqual([
    '1.5 seconds',
    '2.0 seconds',
    '3.5 seconds',
    '6.0 seconds',
  ]);
  while (await undo.isEnabled()) await undo.click();

  // Dragged down onto the camera lane, s2 overwrites c1's second half and leaves the screen lane.
  await drag('screen', 270, 0, 'camera');
  expect([await starts('screen'), await starts('camera')]).toEqual([
    ['0.0 seconds'],
    ['0.0 seconds', '6.0 seconds'],
  ]);
  await undo.click();
  // An audio lane never takes a video clip, and a locked lane takes none: s1 only moves in time,
  // over s2's first second.
  await drag('screen', 90, 30, 'voice');
  expect([await starts('screen'), await starts('voice')]).toEqual([
    ['1.0 seconds', '7.0 seconds'],
    ['0.0 seconds'],
  ]);
  await undo.click();
  await page.getByRole('button', { name: 'Lock Talking head', exact: true }).click();
  await drag('screen', 90, 30, 'camera');
  expect([await starts('screen'), await starts('camera')]).toEqual([
    ['1.0 seconds', '7.0 seconds'],
    ['0.0 seconds'],
  ]);
});

test('a still extends its left edge over a neighbour to frame 0, and the extension survives reopening', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 200;
    canvas.getContext('2d')!.fillRect(0, 0, 400, 200);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Import local media').setInputFiles({
    name: 'still.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  await expect(page.getByTestId('media-status')).toHaveText('5 assets ready', { timeout: 30000 });
  const screen = page.getByTestId('track-screen');
  const remove = async (index: number) => {
    await screen.getByRole('button').nth(index).click();
    await page
      .getByRole('button', { name: 'Delete selected clip, zoom or track', exact: true })
      .click();
  };
  // Leave only s1 (0..180) on the screen track, then put a 1 s still at frame 300 after it.
  await remove(1);
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('300');
  await page.getByRole('button', { name: 'Select still.png', exact: true }).click();
  await page.getByLabel('Still duration seconds', { exact: true }).fill('1');
  await page.getByLabel('Still duration seconds', { exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Insert source at playhead', exact: true }).click();
  const still = screen.getByRole('button').filter({ hasText: 'still.png' });
  const left = still.getByRole('slider', { name: 'Trim left edge' });
  await left.focus();
  for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowLeft');
  // The still has offset 0 and no source length, so it runs over its neighbour, which ends where
  // the still now starts, and on to frame 0, which removes the neighbour.
  await expect(left).toHaveAttribute('aria-valuenow', '100');
  await expect(screen.getByRole('button')).toHaveCount(2);
  await expect(
    screen.getByRole('button').first().getByRole('slider', { name: 'Trim right edge' }),
  ).toHaveAttribute('aria-valuenow', '100');
  for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowLeft');
  await expect(left).toHaveAttribute('aria-valuenow', '0');
  await expect(screen.getByRole('button')).toHaveCount(1);
  await expect(still.getByRole('slider', { name: 'Trim right edge' })).toHaveAttribute(
    'aria-valuenow',
    '330',
  );

  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const saved = (await (await downloaded).path())!;
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Portable project saved');
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles(saved);
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened', {
    timeout: 30000,
  });
  const reopened = page
    .getByTestId('track-screen')
    .getByRole('button')
    .filter({ hasText: 'still.png' });
  await expect(reopened.getByRole('slider', { name: 'Trim left edge' })).toHaveAttribute(
    'aria-valuenow',
    '0',
  );
  await expect(reopened.getByRole('slider', { name: 'Trim right edge' })).toHaveAttribute(
    'aria-valuenow',
    '330',
  );
});

test('pressing or selecting a clip, a trim grip or a zoom block never changes its size', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByRole('button', { name: 'Add zoom at playhead' }).first().click();
  const items = {
    'screen clip': page.getByTestId('track-screen').locator('.timeline-clip').first(),
    'camera clip': page.getByTestId('track-camera').locator('.timeline-clip').first(),
    'voice clip': page.getByTestId('track-voice').locator('.timeline-clip').first(),
    'music clip': page.getByTestId('track-music').locator('.timeline-clip').first(),
    'zoom block': page.getByRole('button', { name: 'Select zoom', exact: true }),
  };
  for (const [name, item] of Object.entries(items)) {
    const idle = (await item.boundingBox())!;
    const center = { x: idle.x + idle.width / 2, y: idle.y + idle.height / 2 };
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    expect(await item.boundingBox(), `${name} while pressed`).toEqual(idle);
    await page.mouse.up();
    expect(await item.boundingBox(), `${name} after selecting`).toEqual(idle);
    if (!name.endsWith('clip')) continue;
    // A held trim grip presses the whole clip, since :active reaches its ancestors.
    const grip = (await item.getByRole('slider', { name: 'Trim left edge' }).boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    expect(await item.boundingBox(), `${name} while its grip is held`).toEqual(idle);
    await page.mouse.up();
  }
});

test('each region reads as one card: a dark band, one fixed head still swapped by a start trim', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const lane = (id: string) => page.getByTestId(`track-${id}`);
  const clip = (id: string, n = 0) => lane(id).locator('.timeline-clip').nth(n);
  const still = (id: string, n = 0) => clip(id, n).locator('.clip-still');
  const size = async (id: string, n = 0) => {
    const box = (await still(id, n).boundingBox())!;
    return [Math.round(box.width * 10) / 10, box.height];
  };
  // The band's colour as painted: its own background over the region's.
  const band = (id: string, n = 0) =>
    clip(id, n)
      .locator('.clip-title')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  const box = (id: string, n = 0) => clip(id, n).boundingBox();

  // Video regions carry one 56.9×32 still under a 14 px band; audio carries none, only a waveform.
  for (const id of ['screen', 'camera']) expect(await size(id)).toEqual([56.9, 32]);
  // Audio has no still, and its waveform starts below the band, so it never draws over the name.
  for (const id of ['voice', 'music']) {
    await expect(clip(id).locator('.clip-still')).toHaveCount(0);
    const wave = (await clip(id).locator('svg[data-waveform]').boundingBox())!;
    const name = (await clip(id).locator('.clip-name').boundingBox())!;
    expect(name.y + name.height, `${id} name clears its waveform`).toBeLessThanOrEqual(wave.y);
  }
  await expect(clip('screen').locator('.clip-title')).toHaveCSS('height', '14px');
  await expect(clip('screen').locator('.clip-length')).toHaveText('00:06');
  await expect(page.locator('.filmstrip')).toHaveCount(0);

  // s1 (in at 0) and s2 (in at 7 s) show the frames at their own in-points.
  await expect.poll(() => still('screen', 1).getAttribute('src')).toMatch(/^data:image\/jpeg/);
  const before = await still('screen', 1).getAttribute('src');
  expect(before).not.toBe(await still('screen', 0).getAttribute('src'));

  // Hover, select and keyboard focus change colour only, never position or size, and the band
  // stays the same dark band.
  const idle = await box('screen', 1);
  const dark = await band('screen', 1);
  await clip('screen', 1).hover();
  expect(await box('screen', 1)).toEqual(idle);
  await clip('screen', 1).click();
  await expect(clip('screen', 1)).toHaveClass(/selected/);
  expect(await box('screen', 1)).toEqual(idle);
  expect(await band('screen', 1)).toBe(dark);
  await page.mouse.move(0, 0);
  await clip('screen', 0).focus();
  await page.keyboard.press('Tab');
  expect(await box('screen', 1)).toEqual(idle);
  expect(await size('screen', 1)).toEqual([56.9, 32]);

  // A start trim swaps the head frame at the same size; an end trim and a body move keep it.
  const head = clip('screen', 1).getByRole('slider', { name: 'Trim left edge' });
  await head.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => still('screen', 1).getAttribute('src')).not.toBe(before);
  expect(await size('screen', 1)).toEqual([56.9, 32]);
  const tail = clip('screen', 0).getByRole('slider', { name: 'Trim right edge' });
  const kept = await still('screen', 0).getAttribute('src');
  await tail.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft');
  expect(await still('screen', 0).getAttribute('src')).toBe(kept);
  expect(await size('screen', 0)).toEqual([56.9, 32]);
  // A real drag of the voice region's tail: the audio region keeps no still and its waveform.
  const grip = (await clip('voice')
    .getByRole('slider', { name: 'Trim right edge' })
    .boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 200, grip.y + grip.height / 2, { steps: 6 });
  await expect(clip('voice').locator('.clip-still')).toHaveCount(0);
  await page.mouse.up();
  await expect(clip('voice').locator('svg[data-waveform]')).toBeVisible();
  // A body drag on the camera region keeps its still at the same size, mid-gesture and after.
  const body = (await box('camera'))!;
  await page.mouse.move(body.x + body.width / 2, body.y + body.height - 6);
  await page.mouse.down();
  await page.mouse.move(body.x + body.width / 2 + 120, body.y + body.height - 6, { steps: 6 });
  expect(await size('camera')).toEqual([56.9, 32]);
  await page.mouse.up();
  expect(await size('camera')).toEqual([56.9, 32]);
});

test('a cancelled mark restores the focus with no undo step, and the playhead zoom is the fallback', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByRole('button', { name: 'Add zoom at playhead' }).first().click();
  const target = page.getByTestId('mouse-target');
  const box = (await target.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  const x = page.getByLabel('Zoom focus X', { exact: true });
  await page.mouse.click(...at(0.2, 0.2));
  await expect(x).toHaveValue('20');

  // Escape mid-drag, then a pointercancel mid-drag: neither moves the focus nor adds a step.
  await page.mouse.move(...at(0.8, 0.8));
  await page.mouse.down();
  await page.mouse.move(...at(0.9, 0.9), { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(x).toHaveValue('20');
  await page.mouse.move(...at(0.8, 0.8));
  await page.mouse.down();
  await page.mouse.move(...at(0.9, 0.9), { steps: 3 });
  await target.dispatchEvent('pointercancel', { pointerId: 1, isPrimary: true });
  await page.mouse.up();
  await expect(x).toHaveValue('20');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(x).toHaveValue('50');
  // Shortcuts work again after a cancelled gesture.
  await page.mouse.move(5, 5);
  await page.keyboard.press('l');
  await expect(page.getByTestId('transport-state')).not.toHaveText('Paused');
  // A press pauses playback, as marking always has.
  await page.mouse.move(...at(0.5, 0.5));
  await page.mouse.down();
  await expect(page.getByTestId('transport-state')).toHaveText('Paused');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(x).toHaveValue('50');

  // With a clip selected, a press marks the zoom under the playhead and selects it.
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('30');
  await page.getByTestId('track-screen').getByRole('button').first().click();
  await expect(x).toHaveCount(0);
  await page.mouse.click(...at(0.4, 0.6));
  await expect(x).toHaveValue('40');
  await expect(page.getByLabel('Zoom focus Y', { exact: true })).toHaveValue('60');
  // Outside every zoom, with no zoom selected, there is nothing to mark.
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('300');
  await page.getByTestId('track-screen').getByRole('button').first().click();
  await expect(target).toHaveCount(0);
});

test('keeps unsaved edits through a tab close and an opened project', async ({ page }) => {
  // What the browser asks the page when the tab closes or reloads: true means "warn the user".
  const warnsOnUnload = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  expect(await warnsOnUnload()).toBe(false);

  await radius.fill('33');
  expect(await warnsOnUnload()).toBe(true);
  await expect(page.getByTestId('screen-mask')).toHaveCSS('border-radius', '49.5px');

  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const saved = (await (await downloaded).path())!;
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Portable project saved');
  expect(await warnsOnUnload()).toBe(false);

  await radius.fill('12');
  expect(await warnsOnUnload()).toBe(true);
  const questions: string[] = [];
  page.once('dialog', (dialog) => {
    questions.push(dialog.message());
    void dialog.dismiss();
  });
  await page.getByLabel('Open local project').setInputFiles(saved);
  await expect.poll(() => questions).toEqual([expect.stringContaining('unsaved')]);
  await expect(page.getByTestId('screen-mask')).toHaveCSS('border-radius', '18px');

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles(saved);
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened', {
    timeout: 30000,
  });
  await expect(page.getByTestId('screen-mask')).toHaveCSS('border-radius', '49.5px');
  expect(await warnsOnUnload()).toBe(false);
});

test('rejects a malformed project without replacing the current edit', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByRole('slider', { name: 'Corner radius' }).fill('33');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'invalid.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"version":999}'),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Could not open project');
  for (const [width, height] of [
    [1440, 1000],
    [1440, 700],
    [960, 1000],
    [320, 700],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('.app-footer [role="status"]')).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByTestId('screen-mask')).toHaveCSS('border-radius', '49.5px');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready');
  await page.getByRole('button', { name: 'Play composition', exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator('[data-testid="camera-mask"] video:visible')
        .evaluate((v: HTMLVideoElement) => v.currentTime),
    )
    .toBeGreaterThan(0.1);
});

for (const { width, format } of [1920, 3840].flatMap((width) =>
  ['mp4', 'mov', 'webm'].map((format) => ({ width, format })),
)) {
  test(`exports a spliced ${width}px ${format} project through the actual editor controls`, async ({
    page,
  }, info) => {
    test.setTimeout(180000);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') writes.push(request.url());
    });
    await page.goto('/');
    await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save project', exact: true }).click();
    const project = JSON.parse(await readFile((await (await saved).path())!, 'utf8'));
    project.clips = project.clips.map((clip: { id: string; start: number; duration: number }) => ({
      ...clip,
      start: clip.id === 's2' ? 15 : 0,
      duration: clip.id.startsWith('s') ? 15 : 30,
    }));
    project.zooms = [{ id: 'zoom', start: 0, duration: 30, scale: 2, x: 25, y: 65 }];
    project.layout.swapped = true;
    await page.getByLabel('Open local project').setInputFiles({
      name: 'one-second-splice.clipper.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
    await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
    await choose(page.getByRole('combobox', { name: 'Export resolution' }), String(width));
    const rendered = page.waitForEvent('download', { timeout: 150000 });
    await page.getByRole('button', { name: 'Export video', exact: true }).click();
    await expectChoice(page.getByRole('combobox', { name: 'Format', exact: true }), 'mp4');
    await choose(page.getByRole('combobox', { name: 'Format', exact: true }), format);
    const filename = `developer-walkthrough-${width === 1920 ? '1080p' : '4k'}.${format}`;
    const displayed = await page
      .getByRole('dialog', { name: 'Export video' })
      .locator('strong')
      .innerText();
    expect(displayed).toBe(filename);
    await page.getByRole('button', { name: 'Render video', exact: true }).click();
    await page.getByRole('link', { name: 'Save video', exact: true }).click({ timeout: 150000 });
    const download = await rendered;
    expect(download.suggestedFilename()).toBe(displayed);
    const file = info.outputPath(download.suggestedFilename());
    await download.saveAs(file);
    await expect(page.locator('.app-footer [role="status"]')).toContainText(
      `Video exported at ${width}`,
    );
    const probe = JSON.parse(
      execFileSync(
        'ffprobe',
        ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file],
        { encoding: 'utf8' },
      ),
    );
    const video = probe.streams.find(
      (stream: { codec_type: string }) => stream.codec_type === 'video',
    );
    expect(video.width).toBe(width);
    expect(video.height).toBe((width * 9) / 16);
    expect(video.codec_name).toBe(format === 'webm' ? 'vp9' : 'h264');
    if (format === 'webm') expect(probe.format.format_name).toBe('matroska,webm');
    else expect(probe.format.tags.major_brand).toBe(format === 'mov' ? 'qt  ' : 'isom');
    expect(
      probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'audio')
        .codec_name,
    ).toBe(format === 'mp4' ? 'aac' : format === 'mov' ? 'pcm_s16le' : 'opus');
    expect(Number(video.nb_read_frames)).toBe(30);
    expect(Number(probe.format.duration)).toBeCloseTo(1, 1);
    expect(
      probe.streams.some((stream: { codec_type: string }) => stream.codec_type === 'audio'),
    ).toBe(true);
    expect(writes).toEqual([]);
  });
}

// The saved project's media names and the media ids its clips use.
async function savedMedia(file: string) {
  const project = JSON.parse(await readFile(file, 'utf8')) as {
    clips: { assetId: string }[];
    media: { id: string; name: string }[];
  };
  const used = new Set(project.clips.map((clip) => clip.assetId));
  return {
    names: project.media.map((media) => media.name),
    used: project.media.filter((media) => used.has(media.id)).map((media) => media.name),
  };
}

test('saves around media that changed on disk, and a re-import repairs media in use', async ({
  page,
}) => {
  const status = page.locator('.app-footer [role="status"]');
  const save = page.getByRole('button', { name: 'Save project', exact: true });
  const importMedia = page.getByLabel('Import local media');
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });

  const dir = await mkdtemp(path.join(os.tmpdir(), 'clipper-media-'));
  const take = path.join(dir, 'take.mp4');
  const spare = path.join(dir, 'spare.mp4');
  await copyFile('public/media/landscape.mp4', take);
  await copyFile('public/media/portrait.mp4', spare);
  // spare.mp4 first, so a repair that ignored the name would pick it.
  await importMedia.setInputFiles([spare, take]);
  await expect(page.getByTestId('media-status')).toHaveText('6 assets ready', { timeout: 30000 });
  await page.getByRole('button', { name: 'Select take.mp4' }).click();
  await page.getByRole('button', { name: 'Insert source at playhead' }).click();
  await expect(page.getByTestId('track-screen').getByRole('button')).toHaveCount(3);

  // Chromium refuses to read a picked file once its modification time differs.
  const later = new Date(Date.now() + 60_000);
  await utimes(take, later, later);
  await utimes(spare, later, later);

  await save.click();
  await expect(status).toContainText('Could not read local media take.mp4. Import it again');
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  await page.getByRole('button', { name: 'Render video', exact: true }).click();
  await expect(status).toContainText(
    'Export failed. Video export failed: Could not read local media take.mp4. Import it again',
  );
  // The failure also reads as an error toast, which stays until dismissed.
  const failed = page
    .getByRole('region', { name: 'Notifications' })
    .locator('[data-type="error"]', { hasText: 'Export failed.' });
  await expect(failed).toBeVisible();
  await page.waitForTimeout(6000);
  await expect(failed).toBeVisible();
  await failed.getByRole('button', { name: 'Dismiss' }).click();
  await expect(failed).toHaveCount(0);
  expect(downloads).toBe(0);

  // A same-named file that cannot stand in for the old one is refused, not swapped in: this one
  // has no picture, and the clip cut from take.mp4 sits on the screen track.
  await copyFile('public/media/voice.wav', take);
  await importMedia.setInputFiles(take);
  await expect(status).toContainText('Could not import take.mp4. Clip');
  await expect(page.getByTestId('media-status')).toHaveText('6 assets ready');

  // The same name repairs the broken source in place: its clip keeps working, nothing is added.
  await copyFile('public/media/landscape.mp4', take);
  await importMedia.setInputFiles(take);
  await expect(status).toContainText('Relinked take.mp4');
  await expect(page.getByTestId('media-status')).toHaveText('6 assets ready');
  await expect(page.getByTestId('track-screen').getByRole('button')).toHaveCount(3);

  const downloaded = page.waitForEvent('download');
  await save.click();
  const saved = await savedMedia((await (await downloaded).path())!);
  // spare.mp4 is unreadable too, but no clip uses it, so it is left out and named.
  await expect(status).toContainText('Left out unused media: spare.mp4');
  expect(saved.names).toHaveLength(5);
  expect(saved.names).not.toContain('spare.mp4');
  expect(saved.used).toContain('take.mp4');

  // take.mp4 reads fine now, so the same name again is an ordinary import, not a repair.
  await importMedia.setInputFiles(take);
  await expect(page.getByTestId('media-status')).toHaveText('7 assets ready', { timeout: 30000 });
  await expect(status).toContainText('Imported 1 local file');
});

test('never reads media a project file cannot hold', async ({ page }) => {
  const status = page.locator('.app-footer [role="status"]');
  const save = page.getByRole('button', { name: 'Save project', exact: true });
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });

  // A real 14 s video followed by a 400 MB `free` box, which a sparse file stores in no space:
  // 1,033,661 + 8 + 400,000,000 bytes. With the 4,083,187 bytes of demo media the timeline already
  // uses, that is 405,116,856 bytes, shown rounded up as 406 MB.
  const big = path.join(await mkdtemp(path.join(os.tmpdir(), 'clipper-media-')), 'big.mp4');
  const video = await readFile('public/media/landscape.mp4');
  const padding = 400_000_000;
  const box = Buffer.alloc(8);
  box.writeUInt32BE(padding, 0);
  box.write('free', 4, 'latin1');
  await writeFile(big, Buffer.concat([video, box]));
  await truncate(big, video.length + padding);

  await page.getByLabel('Import local media').setInputFiles(big);
  await expect(page.getByTestId('media-status')).toHaveText('5 assets ready', { timeout: 30000 });
  await expect(status).toContainText('Library media totals 406 MB and a project file holds 375 MB');

  // Unused: Save leaves it out and says so.
  const downloaded = page.waitForEvent('download');
  await save.click();
  const saved = await savedMedia((await (await downloaded).path())!);
  await expect(status).toContainText('Left out unused media: big.mp4');
  expect(saved.names).toHaveLength(4);

  // On the timeline: Save refuses at once, having read none of the 400 MB.
  await page.getByRole('button', { name: 'Select big.mp4' }).click();
  await page.getByRole('button', { name: 'Insert source at playhead' }).click();
  await expect(page.getByTestId('track-screen').getByRole('button')).toHaveCount(3);
  await save.click();
  await expect(status).toContainText(
    'Could not save project. Clips on the timeline use 406 MB of media',
    { timeout: 2000 },
  );
  await expect(status).toContainText('a project file holds 375 MB');
  expect(downloads).toBe(1);
});

test('opening a project with one undecodable video replaces nothing and leaks no media URL', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const live = new Set<string>();
    let created = 0;
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      live.add(url);
      created++;
      return url;
    };
    URL.revokeObjectURL = (url) => {
      live.delete(url);
      revoke(url);
    };
    Object.assign(window, { liveMediaUrls: live, createdMediaUrls: () => created });
  });
  const liveUrls = () =>
    page.evaluate(() => (Reflect.get(window, 'liveMediaUrls') as Set<string>).size);
  // URLs ever created, so a failure that comes before any media is decoded cannot pass as clean.
  const createdUrls = () =>
    page.evaluate(() => (Reflect.get(window, 'createdMediaUrls') as () => number)());
  const status = page.locator('.app-footer [role="status"]');
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const project = JSON.parse(await readFile((await (await saving).path())!, 'utf8'));
  // The embedded sources that decode come first and last; the broken video sits between them, so
  // the open has already read some media when it fails.
  const broken = {
    id: 'broken',
    name: 'broken.mp4',
    data: `data:video/mp4;base64,${Buffer.from('not a video, only bytes').toString('base64')}`,
  };
  project.media.splice(2, 0, broken);
  // An edit the opened project must not replace, and one undo step it must not clear.
  await page.getByRole('slider', { name: 'Corner radius' }).fill('33');
  const radius = page.getByTestId('screen-mask');
  const wanted = await radius.evaluate((element) => getComputedStyle(element).borderRadius);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  const urls = await liveUrls();
  const createdBefore = await createdUrls();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'broken.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(status).toContainText('Could not open project.');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready');
  await expect(radius).toHaveCSS('border-radius', wanted);
  await expect(undo).toBeEnabled();
  await expect(page.getByRole('slider', { name: 'Corner radius' })).toHaveValue('33');
  // The open decoded sources before the broken one failed, and released every URL it made.
  expect(await createdUrls()).toBeGreaterThan(createdBefore);
  await expect.poll(liveUrls).toBe(urls);
  // The editor still plays the sources it already had.
  await page.getByRole('button', { name: 'Play composition', exact: true }).click();
  await expect
    .poll(() =>
      page
        .locator('[data-testid="camera-mask"] video:visible')
        .evaluate((video: HTMLVideoElement) => video.currentTime),
    )
    .toBeGreaterThan(0.1);
});

test('a failed or cancelled export leaves the editor ready, and a new export clears the last one', async ({
  page,
}) => {
  test.setTimeout(240000);
  await page.addInitScript(() => {
    // H.264 encoding is reported unavailable, so MP4 and MOV exports fail and WebM still works.
    const Native = window.VideoEncoder;
    window.VideoEncoder = class extends Native {
      static override async isConfigSupported(config: VideoEncoderConfig) {
        return config.codec.startsWith('avc')
          ? { supported: false, config }
          : Native.isConfigSupported(config);
      }
    };
    const live = new Set<string>();
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      live.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      live.delete(url);
      revoke(url);
    };
    Object.assign(window, { liveMediaUrls: live });
  });
  const liveUrls = () =>
    page.evaluate(() => (Reflect.get(window, 'liveMediaUrls') as Set<string>).size);
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const status = page.locator('.app-footer [role="status"]');
  const progress = page.getByRole('progressbar', { name: 'Video export progress' });
  const exportButton = page.getByRole('button', { name: 'Export video', exact: true });
  const save = page.getByRole('link', { name: /^Save/ });
  const baseline = await liveUrls();
  const render = async (format: string) => {
    await exportButton.click();
    await choose(page.getByRole('combobox', { name: 'Format' }), format);
    await page.getByRole('button', { name: 'Render video', exact: true }).click();
  };
  // Nothing is left half-done: no progress bar, no Save link, Export video usable again.
  const settled = async () => {
    await expect(progress).toHaveCount(0);
    await expect(save).toHaveCount(0);
    await expect(exportButton).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cancel export', exact: true })).toHaveCount(0);
  };

  await render('mp4');
  await expect(status).toContainText(/Export failed\. .*MP4 AVC/);
  await expect(status).not.toContainText('cancelled');
  await settled();
  expect(await liveUrls()).toBe(baseline);
  // The error toast stays up, yet the footer's Preview quality list, which opens upward beside it,
  // can still be clicked.
  await expect(page.locator('.toast[data-type="error"]')).toBeVisible();
  const quality = page.getByRole('combobox', { name: 'Preview quality', exact: true });
  await choose(quality, 'quarter');
  await expectChoice(quality, 'quarter');
  await choose(quality, 'full');

  await render('webm');
  await expect.poll(async () => Number(await progress.getAttribute('value'))).toBeGreaterThan(0.1);
  await page.getByRole('button', { name: 'Cancel export', exact: true }).click();
  await expect(status).toContainText('Export cancelled.');
  await expect(status).not.toContainText('failed');
  await settled();
  expect(await liveUrls()).toBe(baseline);

  await render('webm');
  await expect(status).toContainText('Video exported at 1920', { timeout: 150000 });
  await expect(save).toHaveText(/Save video/);
  await expect(save).toHaveAttribute('download', /\.webm$/);
  await expect(progress).toHaveCount(0);
  expect(await liveUrls()).toBe(baseline + 1);

  // A new export, even one that fails, drops the previous video and releases its URL.
  await render('mp4');
  await expect(status).toContainText('Export failed.');
  await settled();
  await expect.poll(liveUrls).toBe(baseline);
});
