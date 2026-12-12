import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// UI-11: the Inspector shows the properties of what is selected and nothing that belongs to
// another kind of selection. Each state lists what it must show; every other control the
// Inspector can offer must be absent. A control is named by its aria-label, a section by its
// region or group name, and "Mirror camera" by its text.
const LAYOUT = [
  'Composition layout',
  'Composition: swap sides',
  'Corner radius',
  'stage padding',
  'screen share percent',
  'pip size percent',
  'Background style',
  'Background colour',
  'Panel shadow',
];
const SCREEN = [
  'screen horizontal crop',
  'screen vertical crop',
  'screen mask x',
  'screen mask y',
  'screen mask width',
  'screen mask height',
];
const CAMERA = [
  'camera horizontal crop',
  'camera vertical crop',
  'camera mask x',
  'camera mask y',
  'camera mask width',
  'camera mask height',
  'Mirror camera',
  'Camera radius',
];
const MASKS = ['Masks'];
const ADD_ZOOM = ['Zoom creation', 'Add zoom'];
const BACKGROUND_PICK = ['Background image', 'Choose background image'];
const BACKGROUND_SWAP = ['Background image', 'Replace background image'];
const STILL = ['Still image clip', 'Selected still duration seconds'];
const ZOOM = [
  'Zoom level',
  'Zoom start seconds',
  'Zoom duration seconds',
  'Zoom focus X',
  'Zoom focus Y',
  'Ramp in frames',
  'Ramp out frames',
  'Zoom ramp curve',
  'Camera follow',
  'Instant zoom',
];
const SIZE = ['Clip size', 'Clip fit', 'Clip scale', 'Clip scale percent'];
const GAIN = ['Clip gain', 'Clip gain dB'];
const CURSOR = ['Source cursor data', 'Attach cursor sidecar'];
const CUTS = ['Suggested cuts'];
const CHAPTER = ['Chapters', 'Chapter title'];
const EVERYTHING = new Set([
  ...LAYOUT,
  ...SCREEN,
  ...CAMERA,
  ...MASKS,
  ...ADD_ZOOM,
  ...BACKGROUND_PICK,
  ...BACKGROUND_SWAP,
  ...STILL,
  ...ZOOM,
  ...SIZE,
  ...GAIN,
  ...CURSOR,
  ...CUTS,
  ...CHAPTER,
]);

// What each selection keeps. Composition, stage and backdrop stay with the screen and camera
// clips and with nothing selected; the crop, mask and camera rows split by the track's role.
const KEEPS = {
  'a screen clip': [
    ...SIZE,
    ...CURSOR,
    ...LAYOUT,
    ...SCREEN,
    ...MASKS,
    ...ADD_ZOOM,
    ...BACKGROUND_PICK,
  ],
  'a camera clip': [...SIZE, ...LAYOUT, ...CAMERA, ...BACKGROUND_PICK],
  'a voice clip': [...GAIN, ...CUTS],
  'a music clip': [...GAIN],
  'a zoom': [...ZOOM],
  'a chapter': [...CHAPTER],
  'a caption': [],
  'a background image clip': [...SIZE, ...STILL, ...BACKGROUND_SWAP],
  // CLIP-11b: a source picked in the library, with no clip selected, keeps its cursor data.
  'a source picked in the library': [
    ...CURSOR,
    ...LAYOUT,
    ...SCREEN,
    ...CAMERA,
    ...MASKS,
    ...ADD_ZOOM,
    ...BACKGROUND_PICK,
    ...CUTS,
  ],
} as const;

type State = keyof typeof KEEPS;
type Saved = {
  version: number;
  captions?: { items: { id: string }[] };
  chapters?: { frame: number; title: string }[];
  tracks?: object[];
  clips: { id: string; track: string }[];
  media: { id: string; transcript?: unknown }[];
};

const status = (page: Page) => page.locator('.app-footer [role="status"]');

async function open(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function save(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8')) as Saved;
}

async function reopen(page: Page, file: object) {
  await page.getByLabel('Open local project').setInputFiles({
    name: 'edited.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(status(page)).toContainText('Project reopened');
}

// The demo with a transcript on its voice source, captioned.
async function withCaptions(page: Page) {
  const file = await save(page);
  file.media.find((m) => m.id === 'voice')!.transcript = {
    model: 'whisper-tiny.en@794207f',
    segments: [{ start: 1, end: 4, text: 'Welcome to the walkthrough of the editor.' }],
  };
  await reopen(page, file);
  await page.getByRole('button', { name: 'Create captions', exact: true }).click();
}

// A small picture, to choose as the background.
async function picture(page: Page) {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    canvas.getContext('2d')!.fillRect(0, 0, 32, 36);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    return await new Promise<string>((done) => {
      const reader = new FileReader();
      reader.onload = () => done((reader.result as string).split(',')[1]);
      reader.readAsDataURL(blob);
    });
  });
  return Buffer.from(base64, 'base64');
}

async function select(page: Page, state: State) {
  const clip = (id: string) => page.locator(`[data-clip="${id}"]`).click();
  if (state === 'a screen clip') return clip('s1');
  if (state === 'a camera clip') return clip('c1');
  if (state === 'a voice clip') return clip('a1');
  if (state === 'a music clip') return clip('a2');
  if (state === 'a zoom')
    return page.getByRole('button', { name: 'Add zoom', exact: true }).first().click();
  if (state === 'a chapter') {
    await page.getByRole('slider', { name: 'Timeline playhead' }).fill('61');
    await page.keyboard.press('m');
    return page.locator('.chapter-flag').first().click();
  }
  if (state === 'a caption') {
    await withCaptions(page);
    return page
      .getByRole('button', { name: /^Select caption: / })
      .first()
      .click();
  }
  if (state === 'a background image clip') {
    await page.getByLabel('Choose background image', { exact: true }).setInputFiles({
      name: 'wall.png',
      mimeType: 'image/png',
      buffer: await picture(page),
    });
    return page.locator('[data-testid^="track-background-"]').getByRole('button').first().click();
  }
  return page.getByRole('button', { name: /^Select Flower study/ }).click();
}

// Everything the Inspector offers right now, by name.
const offered = (page: Page) =>
  page.evaluate(() => {
    const pane = document.getElementById('inspector-pane')!;
    const names = new Set<string>();
    for (const el of pane.querySelectorAll('[aria-label]'))
      names.add(el.getAttribute('aria-label')!);
    if ([...pane.querySelectorAll('label')].some((l) => l.textContent?.includes('Mirror camera')))
      names.add('Mirror camera');
    return [...names];
  });

async function expectKeeps(page: Page, keeps: readonly string[]) {
  await expect
    .poll(async () => {
      const names = await offered(page);
      return {
        missing: keeps.filter((name) => !names.includes(name)),
        stray: names.filter((name) => EVERYTHING.has(name) && !keeps.includes(name)),
      };
    })
    .toEqual({ missing: [], stray: [] });
}

for (const state of Object.keys(KEEPS) as State[])
  test(`the Inspector shows only what belongs to ${state}`, async ({ page }) => {
    await open(page);
    await select(page, state);
    await expectKeeps(page, KEEPS[state]);
  });

// A track is told by its role or kind, never by its id: the same demo with every track renamed
// shows the same controls.
for (const [state, id] of [
  ['a screen clip', 's1'],
  ['a camera clip', 'c1'],
  ['a voice clip', 'a1'],
  ['a music clip', 'a2'],
] as const)
  test(`${state} on a renamed track keeps what belongs to its role`, async ({ page }) => {
    await open(page);
    const file = await save(page);
    // The saved demo implies the four default tracks; spell them out under other ids.
    file.version = 6;
    file.tracks = [
      { id: 'my-screen', label: 'Mine', kind: 'visual', role: 'screen' },
      { id: 'my-camera', label: 'Mine too', kind: 'visual', role: 'camera' },
      { id: 'my-voice', label: 'Narration', kind: 'audio', gain: 1, voice: true },
      { id: 'my-music', label: 'Bed', kind: 'audio', gain: 0.3 },
    ];
    for (const clip of file.clips) clip.track = `my-${clip.track}`;
    await reopen(page, file);
    await page.locator(`[data-clip="${id}"]`).click();
    await expectKeeps(page, KEEPS[state]);
  });

// A caption's ID is only unique among captions, so a file may hold a caption named like a clip.
// Selecting the caption must show the caption, not the clip that shares its ID.
test('a caption with a clip ID is told from the clip', async ({ page }) => {
  await open(page);
  const file = await save(page);
  file.media.find((m) => m.id === 'voice')!.transcript = {
    model: 'whisper-tiny.en@794207f',
    segments: [{ start: 1, end: 4, text: 'Welcome to the walkthrough of the editor.' }],
  };
  await reopen(page, file);
  await page.getByRole('button', { name: 'Create captions', exact: true }).click();
  const colliding = await save(page);
  colliding.captions!.items[0].id = 's1'; // the demo screen clip's ID
  await reopen(page, colliding);
  await page.locator('[data-clip="c1"]').click();
  await page.getByRole('button', { name: /^Select caption: / }).click();
  await expectKeeps(page, KEEPS['a caption']);
  await page.locator('[data-clip="s1"]').click();
  await expectKeeps(page, KEEPS['a screen clip']);
});

// A chapter is selected as `chapter-<frame>`, and a clip may carry that ID. The chapter flag must
// select the chapter alone: its Inspector, and Delete removing only it.
async function withCollidingChapter(page: Page) {
  await open(page);
  const file = await save(page);
  for (const clip of file.clips) if (clip.id === 's1') clip.id = 'chapter-61';
  file.chapters = [{ frame: 61, title: 'Intro' }];
  await reopen(page, file);
  await page.locator('.chapter-flag').click();
}

test('a chapter with a clip ID is told from the clip', async ({ page }) => {
  await withCollidingChapter(page);
  await expectKeeps(page, KEEPS['a chapter']);
  await page.locator('[data-clip="chapter-61"]').click();
  await expectKeeps(page, KEEPS['a screen clip']);
});

test('Delete on a chapter with a clip ID removes the chapter and keeps the clip', async ({
  page,
}) => {
  await withCollidingChapter(page);
  await page.keyboard.press('Delete');
  const after = await save(page);
  expect(after.chapters ?? []).toEqual([]);
  expect(after.clips.map((c) => c.id)).toContain('chapter-61');
});
