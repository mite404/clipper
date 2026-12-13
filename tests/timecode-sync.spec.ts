import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, utimesSync } from 'node:fs';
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

test('editor keys do nothing behind the open dialog', async ({ page }) => {
  await open(page);
  await pick(page, ['s1']);
  await syncItem(page).click();
  await expect(dialog(page).getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('c');
  await expect(page.getByRole('button', { name: 'Razor tool', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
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

// Imports two one-second WAVs from disk, ref.wav at 01:00:00 and other.wav two seconds later, one
// after the other at the playhead, then picks both with ref.wav as the reference.
function shortWav(file: string, seconds: number) {
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=8000'],
    ...['-c:a', 'pcm_s16le', '-ac', '1', '-write_bext', '1'],
    ...['-metadata', `time_reference=${seconds * 8000}`, file],
  ]);
}

test('a source relinked while the dialog is open makes the plan stale, and Move is refused', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const ref = path.join(dir, 'ref.wav');
  const other = path.join(dir, 'other.wav');
  shortWav(ref, 3600);
  shortWav(other, 3602);
  // The demo's voice clip would sit where other.wav belongs.
  await clip(page, 'a1').click();
  await page.keyboard.press('Delete');
  await expect(clip(page, 'a1')).toHaveCount(0);
  const importMedia = page.getByLabel('Import local media');
  await importMedia.setInputFiles([ref, other]);
  await expect(page.getByTestId('media-status')).toHaveText('6 assets ready', { timeout: 30000 });
  const insert = page.getByRole('button', { name: 'Insert source at playhead' });
  await page.getByRole('button', { name: 'Select ref.wav' }).click();
  await insert.click();
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('30');
  await page.getByRole('button', { name: 'Select other.wav' }).click();
  await insert.click();
  const named = (name: string) => page.getByRole('button', { name: new RegExp(`^${name} at`) });
  const before = await starts(page);
  await named('ref.wav').click();
  await named('other.wav').click({ modifiers: ['Shift'] });
  await named('ref.wav').click({ button: 'right' });
  await syncItem(page).click();
  const box = dialog(page);
  await expect(box.getByRole('button', { name: 'Move 1 clip' })).toBeEnabled();
  // other.wav is replaced by a file with ref.wav's timecode, as a relink does.
  shortWav(other, 3600);
  const later = new Date(Date.now() + 60_000);
  utimesSync(other, later, later);
  await importMedia.setInputFiles(other);
  await expect(status(page)).toContainText('Relinked other.wav');
  await expect(box).toContainText('The timeline changed');
  await expect(box.getByRole('button', { name: 'Move 1 clip' })).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(await starts(page)).toEqual(before);
});

test('a read that finishes after the timeline changed plans against the old clips, so Move is refused', async ({
  page,
}) => {
  // Holds every blob: fetch from the moment a spec asks, so the timecode read can be paused.
  await page.addInitScript(() => {
    const held: (() => void)[] = [];
    const real = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const [input] = args;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (Reflect.get(window, '__hold') && url.startsWith('blob:'))
        await new Promise<void>((resolve) => held.push(resolve));
      return real(...args);
    };
    Reflect.set(window, '__release', () => {
      Reflect.set(window, '__hold', false);
      held.splice(0).forEach((resolve) => resolve());
    });
  });
  await open(page);
  await pick(page);
  await page.evaluate(() => Reflect.set(window, '__hold', true));
  await syncItem(page).click();
  await expect(status(page)).toContainText('Reading timecode');
  await page.evaluate(async () => {
    const agent = Reflect.get(window, 'clipperAgent');
    const shot = agent.snapshot() as { ref: string; label?: string; offPage?: boolean }[];
    const target = shot.find((c) => c.label?.startsWith('Flower study at 0.0') && !c.offPage)!;
    await agent.act({ steps: [{ ref: target.ref, action: 'split', args: [3] }] });
  });
  await page.evaluate(() => Reflect.get(window, '__release')());
  await expect(dialog(page)).toContainText('The timeline changed');
  await expect(dialog(page).getByRole('button', { name: 'Move 1 clip' })).toBeDisabled();
});

// Sync with audio waveforms: the voice source is 40 s of irregular tone bursts with no timecode,
// and the music source is the same audio from 3 s in, so music belongs 90 frames after the voice
// clip. The voice clip runs 30 s, so the two share 27 s of audio; music starts out at 150.
const bursts = (name: string, from: number) => {
  const file = path.join(dir, name);
  const tone = '0.8*sin(2*PI*440*t)*gt(sin(7.3*t)*sin(3.1*t+1)*sin(1.7*t+2),0.15)';
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${tone}':s=8000:d=40`],
    ...['-ss', String(from), '-c:a', 'pcm_s16le', '-ac', '1', file],
  ]);
  return `data:audio/wav;base64,${readFileSync(file).toString('base64')}`;
};
const BURSTS = bursts('bursts.wav', 0);
const LATER = bursts('later.wav', 3);
const SILENT = (() => {
  const file = path.join(dir, 'silent.wav');
  execFileSync('ffmpeg', [
    ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '37'],
    ...['-c:a', 'pcm_s16le', file],
  ]);
  return `data:audio/wav;base64,${readFileSync(file).toString('base64')}`;
})();
const audioItem = (page: Page) => page.getByRole('menuitem', { name: 'Sync with audio waveforms' });
const audioDialog = (page: Page) => page.getByRole('dialog', { name: 'Sync with audio waveforms' });

async function openAudio(page: Page, music = LATER) {
  await page.goto('/?agent-test');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const file = await save(page);
  file.media.find((m) => m.id === 'voice')!.data = BURSTS;
  file.media.find((m) => m.id === 'music')!.data = music;
  Object.assign(
    file.clips.find((c) => c.id === 'a1')!,
    { duration: 900 },
  );
  Object.assign(
    file.clips.find((c) => c.id === 'a2')!,
    { start: 150 },
  );
  await page.getByLabel('Open local project').setInputFiles({
    name: 'bursts.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
}

test('audio sync asks first, then moves the second clip by its offset as one Undo', async ({
  page,
}) => {
  await openAudio(page);
  await clip(page, 'a1').click();
  await clip(page, 'a1').click({ button: 'right' });
  await expect(audioItem(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await pick(page, ['a2']);
  await audioItem(page).click();
  const box = audioDialog(page);
  await expect(box.getByRole('list', { name: 'Clips that move' })).toContainText('2.00 s earlier');
  await expect(box.getByRole('button', { name: 'Move 1 clip' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
  await expect(status(page)).toContainText('Synced 1 clip by audio');
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 90 });
  await undo(page).click();
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 150 });
  await expect(undo(page)).toBeDisabled();
});

test('audio sync with no match moves nothing and says why', async ({ page }) => {
  await openAudio(page, SILENT);
  await pick(page, ['a2']);
  await audioItem(page).click();
  const box = audioDialog(page);
  await expect(box).toContainText('Nothing can be moved');
  await expect(box.getByRole('list', { name: 'Clips that stay' })).toContainText('has no audio');
  await expect(box.getByRole('button', { name: /^Move/ })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 150 });
});

test('Cancel while the audio is matched stops the worker and moves nothing', async ({ page }) => {
  // A sync worker that never answers, so the plan is still running when Cancel is pressed.
  await page.addInitScript(() => {
    const Real = window.Worker;
    Object.assign(window, { stoppedSyncs: 0 });
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes('sync.worker')) return;
        this.postMessage = () => {};
        const stop = this.terminate.bind(this);
        this.terminate = () => {
          Reflect.set(window, 'stoppedSyncs', Reflect.get(window, 'stoppedSyncs') + 1);
          stop();
        };
      }
    };
  });
  await openAudio(page);
  await pick(page, ['a2']);
  await audioItem(page).click();
  const box = audioDialog(page);
  await expect(box).toContainText('Matching audio');
  await expect(box.getByRole('button', { name: /^Move/ })).toHaveCount(0);
  await box.getByRole('button', { name: 'Cancel' }).click();
  await expect(box).toBeHidden();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'stoppedSyncs'))).toBe(1);
  expect(await starts(page)).toMatchObject({ a1: 0, a2: 150 });
  await expect(undo(page)).toBeDisabled();
});
