import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// CLIP-26: Cut to active speaker over the demo's stringout. Its two visual tracks are the angles,
// and with no links they pair by order with its two audio tracks: Screen recording with
// Voiceover, Talking head with Music. Voiceover is made to talk the first 6 s and Music the last 6.
const dir = mkdtempSync(path.join(tmpdir(), 'clip26u-'));
const tone = (name: string, talking: string) => {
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
    ...['-af', `volume='if(${talking},1,0)':eval=frame`, '-c:a', 'pcm_s16le', '-ac', '1', file],
  ]);
  return `data:audio/wav;base64,${readFileSync(file).toString('base64')}`;
};
const FIRST = tone('first.wav', 'lt(t,6)');
const LAST = tone('last.wav', 'gte(t,6)');

type Saved = {
  media: { id: string; data: string }[];
  tracks: { id: string; label: string; hidden?: true }[];
  clips: {
    id: string;
    assetId: string;
    track: string;
    start: number;
    duration: number;
    offset: number;
  }[];
};
const status = (page: Page) => page.locator('.app-footer [role="status"]');
const clip = (page: Page, id: string) => page.locator(`[data-clip="${id}"]`);
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Cut to active speaker' });

async function save(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8')) as Saved;
}

// Reopens the demo with the two talking tones, after `edit` changes its saved file.
async function open(page: Page, edit: (file: Saved) => void = () => {}) {
  await page.goto('/?agent-test');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const file = await save(page);
  file.media.find((m) => m.id === 'voice')!.data = FIRST;
  file.media.find((m) => m.id === 'music')!.data = LAST;
  edit(file);
  await page.getByLabel('Open local project').setInputFiles({
    name: 'stringout.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
}

// The result track's clips, in order, as [asset, start, duration, offset].
const cut = (file: Saved) => {
  const track = file.tracks.find((t) => t.label === 'Active speaker');
  return file.clips
    .filter((c) => c.track === track?.id)
    .sort((a, b) => a.start - b.start)
    .map((c) => [c.assetId, c.start, c.duration, c.offset]);
};

test('cuts the stringout to whoever talks as one Undo, with the pairing the dialog sets', async ({
  page,
}) => {
  await open(page);
  const before = await save(page);
  await clip(page, 's1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Cut to active speaker' }).click();
  const box = dialog(page);
  await expect(box.getByRole('combobox', { name: 'Screen recording' })).toHaveValue('voice');
  await expect(box.getByRole('combobox', { name: 'Talking head' })).toHaveValue('music');
  await box.getByRole('button', { name: 'Cut' }).click();
  await expect(box).toBeHidden();
  await expect(status(page)).toContainText('Cut to active speaker: 2 shots');

  const after = await save(page);
  expect(cut(after)).toEqual([
    ['landscape', 0, 180, 0],
    ['portrait', 180, 180, 180],
  ]);
  // The new track sits above every visual track; the angles are hidden, the audio untouched.
  const visual = after.tracks.filter(
    (t) => ['screen', 'camera'].includes(t.id) || t.label === 'Active speaker',
  );
  expect(visual.map((t) => [t.label, t.hidden ?? false])).toEqual([
    ['Screen recording', true],
    ['Talking head', true],
    ['Active speaker', false],
  ]);
  const audio = (file: Saved) => file.clips.filter((c) => ['voice', 'music'].includes(c.track));
  expect(audio(after)).toEqual(audio(before));

  await page.keyboard.press('ControlOrMeta+z');
  const undone = await save(page);
  expect(undone.tracks).toEqual(before.tracks);
  expect(undone.clips).toEqual(before.clips);

  // Swapped in the dialog, the camera opens and the screen's second clip takes the end.
  await clip(page, 's1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Cut to active speaker' }).click();
  await box.getByRole('combobox', { name: 'Screen recording' }).selectOption('music');
  await box.getByRole('combobox', { name: 'Talking head' }).selectOption('voice');
  await box.getByRole('button', { name: 'Cut' }).click();
  expect(cut(await save(page))).toEqual([
    ['portrait', 0, 180, 0],
    ['landscape', 180, 180, 210],
  ]);
});

const AUDIO = [
  { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
  { id: 'music', label: 'Music', kind: 'audio', gain: 0.22 },
];
const VISUAL = [
  { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
  { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
];
// Hides a layer behind the modal, as an agent or a stale handler could while the dialog is open.
const hideBehind = (page: Page, label: string) =>
  page.locator(`button[aria-label="Hide ${label}"]`).evaluate((b: HTMLElement) => b.click());
const openDialog = async (page: Page) => {
  await clip(page, 's1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Cut to active speaker' }).click();
  return dialog(page);
};

test('checks the timeline again at Cut and never cuts from a stale pairing', async ({ page }) => {
  // Three angles: hiding one behind the dialog leaves two, so Cut asks for a review instead.
  await open(page, (file) => {
    Object.assign(file, { version: 4 });
    file.tracks = [
      ...VISUAL,
      { id: 'screen-2', label: 'Screen 2', kind: 'visual', role: 'screen' },
      ...AUDIO,
    ];
    file.clips.push({
      id: 'x1',
      assetId: 'landscape',
      track: 'screen-2',
      start: 0,
      duration: 360,
      offset: 0,
    });
  });
  const before = await save(page);
  const box = await openDialog(page);
  await expect(box.getByRole('combobox')).toHaveCount(3);
  await hideBehind(page, 'Talking head');
  await box.getByRole('button', { name: 'Cut' }).click();
  await expect(box).toBeVisible();
  await expect(box.getByRole('combobox', { name: 'Talking head' })).toHaveCount(0);
  await expect(box.getByRole('combobox', { name: 'Screen recording' })).toHaveValue('voice');
  await expect(box.getByRole('combobox', { name: 'Screen 2' })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(box).toContainText('The timeline changed');
  // Nothing was cut, and the layer hidden behind the dialog stays hidden.
  await box.getByRole('button', { name: 'Cancel' }).click();
  const held = await save(page);
  expect(held.clips).toEqual(before.clips);
  expect(held.tracks.map((t) => [t.id, t.hidden ?? false])).toEqual([
    ['screen', false],
    ['camera', true],
    ['screen-2', false],
    ['voice', false],
    ['music', false],
  ]);
  // Reviewed, Cut cuts the two angles left and hides them; Talking head is still hidden.
  await openDialog(page);
  await box.getByRole('button', { name: 'Cut' }).click();
  await expect(box).toBeHidden();
  const after = await save(page);
  expect(after.tracks.filter((t) => t.hidden).map((t) => t.id)).toEqual([
    'screen',
    'camera',
    'screen-2',
  ]);

  // The reviewer's repro: two angles, one hidden behind the dialog, refuses with the reason.
  await open(page);
  const two = await save(page);
  await openDialog(page);
  await hideBehind(page, 'Talking head');
  await box.getByRole('button', { name: 'Cut' }).click();
  await expect(status(page)).toContainText('needs two camera angles with clips');
  await expect(box).toBeHidden();
  const refused = await save(page);
  expect(refused.clips).toEqual(two.clips);
  expect(refused.tracks.find((t) => t.id === 'camera')?.hidden).toBe(true);

  // Opening another project closes the dialog.
  await openDialog(page);
  await page.getByLabel('Open local project').setInputFiles({
    name: 'other.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(two)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await expect(box).toBeHidden();
});

test('shows No speaker for an angle without a pair, exactly what the planner gets', async ({
  page,
}) => {
  // One lav, linked to the camera only: the screen has no speaker.
  await open(page, (file) => {
    Object.assign(file, { version: 5, muted: [], solo: [], locked: [], selectedTracks: [] });
    file.tracks = [...VISUAL, AUDIO[0]];
    file.clips = file.clips.filter((c) => c.track !== 'music');
    for (const c of file.clips)
      if (c.id === 'c1' || c.id === 'a1') Object.assign(c, { linkId: 'lav' });
  });
  const box = await openDialog(page);
  const screen = box.getByRole('combobox', { name: 'Screen recording' });
  await expect(screen).toHaveValue('');
  await expect(screen.locator('option:checked')).toHaveText('No speaker');
  await expect(box.getByRole('combobox', { name: 'Talking head' })).toHaveValue('voice');
  await box.getByRole('button', { name: 'Cut' }).click();
  expect(cut(await save(page))).toEqual([['portrait', 0, 360, 0]]);
});

test('refuses from the command menu with fewer than two angles', async ({ page }) => {
  await open(page, (file) => {
    file.clips = file.clips.filter((c) => c.id !== 'c1');
  });
  await page.getByRole('button', { name: 'Search commands' }).click();
  await page.getByRole('combobox', { name: 'Search commands' }).fill('active speaker');
  await page.getByRole('option', { name: 'Cut to active speaker' }).click();
  await expect(status(page)).toContainText('needs two camera angles with clips');
  await expect(dialog(page)).toBeHidden();
});
