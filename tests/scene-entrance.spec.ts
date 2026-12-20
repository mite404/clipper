import { expect, test } from '@playwright/test';

// Slide editing crashes the old headless shell's renderer; see tests/infographics.spec.ts.
test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

test('reloading a saved slide preserves a percentage-based resting position', async ({ page }) => {
  const html = `<style>
      .scene {position:relative;width:100%;height:1080px}
      #text-heading {position:absolute;left:50%;top:100px;animation:move 2s linear both}
      @keyframes move {from {left:100px}}
    </style><main class="scene"><h1 id="text-heading">Heading</h1></main>`;
  await page.addInitScript(
    (html) =>
      localStorage.setItem(
        'clipper.slides',
        JSON.stringify({
          slides: [{ id: 'old', name: 'Saved', html }],
          open: 'old',
          lastRate: '30',
        }),
      ),
    html,
  );
  await page.goto('/?agent-test');
  await page.getByRole('button', { name: 'Edit slide Saved' }).dblclick();
  const frameSlider = page.getByRole('slider', { name: 'Scene frame', exact: true });
  const layer = page.locator('canvas #text-heading');
  await frameSlider.press('Home');
  for (const [advance, frame, x] of [
    [0, 0, 100],
    [30, 30, 530],
    [60, 90, 960],
  ] as const) {
    for (let i = 0; i < advance; i++) await frameSlider.press('ArrowRight');
    await expect
      .soft(layer, `left at frame ${frame}`)
      .toHaveCSS('left', `${x}px`, { timeout: 2000 });
  }
});

for (const [name, css, property, samples] of [
  [
    'class-applied stepped fade',
    '.art {animation: move 2s steps(4,end) both} @keyframes move {from {opacity:0} to {opacity:1}}',
    'opacity',
    [
      [15, '0.25'],
      [30, '0.5'],
      [45, '0.75'],
    ],
  ],
  [
    'sparse position keys',
    '#text-heading {top:20px;position:absolute;animation: move 2s linear both} @keyframes move {from {left:0px;top:100px} 50% {left:200px} to {left:300px;top:200px}}',
    'top',
    [[30, '150px']],
  ],
  ['authored hidden caption', '#text-heading {visibility:hidden}', 'visibility', [[30, 'hidden']]],
] as const) {
  test(`stored clip preserves ${name}`, async ({ page }) => {
    const html = `<style>.scene{width:1920px;height:1080px}${css}</style><main class="scene"><h1 id="text-heading" class="art">Heading</h1></main>`;
    await page.addInitScript(
      (html) =>
        localStorage.setItem(
          'clipper.slides',
          JSON.stringify({
            slides: [{ id: 'old', name: 'Saved', html }],
            open: 'old',
            lastRate: '30',
          }),
        ),
      html,
    );
    await page.goto('/?agent-test');
    await page.getByRole('button', { name: 'Edit slide Saved' }).dblclick();
    const layer = page.locator('canvas #text-heading');
    for (const [frame, value] of samples) {
      await page.getByRole('slider', { name: 'Scene frame', exact: true }).focus();
      await page.keyboard.press('Home');
      for (let i = 0; i < frame; i++) await page.keyboard.press('ArrowRight');
      await expect(layer).toHaveCSS(property, value);
    }
  });
}

test('the timing inspector reads animation shorthand in frames and overrides its duration', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<style>.scene{width:1920px;height:1080px}
        #text-heading{animation:fade 400ms ease-in 200ms both}
        #text-before{animation-duration:2s;animation:fade 400ms ease-in 200ms both}
        #text-after{animation:fade 400ms ease-in 200ms both;animation-duration:2s}
        #text-strong{animation:fade 400ms ease-in 200ms both !important;animation-duration:2s}
        #text-pinned{animation-duration:2s!important;animation:fade 400ms ease-in 200ms both}
        @keyframes fade{from{opacity:0;rotate:5deg}}</style><main class="scene">
        <h1 id="text-heading">Heading</h1><h1 id="text-before">Before</h1><h1 id="text-after">After</h1>
        <h1 id="text-strong">Strong</h1><h1 id="text-pinned">Pinned</h1></main>`,
    }),
  );
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  for (const [id, initial] of [
    ['heading', '0.4s'],
    ['before', '0.4s'],
    ['after', '2s'],
    ['strong', '0.4s'],
    ['pinned', '2s'],
  ] as const) {
    const layer = page.locator(`canvas #text-${id}`);
    await layer.click();
    const duration = page.getByLabel('Animation duration');
    await expect(layer).toHaveCSS('animation-duration', `10s, ${initial}`);
    await expect(duration).toHaveValue('300');
    await expect(page.getByLabel('Animation delay')).toHaveValue('0');
    await duration.fill('24');
    await duration.press('Enter');
    await expect(duration).toHaveValue('24');
    await expect(layer).toHaveCSS('animation-duration', `0.8s, ${initial}`);
    await expect(layer).toHaveCSS('animation-delay', '0s, 0.2s');
  }
});

test('the entrance graph preserves imported easing until a preset or handle changes it', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      '</style>',
      '#text-step-1 {animation-fill-mode: forwards}</style>',
    );
    await route.fulfill({ response, body });
  });
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const layer = page.locator('canvas #text-step-1');
  const saved = () => page.evaluate(() => localStorage.getItem('clipper.slides'));
  await expect.poll(saved).toContain('cubic-bezier(0.34, 1.56, 0.64, 1)');
  const before = await saved();
  await layer.click();
  const section = page
    .locator('.ig-section')
    .filter({ has: page.getByRole('heading', { name: 'Parameters' }) });
  const graph = section.getByRole('img');
  await expect(graph.locator('circle').first()).toHaveAttribute('data-point', '0.34 1.56');
  const chooser = section.getByRole('combobox', { name: 'Animation easing' });
  await chooser.click();
  await page.keyboard.press('Escape');
  expect(await saved()).toBe(before);
  await chooser.click();
  await page.getByRole('option', { name: 'linear', exact: true }).click();
  await expect(layer).toHaveCSS('animation-timing-function', 'linear, linear');
  const handle = graph.locator('circle').first();
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2 - 15, { steps: 4 });
  await page.mouse.up();
  await expect(layer).toHaveCSS('animation-timing-function', /^linear, cubic-bezier\(/);
  await expect(chooser).toHaveText(/custom/i);
  await expect(layer).toHaveCSS('animation-duration', '10s, 0.6s');
});

test('a stepped slide entrance is not silently replaced by a cubic curve', async ({ page }) => {
  await page.route('**/scenes/agent-flow.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll(
      'cubic-bezier(0.34, 1.56, 0.64, 1)',
      'steps(4, end)',
    );
    await route.fulfill({ response, body });
  });
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const layer = page.locator('canvas #text-step-1');
  await layer.click();
  const chooser = page.getByRole('combobox', { name: 'Animation easing' });
  await expect(chooser).toHaveText('steps(4)');
  await expect(page.getByRole('img', { name: /^Entrance:/ })).toHaveCount(0);
  await expect(layer).toHaveCSS('animation-timing-function', 'linear, steps(4)');
  await chooser.click();
  await page.getByRole('option', { name: 'ease-in-out', exact: true }).click();
  await expect(layer).toHaveCSS('animation-timing-function', 'linear, ease-in-out');
  await expect(page.getByRole('img', { name: 'Entrance: ease-in-out' })).toBeVisible();
});
