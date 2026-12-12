import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// CLIP-26: pick clips, right-click one, Sync with timecode. The voice and music sources are made
// here as 12 s WAVs with Broadcast Wave time references 2 s apart, so music belongs 60 frames
// after the voice clip it is synced against. The screen clip's source has no timecode.
const dir = mkdtempSync(path.join(tmpdir(), 'clip26-'));
const wav = (name: string, seconds: number) => {
  const file = path.join(dir, name);
  execFileSync('ffmpeg', [
    ...[
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=12:sample_rate=8000',
    ],
    ...['-c:a', 'pcm_s16le', '-ac', '1', '-write_bext', '1'],
    ...['-metadata', `time_reference=${seconds * 8000}`, file],
  ]);
  return `data:audio/wav;base64,${readFileSync(file).toString('base64')}`;
};
const VOICE = wav('voice.wav', 3600);
const MUSIC = wav('music.wav', 3602);

type Saved = {
  media: { id: string; name: string; data: string }[];
  clips: { id: string; start: number; duration: number }[];
};
const status = (page: Page) => page.locator('.app-footer [role="status"]');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const clip = (page: Page, id: string) => page.locator(`[data-clip="${id}"]`);
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Sync with timecode' });

async function save(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8')) as Saved;
}
const starts = async (page: Page) =>
  Object.fromEntries((await save(page)).clips.map((c) => [c.id, c.start]));

// Reopens the demo with music 90 frames late: its voice clip is at 0, its music at 150.
async function open(page: Page) {
  await page.goto('/?agent-test');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const file = await save(page);
  file.media.find((m) => m.id === 'voice')!.data = VOICE;
  file.media.find((m) => m.id === 'music')!.data = MUSIC;
  file.clips.find((c) => c.id === 'a2')!.start = 150;
  await page.getByLabel('Open local project').setInputFiles({
    name: 'synced.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
}

// Picks the voice clip, then the music and screen clips beside it, and right-clicks the voice clip.
async function pick(page: Page, ids = ['a2', 's1']) {
  await clip(page, 'a1').click();
  for (const id of ids) await clip(page, id).click({ modifiers: ['Shift'] });
  await clip(page, 'a1').click({ button: 'right' });
}
const syncItem = (page: Page) => page.getByRole('menuitem', { name: 'Sync with timecode' });

test('the menu item needs two picked clips, with the clicked one among them', async ({ page }) => {
  await open(page);
  await clip(page, 'a1').click();
  await clip(page, 'a1').click({ button: 'right' });
  await expect(syncItem(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await clip(page, 'a2').click({ modifiers: ['Shift'] });
  await expect(clip(page, 'a2')).toHaveAttribute('aria-pressed', 'true');
  await clip(page, 'a1').click({ button: 'right' });
  await expect(syncItem(page)).toBeEnabled();
  await page.keyboard.press('Escape');
  // A plain click starts the picks over.
  await clip(page, 's1').click();
  await expect(clip(page, 'a2')).toHaveAttribute('aria-pressed', 'false');
});

test('Shift+Enter on a focused clip picks it, as Shift-click does', async ({ page }) => {
  await open(page);
  await clip(page, 'a1').click();
  await clip(page, 'a2').focus();
  await page.keyboard.press('Shift+Enter');
  await expect(clip(page, 'a2')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Shift+Enter');
  await expect(clip(page, 'a2')).toHaveAttribute('aria-pressed', 'false');
});

test('the dialog lists the move and what stays, Cancel changes nothing, Enter is one Undo', async ({
  page,
}) => {
  await open(page);
  await pick(page);
  await syncItem(page).click();
  const box = dialog(page);
  await expect(box).toBeVisible();
  await expect(box.getByRole('list', { name: 'Clips that move' })).toContainText('3.00 s earlier');
  await expect(box.getByRole('list', { name: 'Clips that stay' })).toContainText('has no timecode');
  await expect(box.getByRole('button', { name: 'Move 1 clip' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 150 });
  await expect(undo(page)).toBeDisabled();

  await pick(page);
  await syncItem(page).click();
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
  await expect(status(page)).toContainText('Synced 1 clip by timecode');
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 60, s1: 0 });
  await undo(page).click();
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 150 });
});

test('with nothing to move the dialog only closes, and says why', async ({ page }) => {
  await open(page);
  await pick(page, ['s1']);
  await syncItem(page).click();
  const box = dialog(page);
  await expect(box).toContainText('Nothing can be moved');
  await expect(box.getByRole('button', { name: /^Move/ })).toHaveCount(0);
  await expect(box.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
});

test('a plan made before the timeline changed is refused, and nothing moves', async ({ page }) => {
  await open(page);
  await pick(page);
  await syncItem(page).click();
  await expect(dialog(page)).toBeVisible();
  // The timeline changes behind the open dialog.
  const split = await page.evaluate(async () => {
    const agent = Reflect.get(window, 'clipperAgent');
    const shot = agent.snapshot() as { ref: string; label?: string; offPage?: boolean }[];
    const target = shot.find((c) => c.label?.startsWith('Flower study at 0.0') && !c.offPage)!;
    return (await agent.act({ steps: [{ ref: target.ref, action: 'split', args: [3] }] })).ok;
  });
  expect(split).toBe(true);
  await expect(dialog(page)).toContainText('The timeline changed');
  await expect(dialog(page).getByRole('button', { name: 'Move 1 clip' })).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 150 });
});
