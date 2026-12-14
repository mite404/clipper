import { expect, test } from '@playwright/test';

// Slide editing crashes the old headless shell's renderer; see tests/infographics.spec.ts.
test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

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
        @keyframes fade{from{opacity:0}}</style><main class="scene">
        <h1 id="text-heading">Heading</h1><h1 id="text-before">Before</h1><h1 id="text-after">After</h1>
        <h1 id="text-strong">Strong</h1><h1 id="text-pinned">Pinned</h1></main>`,
    }),
  );
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  for (const [id, initial] of [
    ['heading', '12'],
    ['before', '12'],
    ['after', '60'],
    ['strong', '12'],
    ['pinned', '60'],
  ] as const) {
    const layer = page.locator(`canvas #text-${id}`);
    await layer.click();
    const duration = page.getByLabel('Animation duration');
    await expect(duration).toHaveValue(initial);
    await expect(page.getByLabel('Animation delay')).toHaveValue('6');
    await duration.fill('24');
    await duration.press('Enter');
    await expect(duration).toHaveValue('24');
    await expect(layer).toHaveCSS('animation-duration', '0.8s');
    await expect(layer).toHaveCSS('animation-delay', '0.2s');
  }
});

test('the entrance graph preserves imported easing until a preset or handle changes it', async ({
  page,
}) => {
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
  await expect(layer).toHaveCSS('animation-timing-function', 'linear');
  const handle = graph.locator('circle').first();
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2 - 15, { steps: 4 });
  await page.mouse.up();
  await expect(layer).toHaveCSS('animation-timing-function', /^cubic-bezier\(/);
  await expect(chooser).toHaveText(/custom/i);
  await expect(layer).toHaveCSS('animation-duration', '0.6s');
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
  await expect(chooser).toHaveText('steps(4, end)');
  await expect(page.getByRole('img', { name: /^Entrance:/ })).toHaveCount(0);
  await expect(layer).toHaveCSS('animation-timing-function', 'steps(4)');
  await chooser.click();
  await page.getByRole('option', { name: 'ease-in-out', exact: true }).click();
  await expect(layer).toHaveCSS('animation-timing-function', 'ease-in-out');
  await expect(page.getByRole('img', { name: 'Entrance: ease-in-out' })).toBeVisible();
});
