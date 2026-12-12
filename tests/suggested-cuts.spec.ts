import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { DEFAULT_TRACKS } from '../src/timeline-model';

type Saved = {
  version: number;
  media: { id: string; transcript?: unknown }[];
  tracks: unknown;
  clips: {
    id: string;
    assetId?: string;
    track: string;
    start: number;
    duration: number;
    offset?: number;
  }[];
};

const status = (page: Page) => page.locator('.app-footer [role="status"]');
const section = (page: Page) => page.getByRole('region', { name: 'Suggested cuts' });
const rows = (page: Page) => section(page).getByRole('listitem');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

async function save(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8')) as Saved;
}

// Reopens the demo with a transcript on its voice source: speech, a filler beside a silence
// (frames 36 to 117), more speech, and a second silence (frames 153 to 237).
async function withTranscript(page: Page, tweak?: (file: Saved) => void) {
  const file = await save(page);
  tweak?.(file);
  file.media.find((m) => m.id === 'voice')!.transcript = {
    model: 'whisper-tiny.en@794207f',
    segments: [
      { start: 0, end: 1, text: 'Hello there.' },
      { start: 1.2, end: 2, text: 'Um' },
      { start: 4, end: 5, text: 'Now the point.' },
      { start: 8, end: 9, text: 'Thanks.' },
    ],
  };
  await page.getByLabel('Open local project').setInputFiles({
    name: 'spoken.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
  await selectVoice(page);
}

// The Inspector offers the cuts with a voice clip selected, or with nothing but a source picked.
const selectVoice = (page: Page) => page.locator('[data-clip="a1"]').click();

const voiceFrames = async (page: Page) =>
  (await save(page)).clips.filter((c) => c.track === 'voice').reduce((n, c) => n + c.duration, 0);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
});

test('says to transcribe first, then lists the cuts with bands on the ruler', async ({ page }) => {
  await selectVoice(page);
  await expect(section(page)).toContainText('Transcribe a voice source');
  await expect(page.locator('.cut-band')).toHaveCount(0);
  await withTranscript(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText('Filler + Silence');
  await expect(rows(page).last()).toContainText('Silence');
  await expect(page.locator('.cut-band')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Apply all (2)' })).toBeVisible();
});

test('a press on the time seeks to the cut', async ({ page }) => {
  await withTranscript(page);
  await rows(page)
    .last()
    .getByRole('button', { name: /^Go to cut/ })
    .click();
  await expect(page.getByRole('slider', { name: 'Timeline playhead' })).toHaveValue('153');
});

test('Apply removes one cut from every track as one Undo, and the next cut moves up', async ({
  page,
}) => {
  await withTranscript(page);
  const before = await voiceFrames(page);
  await rows(page)
    .first()
    .getByRole('button', { name: /^Apply cut/ })
    .click();
  await expect(status(page)).toContainText('Removed 1 cut, 81 frames');
  await expect(rows(page)).toHaveCount(1);
  expect(await voiceFrames(page)).toBe(before - 81);
  // The music bed was cut too, so the tracks stay in sync.
  const file = await save(page);
  const end = (track: string) =>
    Math.max(...file.clips.filter((c) => c.track === track).map((c) => c.start + c.duration));
  expect(end('music')).toBe(before - 81);
  expect(end('screen')).toBe(before - 81);
  await undo(page).click();
  await expect(rows(page)).toHaveCount(2);
  expect(await voiceFrames(page)).toBe(before);
});

test('Apply all and the command menu each take every cut as one Undo', async ({ page }) => {
  await withTranscript(page);
  const before = await voiceFrames(page);
  await page.getByRole('button', { name: 'Apply all (2)' }).click();
  await expect(status(page)).toContainText('Removed 2 cuts, 165 frames');
  await expect(section(page)).toContainText('No fillers or silences found');
  expect(await voiceFrames(page)).toBe(before - 165);
  await undo(page).click();
  await expect(rows(page)).toHaveCount(2);

  await page.getByRole('button', { name: 'Search commands' }).click();
  await page.getByRole('combobox', { name: 'Search commands' }).fill('suggested');
  await page.getByRole('option', { name: 'Apply all suggested cuts' }).click();
  await expect(section(page)).toContainText('No fillers or silences found');
  expect(await voiceFrames(page)).toBe(before - 165);
  await undo(page).click();
  await expect(rows(page)).toHaveCount(2);
});

test('a locked track refuses the cut and changes nothing', async ({ page }) => {
  await withTranscript(page);
  await page.getByRole('button', { name: 'Lock Voiceover', exact: true }).click();
  const before = await voiceFrames(page);
  await page.getByRole('button', { name: 'Apply all (2)' }).click();
  await expect(status(page)).toContainText('is locked');
  await expect(rows(page)).toHaveCount(2);
  expect(await voiceFrames(page)).toBe(before);
});

test('a muted voice track offers nothing', async ({ page }) => {
  await withTranscript(page);
  await page.getByRole('button', { name: 'Mute Voiceover', exact: true }).click();
  await expect(section(page)).toContainText('Transcribe a voice source');
  await expect(page.locator('.cut-band')).toHaveCount(0);
});

test('an audible voice clip with no transcript blocks the cuts over it until it is muted', async ({
  page,
}) => {
  await withTranscript(page, (file) => {
    // A second registered voice track makes the file version 4.
    file.version = 4;
    file.tracks = [
      ...DEFAULT_TRACKS,
      { id: 'voice2', label: 'Voice 2', kind: 'audio', gain: 1, voice: true },
    ];
    file.clips.push({
      id: 'v2',
      assetId: 'music',
      track: 'voice2',
      start: 0,
      duration: 360,
      offset: 0,
    });
  });
  // Its speech is unknown, so none of the first voice's silences may be cut out from under it.
  await expect(section(page)).toContainText('No fillers or silences found');
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Mute Voice 2', exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
});

test('Apply cuts a mask the cut runs through and moves a later one up with its footage', async ({
  page,
}) => {
  const mask = (id: string, start: number, duration: number) => ({
    id,
    kind: 'solid',
    start,
    duration,
    x: 0.1,
    y: 0.1,
    width: 0.5,
    height: 0.5,
    opacity: 1,
  });
  await withTranscript(page, (file) => {
    Object.assign(file, {
      version: 6,
      tracks: DEFAULT_TRACKS,
      masks: [mask('through', 20, 120), mask('later', 150, 30)],
    });
  });
  await rows(page)
    .first()
    .getByRole('button', { name: /^Apply cut/ })
    .click();
  await expect(status(page)).toContainText('Removed 1 cut, 81 frames');
  // Frames 36 to 116 are gone: 16 frames before the cut and 23 after it stay covered.
  const masks = ((await save(page)) as Saved & { masks: ReturnType<typeof mask>[] }).masks;
  expect(masks.map((m) => [m.id, m.start, m.duration])).toEqual([
    ['through', 20, 39],
    ['later', 69, 30],
  ]);
});
