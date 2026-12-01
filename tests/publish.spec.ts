import { expect, test, type Page } from '@playwright/test';
import { LINK_CAP, decodeLink } from '../src/post-preview';

// PUB-1: the Publish dialog's xeet preview, X's own counting, the intent link and the preview
// link that carries the post and its still poster in the `#` fragment.

const storybookURL = process.env.STORYBOOK_URL || 'http://127.0.0.1:6006';
const story = (id: string) =>
  `${storybookURL}/iframe.html?id=dialogs-publish--${id}&viewMode=story`;

// An image's bytes as base64, once it is drawn.
async function imageBytes(page: Page, name: string): Promise<string> {
  const shot = page.getByRole('img', { name, exact: true });
  await expect(shot).toBeVisible({ timeout: 30_000 });
  return shot.evaluate(async (img: HTMLImageElement) => {
    const bytes = new Uint8Array(await (await fetch(img.src)).arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  });
}

const previewPng = (page: Page) => imageBytes(page, 'The post as X will draw it');

// The red level at the top-left of a JPEG poster: the stories paint the frame number there.
const posterRed = (page: Page, poster: Uint8Array) =>
  page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const paint = new OffscreenCanvas(1, 1).getContext('2d')!;
    paint.drawImage(bitmap, -20, -20);
    return paint.getImageData(0, 0, 1, 1).data[0];
  }, Array.from(poster));

async function copiedLink(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Copy preview link' }).click();
  const record = page.getByTestId('record');
  await expect(record).toContainText('Copied https://clipper.example/post.html#1.');
  return ((await record.textContent()) ?? '').replace(/^Copied /, '');
}

test('draws the post with the playhead poster and redraws on edit and theme', async ({ page }) => {
  await page.goto(story('default'));
  const first = await previewPng(page);
  await expect(page.getByLabel('Characters left')).toHaveText('142');
  await page.getByRole('textbox', { name: 'Post' }).fill('Ship it clipper.dev');
  await expect(page.getByLabel('Characters left')).toHaveText(String(280 - 8 - 23));
  await expect.poll(() => previewPng(page)).not.toBe(first);
  const light = await previewPng(page);
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(() => previewPng(page)).not.toBe(light);
});

test('over the limit, nothing can be opened or copied', async ({ page }) => {
  await page.goto(story('over-limit'));
  await expect(page.getByRole('alert')).toContainText('over the 280 limit');
  await expect(page.getByRole('button', { name: 'Open in X' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Copy preview link' })).toBeDisabled();
});

test('Open in X prefills the composer with the exact text', async ({ page }) => {
  await page.goto(story('with-link'));
  await previewPng(page);
  await expect(page.getByText('Post with link $0.200')).toBeVisible(); // → bare domain is a link
  await page.getByRole('button', { name: 'Open in X' }).click();
  const opened = (await page.getByTestId('record').textContent())!.replace(/^Opened /, '');
  const url = new URL(opened);
  expect(url.origin + url.pathname).toBe('https://x.com/intent/post');
  expect(url.searchParams.get('text')).toBe('Auto zoom is live: clipper.dev/demo #clipper');
});

test('the preview link carries the post and poster the dialog draws', async ({ page }) => {
  await page.goto(story('default'));
  await previewPng(page);
  const link = await copiedLink(page);
  expect(link.length).toBeLessThanOrEqual(LINK_CAP);
  const post = decodeLink(new URL(link).hash);
  expect(post.text).toContain('🎬\n#buildinpublic');
  expect(post.media).toMatchObject({ kind: 'video', width: 1920, height: 1080, duration: 42 });
  expect(post.media?.poster.slice(0, 3)).toEqual(Uint8Array.from([0xff, 0xd8, 0xff])); // → JPEG
});

test('a poster too detailed for the link shrinks to fit instead of failing', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(story('noisy-poster'));
  await previewPng(page);
  const link = await copiedLink(page);
  expect(link.length).toBeLessThanOrEqual(LINK_CAP);
  const { media } = decodeLink(new URL(link).hash);
  expect(media?.poster.length).toBeGreaterThan(1_000); // → a real JPEG, not dropped
  expect(media).toMatchObject({ width: 3840, height: 2160 });
});

test('a field over the link limits says why and cannot be copied', async ({ page }) => {
  await page.goto(story('default'));
  await previewPng(page);
  await page.getByRole('textbox', { name: 'Alt text' }).fill('a'.repeat(1_001));
  await expect(page.getByText('Alt text is 1 over the 1,000 characters')).toBeVisible();
  await expect(page.getByText('No preview link: Alt text is over 1,000 characters.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy preview link' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Alt text' }).fill('a'.repeat(1_000));
  const link = await copiedLink(page);
  expect(decodeLink(new URL(link).hash).media?.alt).toBe('a'.repeat(1_000));
});

test('Copy waits for the poster of the frame picked, not the last one drawn', async ({ page }) => {
  await page.goto(story('slow-poster'));
  await previewPng(page);
  const before = decodeLink(new URL(await copiedLink(page)).hash).media!.poster;
  expect(await posterRed(page, before)).toBeLessThan(45); // → frame 150 of 1259
  await page.getByRole('slider').fill('1259');
  await expect(page.getByRole('button', { name: 'Copy preview link' })).toBeDisabled();
  // The modal covers the story's own controls, so the click goes to the button directly.
  await page
    .getByRole('button', { name: 'Release render', includeHidden: true })
    .dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Copy preview link' })).toBeEnabled();
  const after = decodeLink(new URL(await copiedLink(page)).hash).media!.poster;
  expect(await posterRed(page, after)).toBeGreaterThan(240); // → frame 1259
});

for (const [id, attachment] of [
  ['round-trip', 'Video'],
  ['round-trip', 'Still frame'],
  ['round-trip', 'None'],
  ['with-link', 'None'],
] as const)
  test(`the copied link draws the dialog's PNG byte for byte: ${id}, ${attachment}`, async ({
    page,
  }) => {
    await page.goto(story(id));
    await page.getByRole('radio', { name: attachment }).click();
    const light = await previewPng(page);
    await copiedLink(page);
    expect(await imageBytes(page, 'Drawn from the copied link, light')).toBe(light);
    await page.getByRole('radio', { name: 'Dark' }).click();
    await expect.poll(() => previewPng(page)).not.toBe(light);
    expect(await imageBytes(page, 'Drawn from the copied link, dark')).toBe(await previewPng(page));
  });
