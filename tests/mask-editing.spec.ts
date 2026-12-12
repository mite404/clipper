import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// CLIP-24: the Inspector's Masks section edits the project's masks, and the preview paints them.
// The screen is a flat grey still for 90 frames, so a cover shows black and the rest stays grey.

type Probe = { x: number; y: number }; // → fractions of the screen panel
type Saved = { version: number; masks?: { kind: string; width: number; duration: number }[] };

const section = (page: Page) => page.getByRole('region', { name: 'Masks' });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const field = (page: Page, name: string) => section(page).getByLabel(name, { exact: true });
const center: Probe = { x: 0.5, y: 0.5 };
const left: Probe = { x: 0.15, y: 0.5 };

// A version 3 project of one flat grey still on the screen lane, opened with the playhead at 30.
async function openStill(page: Page, masks?: object[]) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const text = await page.evaluate((masks) => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [640, 360];
    const paint = canvas.getContext('2d')!;
    paint.fillStyle = '#c0c0c0';
    paint.fillRect(0, 0, 640, 360);
    // Masks need version 6, which carries the track registry.
    const tracks = [
      { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
      { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
      { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
      { id: 'music', label: 'Music', kind: 'audio', gain: 0.35 },
    ];
    return JSON.stringify({
      ...(masks ? { version: 6, tracks, masks } : { version: 3 }),
      fps: 30,
      clips: [{ id: 'a', assetId: 'still', track: 'screen', start: 0, duration: 90, offset: 0 }],
      zooms: [],
      muted: [],
      layout: { radius: 0, screenX: 50, screenY: 50, cameraX: 0, cameraY: 50 },
      media: [{ id: 'still', kind: 'image', name: 'still.png', data: canvas.toDataURL() }],
    });
  }, masks);
  await reopen(page, text);
}

async function reopen(page: Page, text: string) {
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('Open local project').setInputFiles({
    name: 'still.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('30');
  await section(page).scrollIntoViewIfNeeded();
}

// The preview's grey level at a panel point, read off the screen.
async function level(page: Page, { x, y }: Probe) {
  const box = (await page.getByTestId('screen-mask').boundingBox())!;
  const clip = { x: box.x + x * box.width, y: box.y + y * box.height, width: 1, height: 1 };
  const png = await page.screenshot({ clip });
  return page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(
      await (await fetch(`data:image/png;base64,${data}`)).blob(),
    );
    const read = new OffscreenCanvas(1, 1).getContext('2d')!;
    read.drawImage(bitmap, 0, 0);
    return read.getImageData(0, 0, 1, 1).data[0];
  }, png.toString('base64'));
}
const covered = (page: Page, probe: Probe) =>
  expect.poll(() => level(page, probe)).toBeLessThanOrEqual(8);
const shown = (page: Page, probe: Probe) =>
  expect.poll(() => level(page, probe)).toBeGreaterThan(150);

async function save(page: Page) {
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const file = await saving;
  const text = readFileSync((await file.path())!, 'utf8');
  return { text, json: JSON.parse(text) as Saved };
}

// Types a value into a mask field and commits it with Enter.
async function type(page: Page, name: string, value: string) {
  await field(page, name).fill(value);
  await field(page, name).press('Enter');
}

test('Add mask covers the middle at the playhead, and each edit is one Undo', async ({ page }) => {
  await openStill(page);
  await expect(section(page).getByRole('button', { name: 'Remove mask' })).toHaveCount(0);
  await section(page).getByRole('button', { name: 'Add mask' }).click();
  await covered(page, center);
  await shown(page, left);

  // X to 0 moves the box to the left edge: one step, and Undo puts it back.
  await type(page, 'mask x', '0');
  await covered(page, left);
  await shown(page, center);
  await undo(page).click();
  await covered(page, center);
  await expect(field(page, 'mask x')).toHaveValue('35');

  // A label drag widens it live and undoes as one step.
  const label = section(page)
    .locator('label')
    .filter({ has: page.getByLabel('mask width', { exact: true }) });
  const box = (await label.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + 6);
  await page.mouse.down();
  await page.mouse.move(box.x + 24, box.y + 6, { steps: 6 });
  await page.mouse.move(box.x + 44, box.y + 6, { steps: 6 });
  await page.mouse.up();
  await expect(field(page, 'mask width')).not.toHaveValue('30');
  await undo(page).click();
  await expect(field(page, 'mask width')).toHaveValue('30');
  await covered(page, center);

  // Undo once more takes the mask away again.
  await undo(page).click();
  await shown(page, center);
  await expect(section(page).getByRole('button', { name: 'Remove mask' })).toHaveCount(0);
});

test('kind, limits and Remove: blur swaps Opacity for Strength, values clamp, none left saves as before', async ({
  page,
}) => {
  await openStill(page);
  await section(page).getByRole('button', { name: 'Add mask' }).click();
  await covered(page, center);

  // Blur of a flat grey is grey: the cover is gone, and Strength replaces Opacity.
  await section(page).getByRole('combobox', { name: 'Mask kind' }).click();
  await page
    .locator('[data-slot="select-content"][data-open]')
    .getByRole('option', { name: 'Blur' })
    .click();
  await shown(page, center);
  await expect(field(page, 'mask strength')).toBeVisible();
  await expect(field(page, 'mask opacity percent')).toHaveCount(0);

  // Out-of-range input is clamped: W 500 becomes the whole panel, which pulls X to 0.
  await type(page, 'mask width', '500');
  await expect(field(page, 'mask width')).toHaveValue('100');
  await expect(field(page, 'mask x')).toHaveValue('0');
  expect((await save(page)).json.masks).toMatchObject([{ kind: 'blur', width: 1 }]);

  await section(page).getByRole('button', { name: 'Remove mask' }).click();
  const { json } = await save(page);
  expect(json.version).toBe(3);
  expect('masks' in json).toBe(false);
});

test('a project with an added mask saves as version 6 and reopens with it', async ({ page }) => {
  await openStill(page);
  await section(page).getByRole('button', { name: 'Add mask' }).click();
  const { text, json } = await save(page);
  expect(json.version).toBe(6);
  expect(json.masks).toHaveLength(1);
  await reopen(page, text);
  await expect(section(page).getByRole('combobox', { name: 'Selected mask' })).toContainText(
    '1 · Cover',
  );
  await covered(page, center);
});

test('tabbing through a one-frame mask leaves it one frame long', async ({ page }) => {
  // A saved range can cut a mask to one frame; growing it to six would open this spotlight's
  // window over five frames it never covered.
  const spot = {
    id: 's',
    kind: 'spotlight',
    start: 30,
    duration: 1,
    x: 0,
    y: 0,
    width: 0.5,
    height: 1,
    opacity: 1,
  };
  await openStill(page, [spot]);
  await field(page, 'mask length in frames').focus();
  await page.keyboard.press('Tab');
  await field(page, 'mask start frame').focus();
  await page.keyboard.press('Tab');
  expect((await save(page)).json.masks).toMatchObject([{ duration: 1 }]);
  await expect(field(page, 'mask length in frames')).toHaveValue('1');
  // "01" is the same number, so it keeps 1 too; a real change to 2 clamps to the six-frame minimum.
  await type(page, 'mask length in frames', '01');
  expect((await save(page)).json.masks).toMatchObject([{ duration: 1 }]);
  await expect(field(page, 'mask length in frames')).toHaveValue('1');
  await type(page, 'mask length in frames', '2');
  expect((await save(page)).json.masks).toMatchObject([{ duration: 6 }]);
});

test('a clamped entry shows the value kept, even when that value did not change', async ({
  page,
}) => {
  await openStill(page);
  await section(page).getByRole('button', { name: 'Add mask' }).click();
  await type(page, 'mask width', '500');
  await expect(field(page, 'mask width')).toHaveValue('100');
  // Already full width: 500 again and X 75 both keep the mask as it is, and the fields say so.
  await type(page, 'mask width', '500');
  await expect(field(page, 'mask width')).toHaveValue('100');
  await type(page, 'mask x', '75');
  await expect(field(page, 'mask x')).toHaveValue('0');
  expect((await save(page)).json.masks).toMatchObject([{ width: 1, x: 0 }]);
});
