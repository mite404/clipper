import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

const names = ['headline', 'statistic', 'product-card'];
const cards = (page: Page) => page.locator('.slide-card .slide-open');
const stored = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('clipper.slides') ?? 'null') as {
        slides: { id: string; name: string; html: string }[];
        open: string | null;
      } | null,
  );

// Stand-ins for the bundled demo files, so these journeys do not depend on which files a build
// holds. Each is the starter scene padded to the size of a slide that carries photos.
async function serveDemo(page: Page, hold?: Promise<void>) {
  const scene = await readFile('public/scenes/agent-flow.html', 'utf8');
  const body = scene.replace('</body>', `<!--${'x'.repeat(100_000)}--></body>`);
  await page.route('**/scenes/demo/*.html', async (route) => {
    await hold;
    await route.fulfill({ contentType: 'text/html', body });
  });
}

// A device's deck as it was before the demo slides, kept before the app first reads it.
async function seedDeck(page: Page, deck: unknown, room?: number) {
  const scene = await readFile('public/scenes/agent-flow.html', 'utf8');
  await page.addInitScript(
    ({ deck, scene, room }) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const text = JSON.stringify(deck).replaceAll('SCENE', () =>
        JSON.stringify(scene).slice(1, -1),
      );
      localStorage.setItem('clipper.slides', text);
      if (room === undefined) return;
      // Fill the storage, leaving `room` characters free.
      const fits = (size: number) => {
        try {
          localStorage.setItem('pad', 'x'.repeat(size));
          return true;
        } catch {
          return false;
        }
      };
      let [low, high] = [0, 6_000_000];
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (fits(mid)) low = mid;
        else high = mid - 1;
      }
      localStorage.setItem('pad', 'x'.repeat(low - room));
    },
    { deck, scene, room },
  );
}

async function act(page: Page, ref: string, action: string, ...args: unknown[]) {
  await expect
    .poll(
      async () =>
        (
          await page.evaluate(
            (step) =>
              (
                window as unknown as {
                  clipperAgent: { act(input: unknown): Promise<{ ok: boolean }> };
                }
              ).clipperAgent.act({ steps: [step] }),
            { ref, action, args },
          )
        ).ok,
    )
    .toBe(true);
}

async function openInfographics(page: Page) {
  await page.getByRole('radio', { name: 'Infographics' }).click();
  const unsupported = page.getByText('needs a browser with HTML-in-Canvas');
  await expect(unsupported.or(page.locator('.ig-name'))).toBeVisible();
  test.skip(await unsupported.isVisible(), 'this Chrome cannot draw HTML into a canvas');
}

test('a build without the demo files starts with an empty pool and no error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The files are in the tree now, so the build is made to lack them.
  await page.route('**/scenes/demo/*.html', (route) => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await expect(cards(page)).toHaveCount(0);
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the demo slides are in the media pool on a fresh load, in order, and open in Infographics', async ({
  page,
}) => {
  await serveDemo(page);
  await page.goto('/');
  await expect(cards(page)).toHaveText(names);
  await openInfographics(page);
  for (const name of names) {
    await page.getByRole('radio', { name: 'Video' }).click();
    await page.getByRole('button', { name: `Edit slide ${name}` }).dblclick();
    await expect(page.locator('.ig-name')).toHaveText(name);
    await expect(page.getByRole('listbox', { name: 'Layers' })).toBeVisible();
  }
});

test('an unedited demo slide is not kept, an edited one is, and a removed one returns', async ({
  page,
}) => {
  await serveDemo(page);
  await page.goto('/?agent-test');
  await expect(cards(page)).toHaveText(names);
  await expect.poll(() => stored(page).then((deck) => deck?.slides)).toEqual([]);
  await openInfographics(page);
  const uid = await page.locator('canvas [data-layer-id]').first().getAttribute('data-layer-id');
  await act(page, 'Layers', 'setValue', uid);
  await act(page, 'Layer name', 'setValue', 'Edited');
  await expect
    .poll(() => stored(page).then((deck) => deck?.slides.map((slide) => slide.id)))
    .toEqual(['demo-headline']);
  const edited = (await stored(page))!.slides[0].html;
  await page.getByRole('radio', { name: 'Video' }).click();
  await page.getByRole('button', { name: 'Remove slide statistic' }).click();
  await expect(cards(page)).toHaveCount(2);
  await page.reload();
  await expect(cards(page)).toHaveText(names);
  expect((await stored(page))!.slides.map((slide) => [slide.id, slide.html])).toEqual([
    ['demo-headline', edited],
  ]);
});

// The demo sources are large; a deck that filled the storage before them must keep saving.
test('the demo slides take no room from a deck that fills the storage', async ({ page }) => {
  await serveDemo(page);
  await seedDeck(
    page,
    { slides: [{ id: 'mine', name: 'Personal', html: 'SCENE' }], open: 'mine', lastRate: '30' },
    150_000,
  );
  await page.goto('/');
  await expect(cards(page)).toHaveText([...names, 'Personal']);
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0);
  await openInfographics(page);
  await page.getByRole('button', { name: 'New slide' }).click();
  await expect
    .poll(() => stored(page).then((deck) => deck?.slides.map((slide) => slide.name)))
    .toEqual(['Personal', 'Slide 5']);
  await page.reload();
  await expect(cards(page)).toHaveText([...names, 'Personal', 'Slide 5']);
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0);
});

test('the slide in view stays in view while the demo slides arrive', async ({ page }) => {
  let release = () => {};
  await serveDemo(page, new Promise<void>((resolve) => (release = resolve)));
  await seedDeck(page, {
    slides: [{ id: 'mine', name: 'Personal', html: 'SCENE' }],
    open: null,
    lastRate: '30',
  });
  await page.goto('/');
  await openInfographics(page);
  await expect(page.locator('.ig-name')).toHaveText('Personal');
  release();
  // The merge pins the slide that stood in for the open one.
  await expect.poll(() => stored(page).then((deck) => deck?.open)).toBe('mine');
  await expect(page.locator('.ig-name')).toHaveText('Personal');
  await page.getByRole('radio', { name: 'Video' }).click();
  await expect(cards(page)).toHaveText([...names, 'Personal']);
});

test('undoing a removal puts a demo slide back in the demo order', async ({ page }) => {
  await serveDemo(page);
  await page.goto('/');
  await expect(cards(page)).toHaveText(names);
  await page.getByRole('button', { name: 'Remove slide statistic' }).click();
  await expect(cards(page)).toHaveText(['headline', 'product-card']);
  await page.locator('[data-slot="toast-action"]').click();
  await expect(cards(page)).toHaveText(names);
});

// A deck that kept a demo slide, with this load's demo files still on their way.
async function removeSavedDemoWhileHeld(page: Page) {
  let release = () => {};
  await serveDemo(page, new Promise<void>((resolve) => (release = resolve)));
  await seedDeck(page, {
    slides: [{ id: 'demo-statistic', name: 'statistic', html: 'SCENE' }],
    open: null,
    lastRate: '30',
  });
  await page.goto('/');
  await expect(cards(page)).toHaveText(['statistic']);
  await page.getByRole('button', { name: 'Remove slide statistic' }).click();
  await expect(cards(page)).toHaveCount(0);
  release();
  await expect(cards(page)).toHaveText(['headline', 'product-card']);
}

test('a demo slide removed before the demo files arrive stays gone, and returns on the next load', async ({
  page,
}) => {
  await removeSavedDemoWhileHeld(page);
  await page.reload();
  await expect(cards(page)).toHaveText(names);
});

test('undoing the removal of a demo slide removed before the demo files arrive restores it once', async ({
  page,
}) => {
  await removeSavedDemoWhileHeld(page);
  await page.locator('[data-slot="toast-action"]').click();
  await expect(cards(page)).toHaveText(names);
});
