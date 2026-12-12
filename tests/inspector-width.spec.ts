import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// The Inspector's controls stay inside its content box, and every bound field shows its whole
// value, a minus sign and four digits included, whatever the width or the layout.
const WIDTHS = [1440, 1250, 1100, 1024, 961, 960];
// Four-digit bounds are the widest a bound field takes.
const WIDE = {
  screenMask: { x: 1000, y: 120, width: 1280, height: 720 },
  cameraMask: { x: 1000, y: 100, width: 1280, height: 720 },
};
const LAYOUTS = {
  'side by side': {},
  PiP: { mode: 'pip' },
  square: { aspect: 'square' },
  vertical: { aspect: 'vertical' },
  'four-digit mask bounds': WIDE,
};

for (const [name, layout] of Object.entries(LAYOUTS))
  test(`no Inspector control extends past the panel or cuts a value at any width, in ${name}`, async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
    const saving = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save project', exact: true }).click();
    const file = JSON.parse(await readFile((await (await saving).path())!, 'utf8'));
    file.layout = { ...file.layout, ...layout };
    await page.getByLabel('Open local project').setInputFiles({
      name: 'inspector.clipper.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
    // The longest value a bound can show, -1280, goes in every bound field first: it is wider than
    // any value the fields hold now.
    const stray = () =>
      page.evaluate(() => {
        const pane = document.getElementById('inspector-pane')!;
        const bounds = [...pane.querySelectorAll<HTMLInputElement>('input[aria-label*=" mask "]')];
        for (const input of bounds) input.value = '-1280';
        // The content box: inside the border, the scrollbar and the padding.
        const edge =
          pane.getBoundingClientRect().left +
          pane.clientLeft +
          pane.clientWidth -
          parseFloat(getComputedStyle(pane).paddingRight);
        const past = [...pane.querySelectorAll('input, select, button, output, .select')]
          .filter((el) => el.getBoundingClientRect().width > 0)
          .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
          .map((el) => el.getAttribute('aria-label') ?? el.tagName.toLowerCase());
        // A Stage row that needs more room than it has scrolls sideways.
        const rows = [...pane.querySelectorAll('.crop-controls')]
          .filter((row) => row.scrollWidth > row.clientWidth)
          .map((row) => row.textContent?.slice(0, 12) ?? '');
        // A field whose text is wider than its box shows a different number.
        const cut = bounds
          .filter((input) => input.scrollWidth > input.clientWidth)
          .map((input) => input.getAttribute('aria-label') ?? '');
        return { past, rows, cut };
      });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(stray, { message: `at ${width}px` })
        .toEqual({ past: [], rows: [], cut: [] });
    }
  });
