import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

// Slide editing crashes the old headless shell's renderer; see tests/infographics.spec.ts.
test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

// The bundled demo slides would fill the media pool; these journeys start from an empty deck.
test.beforeEach(({ page }) =>
  page.route('**/scenes/demo/*', (route) => route.fulfill({ status: 404 })),
);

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

async function retainHeadingEntrance(page: Page) {
  await page.route('**/scenes/agent-flow.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      '</style>',
      '#text-heading {animation-fill-mode: forwards; transform-origin: center}</style>',
    );
    await route.fulfill({ response, body });
  });
}

test('Target follows every geometric lane and only the focused diamond takes Delete', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>.scene {position:relative;width:1920px;height:1080px}
    #shape-box {position:absolute;width:300px;height:180px;background:teal; left:500px;top:220px;scale:2;opacity:.8;clip-path:inset(0 20% 0 0);animation:motion 2s linear both}
    @keyframes motion {from {left:100px;top:60px;scale:1;opacity:.2;clip-path:inset(0 80% 0 0)}}</style>
    <main class="scene" data-duration="4"><div id="shape-box"></div></main>`,
    }),
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle shape-box properties', 'press');
  await act(page, 'Scene frame', 'setValue', 30);
  const target = page.getByRole('region', { name: 'Target', exact: true });
  const layer = page.locator('canvas #shape-box');
  for (const [name, value, property, css] of [
    ['Layer X', '300', 'left', '300px'],
    ['Layer Y', '140', 'top', '140px'],
    ['Layer scale', '150', 'scale', '1.5'],
    ['Layer opacity', '50', 'opacity', '0.5'],
    ['Mask reveal', '50', 'clip-path', 'inset(0px 50% 0px 0px)'],
  ] as const) {
    await expect(target.getByRole('textbox', { name, exact: true })).toHaveValue(value);
    await expect(layer).toHaveCSS(property, css);
  }
  await expect(page.getByRole('button', { name: /^(Add|Update|Remove) .* keyframe$/ })).toHaveCount(
    0,
  );
  const stopwatch = page.getByRole('button', { name: 'Key shape-box position', exact: true });
  await act(page, 'Key shape-box position', 'press');
  await expect(stopwatch).toBeDisabled();
  const refused = await page.evaluate(async () => {
    const { clipperAgent } = window as unknown as {
      clipperAgent: { act(input: unknown): Promise<{ ok: boolean; error?: { message: string } }> };
    };
    return clipperAgent.act({ steps: [{ ref: 'Remove slide Slide 1', action: 'press' }] });
  });
  expect(refused.ok).toBe(false);
  expect(refused.error?.message).toContain('app refused press');
  const marker = (frame: number) =>
    page.getByRole('button', {
      name: `Seek shape-box position keyframe at frame ${frame}`,
      exact: true,
    });
  await marker(30).click();
  const name = target.getByLabel('Layer name');
  await name.fill('Box!');
  await name.press('End');
  await name.press('Backspace');
  await expect(name).toHaveValue('Box');
  await expect(marker(30)).toBeVisible();
  await marker(30).click();
  await page.keyboard.press('Delete');
  await expect(marker(30)).toHaveCount(0);
  await expect(marker(0)).toBeVisible();
  await expect(marker(60)).toBeVisible();
  await expect(layer).toHaveCount(1);
  await act(page, 'Undo layer action', 'press');
  await expect(marker(30)).toBeVisible();
  await marker(30).click();
  await page.keyboard.press('Backspace');
  await expect(marker(30)).toHaveCount(0);
});

test('Target and first stopwatch keys match the resolved canvas style', async ({ page }) => {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>.scene {position:relative;width:1920px;height:1080px}
      #shape-box {position:absolute;left:50%;width:300px;height:180px;background:teal}
      .box {top:80px;opacity:.4;scale:1.25;clip-path:inset(0 90px 0 0)}
      #shape-round {position:absolute;width:300px;height:180px;clip-path:circle(40%)}</style>
      <main class="scene" data-duration="4"><div id="shape-box" class="box"></div><div id="shape-round"></div></main>`,
    }),
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle shape-box properties', 'press');
  await act(page, 'Scene frame', 'setValue', 30);
  const target = page.getByRole('region', { name: 'Target', exact: true });
  const layer = page.locator('canvas #shape-box');
  const checks = [
    ['position', 'Layer X', '960', 'left', '960px'],
    ['position', 'Layer Y', '80', 'top', '80px'],
    ['scale', 'Layer scale', '125', 'scale', '1.25'],
    ['opacity', 'Layer opacity', '40', 'opacity', '0.4'],
    ['mask reveal', 'Mask reveal', '70', 'clip-path', 'inset(0px 90px 0px 0px)'],
  ] as const;
  for (const [, name, value, property, css] of checks) {
    await expect(layer).toHaveCSS(property, css);
    await expect.soft(target.getByRole('textbox', { name, exact: true })).toHaveValue(value, {
      timeout: 1000,
    });
  }
  for (const lane of new Set(checks.map(([lane]) => lane))) {
    await act(page, `Key shape-box ${lane}`, 'press');
    await expect(
      page.getByRole('button', { name: `Seek shape-box ${lane} keyframe at frame 30` }),
    ).toBeVisible();
    for (const [keyedLane, , , property, css] of checks) {
      if (keyedLane === lane) {
        const keyedCss = lane === 'mask reveal' ? 'inset(0px 30% 0px 0px)' : css;
        await expect.soft(layer).toHaveCSS(property, keyedCss, { timeout: 1000 });
      }
    }
  }
  await act(page, 'Toggle shape-round properties', 'press');
  const round = page.locator('canvas #shape-round');
  await expect(round).toHaveCSS('clip-path', 'circle(40%)');
  await expect
    .soft(target.getByRole('textbox', { name: 'Mask reveal', exact: true }))
    .toBeDisabled({ timeout: 1000 });
  await act(page, 'Key shape-round mask reveal', 'press');
  await expect.soft(round).toHaveCSS('clip-path', 'circle(40%)', { timeout: 1000 });
  await expect(
    page.getByRole('button', { name: 'Seek shape-round mask reveal keyframe at frame 30' }),
  ).toHaveCount(0);
});

test('typing an opacity percentage records one Undo step', async ({ page }) => {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>.scene {width:1920px;height:1080px} #shape-box {opacity:1}</style>
      <main class="scene" data-duration="4"><div id="shape-box"></div></main>`,
    }),
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle shape-box properties', 'press');
  await act(page, 'Scene frame', 'setValue', 30);
  await act(page, 'Key shape-box opacity', 'press');
  const opacity = page.getByRole('textbox', { name: 'Layer opacity', exact: true });
  await expect(opacity).toHaveValue('100');
  await opacity.selectText();
  await opacity.pressSequentially('37');
  await opacity.press('Tab');
  await expect(page.locator('canvas #shape-box')).toHaveCSS('opacity', '0.37');
  await act(page, 'Undo layer action', 'press');
  await expect(opacity).toHaveValue('100');
  await expect(page.locator('canvas #shape-box')).toHaveCSS('opacity', '1');
  await expect(
    page.getByRole('button', { name: 'Seek shape-box opacity keyframe at frame 30' }),
  ).toBeVisible();
});

test('position and scale keep independent keys and curves in the editor and portable slide', async ({
  page,
}) => {
  await retainHeadingEntrance(page);
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const layer = page.locator('canvas #text-heading');
  await layer.click();
  await act(page, 'Toggle text-heading properties', 'press');
  const seek = (frame: number) => act(page, 'Scene frame', 'setValue', frame);
  for (const [frame, x, y] of [
    [0, 40, -10],
    [30, 200, 90],
    [90, 80, 210],
  ] as const) {
    await seek(frame);
    await act(page, 'Key text-heading position', 'press');
    await act(page, 'Layer X', 'setValue', x);
    await act(page, 'Layer Y', 'setValue', y);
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
    await act(page, 'Key text-heading scale', 'press');
    await act(page, 'Layer scale', 'setValue', scale);
  }
  await seek(30);
  await expect(layer).toHaveCSS('scale', '0.875');
  await act(page, 'Position curve', 'setValue', 'Ease in');
  await expect(layer).toHaveCSS('scale', '0.875');
  await seek(6);
  const easedLeft = await layer.evaluate((el) => parseFloat(getComputedStyle(el).left));
  expect(easedLeft).toBeCloseTo(49.97, 0);
  await expect
    .poll(async () => Number(await page.getByLabel('Layer X', { exact: true }).inputValue()))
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
  await act(page, 'Layer X', 'setValue', 320);
  await expect(layer).toHaveCSS('left', '320px');
  await marker.press('Delete');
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
    await page
      .getByRole('button', {
        name: `Seek text-heading position keyframe at frame ${frame}`,
        exact: true,
      })
      .press('Delete');
  }
  await expect(layer).toHaveCSS('left', '160px');
  await expect(layer).toHaveCSS('top', '160px');
  await expect(layer).toHaveCSS('animation-name', 'clipper-clip, rise');
  await scaleMarker.press('Enter');
  await act(page, 'Layer scale', 'setValue', 80);
  await expect(layer).toHaveCSS('scale', '0.8');
  await scaleMarker.press('Delete');
  await expect(scaleMarker).toHaveCount(0);
  await expect(layer).toHaveCSS('scale', '2');
});

test('stopwatch and shortcuts key opacity; dragging its diamond retimes only the fade', async ({
  page,
}) => {
  await retainHeadingEntrance(page);
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle text-heading properties', 'press');
  const layer = page.locator('canvas #text-heading');
  const seek = (frame: number) => act(page, 'Scene frame', 'setValue', frame);
  await seek(30);
  await page.getByRole('button', { name: 'Key text-heading opacity' }).click();
  await act(page, 'Layer opacity', 'setValue', 20);
  await seek(90);
  await page.getByRole('button', { name: 'Key text-heading opacity' }).press('Alt+Shift+KeyT');
  await act(page, 'Layer opacity', 'setValue', 80);
  await page.getByRole('button', { name: 'Toggle text-heading properties' }).focus();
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
  await act(page, 'Toggle square properties', 'press');
  await act(page, 'Key square scale', 'press');
  await act(page, 'Layer scale', 'setValue', 160);
  await expect(square).toHaveCSS('scale', '1.6');
  await expect(square).toHaveCSS('left', '140px');
  await page.getByRole('button', { name: 'Seek square scale keyframe at frame 6' }).press('Delete');
  await expect(square).toHaveCSS('scale', 'none');
  await expect(square).toHaveCSS('left', '140px');
});

test('typed text holds its layout, retimes by characters per second and exports whole letters', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>.scene{width:1920px;height:1080px;background:black} #text-heading {position:absolute;left:100px;top:100px;width:100px;color:white;font:40px monospace;text-align:center;white-space:pre-wrap;animation-name:typewriter;animation-duration:0.4s;animation-delay:0s;animation-timing-function:steps(4,end)}</style><main class="scene" data-duration="0.6"><p id="text-heading">A B\nC</p><div id="shape-box-1"></div></main>`,
    }),
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle text-heading properties', 'press');
  const seek = (frame: number) => act(page, 'Scene frame', 'setValue', frame);
  const letters = page.locator('canvas #text-heading [data-glyph]');
  const snapshot = () =>
    letters.evaluateAll((els) =>
      els.map((el) => ({
        x: el.getBoundingClientRect().x,
        y: el.getBoundingClientRect().y,
        v: getComputedStyle(el).opacity,
      })),
    );
  await seek(0);
  await expect(letters).toHaveCount(4);
  const initial = await snapshot();
  for (const frame of [0, 2, 3, 6, 9, 12]) {
    await seek(frame);
    expect(await snapshot()).toEqual(
      initial.map((box, i) => ({ ...box, v: i < Math.floor(frame / 3) ? '1' : '0' })),
    );
  }
  await seek(3);
  await expect(page.getByLabel('Characters per second')).toHaveValue('10');
  await page.getByLabel('Characters per second').fill('20');
  await page.getByLabel('Characters per second').press('Enter');
  await expect(
    page.getByRole('button', {
      name: 'Seek text-heading txt animate keyframe at frame 6',
      exact: true,
    }),
  ).toBeVisible();
  const download = page.waitForEvent('download');
  await act(page, 'Download slide .html', 'press');
  const standalone = await page.context().newPage();
  await standalone.setContent(await readFile((await (await download).path())!, 'utf8'));
  await standalone.evaluate(() =>
    document.getAnimations().forEach((a) => {
      a.pause();
      a.currentTime = 100;
    }),
  );
  expect(
    await standalone
      .locator('#text-heading [data-glyph]')
      .evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity)),
  ).toEqual(['1', '1', '0', '0']);
  await standalone.close();
  await act(page, 'Export slide', 'press');
  const movie = page.waitForEvent('download');
  await page.getByRole('dialog').getByRole('button', { name: 'Download file' }).click();
  const pixels = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    (await (await movie).path())!,
    '-vf',
    'crop=100:190:100:100,format=gray',
    '-f',
    'rawvideo',
    '-',
  ]);
  const ink = (frame: number) =>
    pixels.subarray(frame * 19000, (frame + 1) * 19000).filter((v) => v > 150).length;
  expect(ink(0)).toBe(0);
  expect(ink(3)).toBeGreaterThan(40);
  expect(ink(6)).toBeGreaterThan(2 * ink(3));
  await act(page, 'Layer text', 'setValue', 'ABCD E');
  await expect(letters).toHaveCount(6);
  await expect(page.getByLabel('Characters per second')).toHaveValue('30');
  await act(page, 'Animation duration', 'setValue', 4);
  await act(page, 'Animation delay', 'setValue', 5);
  for (const frame of [5, 11])
    await expect(
      page.getByRole('button', {
        name: `Seek text-heading txt animate keyframe at frame ${frame}`,
        exact: true,
      }),
    ).toBeVisible();
  await seek(4);
  await expect(
    page.getByRole('button', { name: 'Key text-heading txt animate', exact: true }),
  ).toBeDisabled();
  await act(page, 'Toggle shape-box-1 properties', 'press');
  await expect(
    page.getByRole('button', { name: 'Key shape-box-1 txt animate', exact: true }),
  ).toHaveCount(0);
});

test('two character ranges type simultaneously with independent keys and visible gaps', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: `<style>.scene {width:1920px;height:1080px} #text-heading {animation-name:typewriter;animation-duration:0.4s;animation-delay:0s}</style><main class="scene" data-duration="1"><p id="text-heading">ABCD:EFGHI</p></main>`,
    }),
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await act(page, 'Toggle text-heading properties', 'press');
  await page.getByRole('button', { name: 'Add typing range' }).click({ timeout: 3000 });
  const first = page.getByRole('group', { name: 'txt animate 1–5', exact: true });
  await first.getByLabel('Last character').fill('4');
  await first.getByLabel('Last character').press('Enter');
  const seek = (frame: number) => act(page, 'Scene frame', 'setValue', frame);
  const drawn = () =>
    page.locator('canvas #text-heading [data-glyph]').evaluateAll((els) =>
      els
        .filter((el) => getComputedStyle(el).opacity === '1')
        .map((el) => el.textContent)
        .join(''),
    );
  await seek(0);
  await expect.poll(drawn).toBe(':');
  await seek(6);
  await expect.poll(drawn).toBe('AB:EF');
  const firstValue = page.getByRole('textbox', { name: 'txt animate 1–4', exact: true });
  const secondValue = page.getByRole('textbox', { name: 'txt animate 6–10', exact: true });
  await expect(firstValue).toHaveValue('50');
  await expect(secondValue).toHaveValue('50');
  const second = page.getByRole('group', { name: 'txt animate 6–10', exact: true });
  const speed = second.getByLabel('Characters per second');
  await speed.fill('25');
  await speed.press('Enter');
  await expect(
    page.getByRole('button', {
      name: 'Seek text-heading txt animate 6–10 keyframe at frame 6',
      exact: true,
    }),
  ).toBeVisible();
  await expect.poll(drawn).toBe('AB:EFGHI');
  await expect(firstValue).toHaveValue('50');
  await expect(secondValue).toHaveValue('100');
  const downloaded = page.waitForEvent('download');
  await act(page, 'Download slide .html', 'press');
  const file = await readFile((await (await downloaded).path())!, 'utf8');
  const portable = await page.context().newPage();
  await portable.setContent(file);
  expect(
    await portable.evaluate(() => {
      document.getAnimations().forEach((a) => {
        a.pause();
        a.currentTime = 100;
      });
      return [...document.querySelectorAll('[data-glyph]')]
        .filter((el) => getComputedStyle(el).opacity === '1')
        .map((el) => el.textContent)
        .join('');
    }),
  ).toBe('A:EF');
  await portable.close();
  await act(page, 'Animation duration', 'setValue', 13);
  await act(page, 'Animation delay', 'setValue', 3);
  await seek(9);
  await expect.poll(drawn).toBe('AB:EFGHI');
  await act(page, 'Layer text', 'setValue', 'ABC');
  await expect(
    page.getByRole('group', { name: 'text-heading txt animate empty keyframes' }),
  ).toHaveCount(1);
  await expect.poll(drawn).toBe('A');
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
  await act(page, 'Toggle square properties', 'press');
  for (const [frame, x] of [
    [0, 100],
    [2, 500],
  ] as const) {
    await act(page, 'Scene frame', 'setValue', frame);
    await act(page, 'Key square position', 'press');
    await act(page, 'Layer X', 'setValue', x);
    await act(page, 'Key square scale', 'press');
    await act(page, 'Layer scale', 'setValue', frame === 0 ? 100 : 300);
    await act(page, 'Key square opacity', 'press');
    await act(page, 'Layer opacity', 'setValue', frame === 0 ? 0 : 100);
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
