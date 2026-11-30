import { test, expect, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cursorFixture } from '../src/cursor.fixture';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

// Stage points in 1920 × 1080 output pixels: inside the screen mask, inside the camera mask, and
// the backdrop corner. Side by side puts the screen left and the camera right.
const POINTS: [number, number][] = [
  [600, 540],
  [1500, 540],
  [20, 20],
];

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

const clipOn = (page: Page, track: string, seconds = 0) =>
  page
    .getByTestId(`track-${track}`)
    .getByRole('button', { name: new RegExp(`at ${seconds.toFixed(1)} seconds`) });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const status = (page: Page) => page.locator('.app-footer [role="status"]');

async function toggle(page: Page, clip: Locator, item: 'Hide clip' | 'Show clip') {
  await clip.click({ button: 'right' });
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function savedProject(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8'));
}

async function reopen(page: Page, file: unknown) {
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'hide.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
}

// Copy frame at `frame`, decoding the clipboard PNG's pixels at POINTS.
async function copiedAt(page: Page, frame: number) {
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill(String(frame));
  // Clear the clipboard so an earlier copy's status and image can't stand in for this one.
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await page.getByRole('button', { name: 'Copy frame', exact: true }).click();
  await expect(status(page)).toContainText(`Frame ${frame} copied`);
  await expect
    .poll(() => page.evaluate(async () => (await navigator.clipboard.read())[0]?.types))
    .toContain('image/png');
  return page.evaluate(async (points) => {
    const [item] = await navigator.clipboard.read();
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    return points.map(([x, y]) => [...context.getImageData(x, y, 1, 1).data.slice(0, 3)]);
  }, POINTS);
}

const close = (a: number[], b: number[], tolerance: number) =>
  a.every((value, i) => Math.abs(value - b[i]) <= tolerance);

test('a hidden clip keeps its dimmed place, saves, reopens, undoes, and respects locks', async ({
  page,
}) => {
  test.setTimeout(120000);
  await openEditor(page);
  const playhead = page.getByRole('slider', { name: 'Timeline playhead' });
  const end = await playhead.getAttribute('max');
  const s2 = clipOn(page, 'screen', 6);

  await toggle(page, s2, 'Hide clip');
  await expect(s2).toHaveAccessibleName(/, hidden$/);
  await expect(s2).toHaveAttribute('data-hidden', 'true');
  expect(await s2.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(1);
  expect(await s2.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('dashed');
  // The last screen clip hidden: the timeline keeps its length and its two screen clips.
  await expect(playhead).toHaveAttribute('max', end!);
  await expect(
    page.getByTestId('track-screen').getByRole('button', { name: /seconds/ }),
  ).toHaveCount(2);

  // One undo step brings it back.
  await undo(page).click();
  await expect(s2).not.toHaveAccessibleName(/hidden/);

  // The keyboard opens the same menu: Shift+F10 on the focused clip.
  await s2.focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Hide clip', exact: true }).press('Enter');
  await expect(s2).toHaveAccessibleName(/, hidden$/);

  // Only the hidden clip carries the field; the shown ones save as they always did.
  const file = await savedProject(page);
  const saved = file.clips as { id: string; hidden?: boolean }[];
  expect(saved.find((c) => c.id === 's2')!.hidden).toBe(true);
  expect(saved.filter((c) => 'hidden' in c).map((c) => c.id)).toEqual(['s2']);

  await reopen(page, file);
  await expect(status(page)).toContainText('Project reopened');
  await expect(s2).toHaveAccessibleName(/, hidden$/);
  await toggle(page, s2, 'Show clip');
  await expect(s2).not.toHaveAccessibleName(/hidden/);

  // A locked lane offers the item disabled, and nothing changes.
  await page.getByRole('button', { name: 'Lock Screen recording', exact: true }).click();
  await s2.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Hide clip', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(s2).not.toHaveAccessibleName(/hidden/);

  // Only `true` is a hidden clip; anything else is a malformed file.
  saved.find((c) => c.id === 's2')!.hidden = false;
  await reopen(page, file);
  await expect(status(page)).toContainText('Could not open project.');
  await expect(status(page)).toContainText('hidden must be true');
});

test('preview, Copy frame and the decoded export leave hidden clips out alike', async ({
  page,
}, info) => {
  test.setTimeout(300000);
  await openEditor(page);
  // Frame 270 sits in the second screen clip, under the full-length camera.
  const shown = await copiedAt(page, 270);
  const screen = clipOn(page, 'screen', 6);
  await toggle(page, screen, 'Hide clip');
  await toggle(page, clipOn(page, 'camera'), 'Hide clip');
  await toggle(page, clipOn(page, 'music'), 'Hide clip');

  // Preview: the hidden screen and camera clips mount no video at that frame.
  await page.getByRole('slider', { name: 'Timeline playhead' }).fill('270');
  await expect(page.getByTestId('screen-content').locator('video')).toHaveCount(0);
  await expect(page.getByTestId('camera-content').locator('video')).toHaveCount(0);

  // Copy frame: both masks fall back to what lies under them, the backdrop stays.
  const hidden = await copiedAt(page, 270);
  expect(close(hidden[0], shown[0], 6)).toBe(false);
  expect(close(hidden[1], shown[1], 6)).toBe(false);
  expect(close(hidden[2], shown[2], 6)).toBe(true);

  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  await page.getByRole('button', { name: 'Render video', exact: true }).click();
  await expect(status(page)).toContainText('Video exported', { timeout: 240000 });
  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Save video', exact: true }).click();
  const download = await downloaded;
  const file = info.outputPath(download.suggestedFilename());
  await download.saveAs(file);

  // The hidden last clips keep the timeline's 12 s.
  const seconds = Number(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      file,
    ]).toString(),
  );
  expect(seconds).toBeGreaterThan(11.9);
  expect(seconds).toBeLessThan(12.2);

  // The decoded frame at 9 s matches the copied one at the same points.
  const rgb = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-ss', '9', '-i', file, '-frames:v', '1', '-s', '1920x1080'].concat([
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-',
    ]),
    { maxBuffer: 16 * 1024 * 1024 },
  );
  for (const [i, [x, y]] of POINTS.entries()) {
    const at = (y * 1920 + x) * 3;
    expect(close([rgb[at], rgb[at + 1], rgb[at + 2]], hidden[i], 12)).toBe(true);
  }

  // Audio: the hidden Music clip is absent, so the mix is the voice alone.
  const pcm = (args: string[]) =>
    execFileSync(
      'ffmpeg',
      ['-v', 'error', ...args, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'],
      {
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  const audio = pcm(['-i', file]);
  const reference = pcm([
    '-i',
    'public/media/voice.wav',
    '-af',
    'atrim=start=0:end=12,asetpts=PTS-STARTPTS,pan=stereo|c0=c0|c1=c0',
  ]);
  let squaredError = 0,
    referenceEnergy = 0;
  for (let i = 0; i + 4 <= Math.min(audio.length, reference.length); i += 4) {
    const expected = reference.readFloatLE(i);
    squaredError += (audio.readFloatLE(i) - expected) ** 2;
    referenceEnergy += expected ** 2;
  }
  console.log(`hidden music export audio error ${Math.sqrt(squaredError / referenceEnergy)}`);
  expect(Math.sqrt(squaredError / referenceEnergy)).toBeLessThan(0.12);
});

test('an open clip menu keeps editor shortcuts off the selection behind it', async ({ page }) => {
  await openEditor(page);
  const clips = page.locator('.timeline-clip');
  const count = await clips.count();
  await clipOn(page, 'camera').click();
  // The menu opens on another clip by keyboard; Delete inside it must not delete the selection.
  await clipOn(page, 'music').focus();
  await page.keyboard.press('Shift+F10');
  const item = page.getByRole('menuitem', { name: 'Hide clip', exact: true });
  await expect(item).toBeVisible();
  for (const key of ['Delete', 'Backspace']) await page.keyboard.press(key);
  await expect(clips).toHaveCount(count);
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
  await expect(clips).toHaveCount(count);
  await expect(clipOn(page, 'camera')).toHaveAttribute('aria-pressed', 'true');
});

test('the assistant transcript leaves out what hidden clips would say', async ({ page }) => {
  await openEditor(page);
  // One music use split at 3 s: the first piece hidden, the second shown, each with its words.
  const file = await savedProject(page);
  type SavedClip = {
    id: string;
    track: string;
    assetId: string;
    start: number;
    offset: number;
    duration: number;
    hidden?: true;
  };
  const clips = file.clips as SavedClip[];
  const music = clips.find((c) => c.track === 'music')!;
  const at = music.offset / 30; // → source seconds where the use begins
  file.media.find((m: { id: string }) => m.id === music.assetId).transcript = {
    model: 'synthetic',
    segments: [
      { start: at + 1, end: at + 2, text: 'hidden words' },
      { start: at + 5, end: at + 6, text: 'shown words' },
    ],
  };
  clips.splice(
    clips.indexOf(music),
    1,
    { ...music, duration: 90, hidden: true },
    {
      ...music,
      id: `${music.id}-b`,
      start: music.start + 90,
      offset: music.offset + 90,
      duration: music.duration - 90,
    },
  );
  await reopen(page, file);
  await expect(status(page)).toContainText('Project reopened');

  // A mocked model asks for the transcript once, then answers.
  const bodies: string[] = [];
  const replies = [
    {
      tool_calls: [
        { id: '1', type: 'function', function: { name: 'transcript', arguments: '{}' } },
      ],
    },
    { content: 'Read it.' },
  ];
  await page.route('https://openrouter.ai/api/v1/auth/key', (route) =>
    route.fulfill({ json: { data: { label: 'clipper' } } }),
  );
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    bodies.push(route.request().postData() ?? '');
    const message = { role: 'assistant', content: null, ...replies[bodies.length - 1] };
    await route.fulfill({ json: { choices: [{ message }] } });
  });
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await page.getByLabel('OpenRouter key').fill('sk-test');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByLabel('Send transcript text with this request').check();
  await page.getByRole('textbox', { name: 'Request' }).fill('What is said?');
  await page.getByRole('textbox', { name: 'Request' }).press('Enter');
  await expect(page.getByText('Read it.')).toBeVisible();
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toContain('shown words');
  expect(bodies[1]).not.toContain('hidden words');
});

test('a clip hidden while the model thinks is gone from the transcript it then reads', async ({
  page,
}) => {
  await openEditor(page);
  const file = await savedProject(page);
  const music = (file.clips as { track: string; assetId: string; offset: number }[]).find(
    (c) => c.track === 'music',
  )!;
  const at = music.offset / 30; // → source seconds where the use begins
  file.media.find((m: { id: string }) => m.id === music.assetId).transcript = {
    model: 'synthetic',
    segments: [{ start: at + 1, end: at + 2, text: 'music words' }],
  };
  await reopen(page, file);
  await expect(status(page)).toContainText('Project reopened');

  // The model's transcript call waits until Music's only use is hidden after the request was sent.
  const bodies: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const replies = [
    {
      tool_calls: [
        { id: '1', type: 'function', function: { name: 'transcript', arguments: '{}' } },
      ],
    },
    { content: 'Read it.' },
  ];
  await page.route('https://openrouter.ai/api/v1/auth/key', (route) =>
    route.fulfill({ json: { data: { label: 'clipper' } } }),
  );
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    bodies.push(route.request().postData() ?? '');
    if (bodies.length === 1) await held;
    const message = { role: 'assistant', content: null, ...replies[bodies.length - 1] };
    await route.fulfill({ json: { choices: [{ message }] } });
  });
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await page.getByLabel('OpenRouter key').fill('sk-test');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByLabel('Send transcript text with this request').check();
  await page.getByRole('textbox', { name: 'Request' }).fill('What is said?');
  await page.getByRole('textbox', { name: 'Request' }).press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  await toggle(page, clipOn(page, 'music'), 'Hide clip');
  release();
  await expect(page.getByText('Read it.')).toBeVisible();
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toContain('"role":"tool"');
  expect(bodies[1]).not.toContain('music words');
});

test('opening another project cancels a held request, so it never reads the new transcript', async ({
  page,
}) => {
  await openEditor(page);
  const file = await savedProject(page);
  const music = (file.clips as { track: string; assetId: string; offset: number }[]).find(
    (c) => c.track === 'music',
  )!;
  const at = music.offset / 30; // → source seconds where the use begins
  // Project B also drops the second screen clip, so its opening shows on the timeline.
  const withWords = (text: string, screenClips: number) => {
    const project = structuredClone(file);
    project.clips = project.clips.filter((c: { id: string }) => screenClips > 1 || c.id !== 's2');
    project.media.find((m: { id: string }) => m.id === music.assetId).transcript = {
      model: 'synthetic',
      segments: [{ start: at + 1, end: at + 2, text }],
    };
    return {
      name: 'p.clipper.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    };
  };
  const screens = page.getByTestId('track-screen').getByRole('button', { name: /seconds/ });
  const open = async (text: string, screenClips: number) => {
    await page.getByLabel('Open local project').setInputFiles(withWords(text, screenClips));
    await expect(screens).toHaveCount(screenClips);
  };
  await open('only in project a', 2);

  // Project A's request waits at the model until project B is open.
  const bodies: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('https://openrouter.ai/api/v1/auth/key', (route) =>
    route.fulfill({ json: { data: { label: 'clipper' } } }),
  );
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    bodies.push(route.request().postData() ?? '');
    await held;
    const call = { id: '1', type: 'function', function: { name: 'transcript', arguments: '{}' } };
    const message = { role: 'assistant', content: null, tool_calls: [call] };
    await route.fulfill({ json: { choices: [{ message }] } }).catch(() => {});
  });
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await page.getByLabel('OpenRouter key').fill('sk-test');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByLabel('Send transcript text with this request').check();
  await page.getByRole('textbox', { name: 'Request' }).fill('What is said?');
  await page.getByRole('textbox', { name: 'Request' }).press('Enter');
  await expect.poll(() => bodies.length).toBe(1);
  await open('ONLY IN PROJECT B', 1);
  release();
  // Give a leaking request time to call the transcript tool and send its result back.
  await page.waitForTimeout(1000);
  expect(bodies.join('')).not.toContain('ONLY IN PROJECT B');
  expect(bodies).toHaveLength(1);
  await expect(page.getByText('Request cancelled: another project was opened.')).toBeVisible();
});

test("stopping a request between an act's steps drops the steps not yet taken", async ({
  page,
}) => {
  await openEditor(page);
  const ref = 'A conversation at 0.0 seconds';
  const bodies: string[] = [];
  await page.route('https://openrouter.ai/api/v1/auth/key', (route) =>
    route.fulfill({ json: { data: { label: 'clipper' } } }),
  );
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    bodies.push(route.request().postData() ?? '');
    const steps = [
      { ref, action: 'split', args: [8] },
      { ref, action: 'split', args: [4] },
    ];
    const call = {
      id: '1',
      type: 'function',
      function: { name: 'act', arguments: JSON.stringify({ steps }) },
    };
    await route.fulfill({
      json: { choices: [{ message: { role: 'assistant', tool_calls: [call] } }] },
    });
  });
  // The person presses Stop the moment the first step lands, while the bridge awaits the second.
  await page.evaluate(() => {
    const stop = new MutationObserver(() => {
      if (!document.querySelector('[aria-label="A conversation at 8.0 seconds"]')) return;
      stop.disconnect();
      document.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!.click();
    });
    stop.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await page.getByLabel('OpenRouter key').fill('sk-test');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('textbox', { name: 'Request' }).fill('Cut it twice.');
  await page.getByRole('textbox', { name: 'Request' }).press('Enter');
  await expect(page.getByRole('button', { name: 'A conversation at 8.0 seconds' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole('button', { name: 'A conversation at 4.0 seconds' })).toHaveCount(0);
  expect(bodies).toHaveLength(1);
});

test('a stopped assistant act never refuses a direct bridge batch that runs before it', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  const ref = 'A conversation at 0.0 seconds';
  await page.route('https://openrouter.ai/api/v1/auth/key', (route) =>
    route.fulfill({ json: { data: { label: 'clipper' } } }),
  );
  await page.route('https://openrouter.ai/api/v1/chat/completions', async (route) => {
    const steps = [{ ref, action: 'split', args: [2] }];
    const call = {
      id: '1',
      type: 'function',
      function: { name: 'act', arguments: JSON.stringify({ steps }) },
    };
    await route.fulfill({
      json: { choices: [{ message: { role: 'assistant', tool_calls: [call] } }] },
    });
  });
  // When the assistant enqueues its act, a direct batch goes ahead of it in the bridge's queue,
  // then the person presses Stop before either runs.
  await page.evaluate((target) => {
    type Bridge = { act: (input: unknown) => Promise<unknown> };
    const w = window as unknown as { clipperAgent: Bridge; direct?: unknown; assistant?: unknown };
    const bridge = w.clipperAgent;
    const act = bridge.act;
    bridge.act = (input) => {
      bridge.act = act;
      const steps = [
        { ref: target, action: 'split', args: [8] },
        { ref: target, action: 'split', args: [4] },
      ];
      void act({ steps }).then((result) => (w.direct = result));
      const queued = act(input);
      void queued.then((result) => (w.assistant = result));
      document.querySelector<HTMLButtonElement>('button[aria-label="Stop"]')!.click();
      return queued;
    };
  }, ref);
  await page.getByRole('button', { name: 'Assistant', exact: true }).click();
  await page.getByLabel('OpenRouter key').fill('sk-test');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('textbox', { name: 'Request' }).fill('Cut it.');
  await page.getByRole('textbox', { name: 'Request' }).press('Enter');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { direct?: unknown }).direct))
    .toMatchObject({ ok: true });
  for (const at of ['4.0', '8.0'])
    await expect(
      page.getByRole('button', { name: `A conversation at ${at} seconds` }),
    ).toBeVisible();
  await expect(page.getByRole('button', { name: 'A conversation at 2.0 seconds' })).toHaveCount(0);
  // The stopped assistant's own act ran after the direct batch and was refused at its first step.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { assistant?: unknown }).assistant))
    .toMatchObject({ ok: false, error: { step: 0 } });
});

// The fixture ends at 34.4 s; attaching refuses data more than 10% off the 14 s demo recording.
const sidecar = {
  ...cursorFixture,
  samples: cursorFixture.samples.map((s, i, all) =>
    i === all.length - 1 ? { ...s, timeMs: 14000 } : s,
  ),
};

test('a composition drop reaches the shown screen under a hidden upper screen clip', async ({
  page,
}) => {
  await openEditor(page);
  const project = await savedProject(page);
  // A second screen track plays A conversation over the first screen cut, hidden.
  project.version = 4;
  project.tracks = [
    { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen' },
    { id: 'screen-2', label: 'Screen 2 · Masked', kind: 'visual', role: 'screen' },
    { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
    { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
    { id: 'music', label: 'Music', kind: 'audio', gain: 0.22 },
  ];
  project.clips.push({
    id: 'o1',
    assetId: 'portrait',
    track: 'screen-2',
    start: 0,
    duration: 180,
    offset: 0,
    hidden: true,
  });
  await reopen(page, project);
  await expect(status(page)).toContainText('Project reopened');
  const box = (await page.getByTestId('screen-mask').boundingBox())!;
  const data = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], 'flower.cursor.json', { type: 'application/json' }));
    return transfer;
  }, JSON.stringify(sidecar));
  for (const type of ['dragenter', 'dragover', 'drop'])
    await page.locator('.compose-frame').dispatchEvent(type, {
      dataTransfer: data,
      clientX: box.x + box.width / 2,
      clientY: box.y + box.height / 2,
    });
  await expect(status(page)).toContainText('Cursor attached to Flower study');
  const saved = await savedProject(page);
  const cursorOf = (id: string) => saved.media.find((m: { id: string }) => m.id === id)?.cursor;
  expect(cursorOf('landscape')).toBeDefined();
  expect(cursorOf('portrait')).toBeUndefined();
});
