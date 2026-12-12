import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

async function act(page: Page, ref: string, action: string, ...args: unknown[]) {
  await page.getByRole('region', { name: 'Infographics', exact: true }).waitFor();
  const result = await page.evaluate(
    async (step) => {
      const bridge = (
        window as unknown as {
          clipperAgent: {
            act(input: unknown): Promise<{ ok: boolean; error?: { message: string } }>;
          };
        }
      ).clipperAgent;
      return bridge.act({ steps: [step] });
    },
    { ref, action, args },
  );
  expect(result.ok, `${ref}: ${result.error?.message}`).toBe(true);
}

test('position and scale keep independent keys and curves in the editor and portable slide', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const layer = page.locator('canvas #text-heading');
  await layer.click();
  const seek = (frame: number) => act(page, 'Scene frame', 'setValue', frame);
  for (const [frame, x, y] of [
    [0, 40, -10],
    [30, 200, 90],
    [90, 80, 210],
  ] as const) {
    await seek(frame);
    await act(page, 'Keyframe X', 'setValue', x);
    await act(page, 'Keyframe Y', 'setValue', y);
    await act(page, 'Add position keyframe', 'press');
  }
  await seek(15);
  await expect(layer).toHaveCSS('left', '120px');
  await expect(layer).toHaveCSS('top', '40px');
  const opacity = Number(await layer.evaluate((el) => getComputedStyle(el).opacity));
  expect(opacity).toBeGreaterThan(0);
  expect(opacity).toBeLessThan(1);
  await seek(60);
  await expect(layer).toHaveCSS('left', '140px');
  await expect(layer).toHaveCSS('top', '150px');

  for (const [frame, scale] of [
    [15, 50],
    [75, 200],
  ] as const) {
    await seek(frame);
    await act(page, 'Keyframe scale', 'setValue', scale);
    await act(page, 'Add scale keyframe', 'press');
  }
  await seek(30);
  await expect(layer).toHaveCSS('scale', '0.875');
  await act(page, 'Position curve', 'setValue', 'Ease in');
  await expect(layer).toHaveCSS('scale', '0.875');
  await seek(6);
  const easedLeft = await layer.evaluate((el) => parseFloat(getComputedStyle(el).left));
  expect(easedLeft).toBeCloseTo(49.97, 0);
  await expect
    .poll(async () => Number(await page.getByLabel('Keyframe X', { exact: true }).inputValue()))
    .toBeCloseTo(easedLeft, 1);
  await act(page, 'Scale curve', 'setValue', 'Smooth');
  await seek(30);
  await expect(layer).toHaveCSS('left', '200px');
  await expect(layer).toHaveCSS('scale', '0.734375');

  await page.reload();
  await page.getByRole('button', { name: 'Edit slide Slide 1', exact: true }).dblclick();
  const marker = page.getByRole('button', {
    name: 'Seek text-heading position keyframe at frame 30',
    exact: true,
  });
  await expect(marker).toHaveCount(0);
  await act(page, 'Toggle text-heading properties', 'press');
  const scaleMarker = page.getByRole('button', {
    name: 'Seek text-heading scale keyframe at frame 15',
    exact: true,
  });
  await scaleMarker.click();
  await expect(page.getByRole('combobox', { name: 'Position curve' })).toContainText('Ease in');
  await expect(page.getByRole('combobox', { name: 'Scale curve' })).toContainText('Smooth');
  await marker.press('Enter');
  await expect(page.locator('.ig-timecode')).toHaveText('00:01:00');
  await expect(layer).toHaveCSS('scale', '0.734375');
  await act(page, 'Position curve', 'setValue', 'Linear');
  await act(page, 'Keyframe X', 'setValue', 320);
  await act(page, 'Update position keyframe', 'press');
  await expect(layer).toHaveCSS('left', '320px');
  await act(page, 'Remove position keyframe', 'press');
  await expect(marker).toHaveCount(0);
  await seek(45);
  await expect(layer).toHaveCSS('left', '60px');
  await expect(layer).toHaveCSS('top', '100px');

  const downloaded = page.waitForEvent('download');
  await act(page, 'Download slide .html', 'press');
  const standalone = await page.context().newPage();
  await standalone.setContent(await readFile((await (await downloaded).path())!, 'utf8'));
  await standalone.evaluate(() => {
    for (const animation of document.getAnimations()) {
      animation.pause();
      animation.currentTime = 1000;
    }
  });
  const exported = standalone.locator('#text-heading');
  expect(await exported.evaluate((el) => parseFloat(getComputedStyle(el).left))).toBeCloseTo(
    53.333,
    2,
  );
  await expect(exported).toHaveCSS('scale', '0.734375');
  await standalone.close();

  for (const frame of [0, 90]) {
    await act(page, `Seek text-heading position keyframe at frame ${frame}`, 'press');
    await act(page, 'Remove position keyframe', 'press');
  }
  await expect(layer).toHaveCSS('left', '160px');
  await expect(layer).toHaveCSS('top', '160px');
  await expect(layer).toHaveCSS('animation-name', 'rise');
  await scaleMarker.press('Enter');
  await act(page, 'Keyframe scale', 'setValue', 80);
  await act(page, 'Update scale keyframe', 'press');
  await expect(layer).toHaveCSS('scale', '0.8');
  await act(page, 'Remove scale keyframe', 'press');
  await expect(scaleMarker).toHaveCount(0);
  await expect(layer).toHaveCSS('scale', '2');
});

test('stopwatch and shortcuts key opacity; dragging its diamond retimes only the fade', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle text-heading properties', 'press');
  const layer = page.locator('canvas #text-heading');
  const seek = (frame: number) => act(page, 'Scene frame', 'setValue', frame);
  await seek(30);
  await act(page, 'Keyframe opacity', 'setValue', 20);
  await page.getByRole('button', { name: 'Key text-heading opacity' }).click();
  await seek(90);
  await act(page, 'Keyframe opacity', 'setValue', 80);
  await page.getByLabel('Keyframe opacity', { exact: true }).press('Alt+Shift+KeyT');
  await page.keyboard.press('Alt+Shift+KeyS');
  await seek(60);
  await expect(layer).toHaveCSS('opacity', '0.5');
  const marker = (property: string, frame: number) =>
    page.getByRole('button', {
      name: `Seek text-heading ${property} keyframe at frame ${frame}`,
      exact: true,
    });
  const diamond = marker('opacity', 90);
  await diamond.scrollIntoViewIfNeeded();
  const box = (await diamond.boundingBox())!;
  const first = (await marker('opacity', 30).boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - (box.x - first.x) / 2, y, { steps: 12 });
  await page.mouse.up();
  await expect(marker('opacity', 60)).toBeVisible();
  await expect(diamond).toHaveCount(0);
  await expect(marker('scale', 90)).toBeVisible();
  await expect(layer).toHaveCSS('opacity', '0.8');
  await seek(45);
  await expect(layer).toHaveCSS('opacity', '0.5');
});

test('scale edits keep the linear keys of a slide saved by the position-only editor', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const html = `<style>.scene{position:relative;width:1920px;height:1080px} #square{position:absolute;width:64px;height:64px;background:red}
/* clipper position legacy */
@keyframes clipper-position-legacy { from {left:100px;top:100px} to {left:300px;top:100px} }
[data-position-wrapper="legacy"] { display:contents;animation:clipper-position-legacy 1s linear 0s both }
[data-position-wrapper="legacy"] > [data-layer-id] {left:inherit!important;top:inherit!important}
/* end clipper position */</style>
<main class="scene" data-duration="2" data-fps="30"><span data-position-wrapper="legacy" data-points="0,100,100;1,300,100"><div id="square" data-layer-id="legacy"></div></span></main>`;
    const slide = { id: 'old', name: 'Legacy', html };
    localStorage.setItem(
      'clipper.slides',
      JSON.stringify({ open: slide.id, slides: [slide], lastRate: '30' }),
    );
  });
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'Layers', 'setValue', 'legacy');
  await act(page, 'Scene frame', 'setValue', 6);
  const square = page.locator('canvas #square');
  await expect(square).toHaveCSS('left', '140px');
  await expect(page.getByRole('combobox', { name: 'Position curve' })).toContainText('Linear');
  await expect(page.getByRole('combobox', { name: 'Scale curve' })).toHaveCount(0);
  await act(page, 'Keyframe scale', 'setValue', 160);
  await act(page, 'Add scale keyframe', 'press');
  await expect(square).toHaveCSS('scale', '1.6');
  await expect(square).toHaveCSS('left', '140px');
  await act(page, 'Remove scale keyframe', 'press');
  await expect(square).toHaveCSS('scale', 'none');
  await expect(square).toHaveCSS('left', '140px');
});

test('a MOV contains both interpolated position and scale on the middle frame', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>.scene { position: relative; width: 1920px; height: 1080px; background: black; }
      #square { position: absolute; left: 100px; top: 100px; width: 64px; height: 64px; background: white; }</style>
      <main class="scene" data-duration="0.1"><div id="square"></div></main>`,
    }),
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await page.locator('canvas #square').click();
  for (const [frame, x] of [
    [0, 100],
    [2, 500],
  ] as const) {
    await act(page, 'Scene frame', 'setValue', frame);
    await act(page, 'Keyframe X', 'setValue', x);
    await act(page, 'Add position keyframe', 'press');
    await act(page, 'Keyframe scale', 'setValue', frame === 0 ? 100 : 300);
    await act(page, 'Add scale keyframe', 'press');
    await act(page, 'Keyframe opacity', 'setValue', frame === 0 ? 0 : 100);
    await act(page, 'Add opacity keyframe', 'press');
  }
  await act(page, 'Export slide', 'press');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Download file' }).click();
  const file = await downloaded;
  const path = (await file.path())!;
  const pixels = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    path,
    '-vf',
    'format=gray,crop=1:1:385:132',
    '-f',
    'rawvideo',
    '-',
  ]);
  expect(pixels).toHaveLength(3);
  expect(pixels[0]).toBeLessThan(25);
  expect(pixels[1]).toBeGreaterThan(116);
  expect(pixels[1]).toBeLessThan(140);
  expect(pixels[2]).toBeLessThan(25);
});
