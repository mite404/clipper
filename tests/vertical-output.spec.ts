import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { choose, expectChoice } from './choice';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('the 1080 × 1920 preset sets a vertical stage that Save, Copy frame and Export all use', async ({
  page,
}, info) => {
  test.setTimeout(180000);
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const status = page.locator('.app-footer [role="status"]');
  const resolution = page.getByRole('combobox', { name: 'Export resolution' });
  // A one-second project, so the render is quick.
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const project = JSON.parse(await readFile((await (await saved).path())!, 'utf8'));
  project.clips = project.clips.map((clip: { id: string }) => ({
    ...clip,
    start: clip.id === 's2' ? 15 : 0,
    duration: clip.id.startsWith('s') ? 15 : 30,
  }));
  await page.getByLabel('Open local project').setInputFiles({
    name: 'one-second.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(status).toContainText('Project reopened');

  await choose(resolution, 'vertical');
  await expectChoice(resolution, 'vertical');
  await expect(page.getByTestId('compose-monitor')).toHaveAttribute('data-aspect', 'vertical');
  const box = (await page.getByTestId('compose-monitor').boundingBox())!;
  expect(box.width / box.height).toBeCloseTo(9 / 16, 1);

  // Save keeps it, and so does opening what was saved.
  const again = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  const file = await readFile((await (await again).path())!, 'utf8');
  expect(JSON.parse(file).layout.aspect).toBe('vertical');
  await expect(status).toContainText('Portable project saved');
  await page.getByLabel('Open local project').setInputFiles({
    name: 'vertical.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(file),
  });
  await expect(status).toContainText('Project reopened');
  await expectChoice(resolution, 'vertical');

  await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
  await expect(status).toContainText('copied as 1080 × 1920 PNG');

  const rendered = page.waitForEvent('download', { timeout: 150000 });
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export video' });
  await expect(dialog).toContainText('1080 × 1920');
  await expect(dialog.locator('strong')).toHaveText('developer-walkthrough-vertical.mp4');
  await page.getByRole('button', { name: 'Render video', exact: true }).click();
  await page.getByRole('link', { name: 'Save video', exact: true }).click({ timeout: 150000 });
  const download = await rendered;
  const out = info.outputPath(download.suggestedFilename());
  await download.saveAs(out);
  await expect(status).toContainText('Video exported at 1080 × 1920');
  const probe = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', out], {
      encoding: 'utf8',
    }),
  );
  const video = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  expect([video.width, video.height]).toEqual([1080, 1920]);

  // Leaving the preset for a wide one drops the vertical stage again.
  await choose(resolution, '3840');
  await expectChoice(resolution, '3840');
  await expect(page.getByTestId('compose-monitor')).not.toHaveAttribute('data-aspect', /.+/);
});
