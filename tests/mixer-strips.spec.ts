import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

type Spy = {
  nodes: { node: GainNode }[];
  pans: StereoPannerNode[];
};

// Records every GainNode and StereoPannerNode the page makes, so a test can read what the
// preview's and the scrub pool's audio paths really hold, pan included.
async function spyOnAudio(page: Page) {
  await page.addInitScript(() => {
    const spy: Spy = { nodes: [], pans: [] };
    Object.assign(window, { audioSpy: spy });
    const Gain = window.GainNode;
    window.GainNode = class extends Gain {
      constructor(context: BaseAudioContext, options?: GainOptions) {
        super(context, options);
        spy.nodes.push({ node: this });
      }
    };
    const Panner = window.StereoPannerNode;
    window.StereoPannerNode = class extends Panner {
      constructor(context: BaseAudioContext, options?: StereoPannerOptions) {
        super(context, options);
        spy.pans.push(this);
      }
    };
    // The scrub slice pool and the track buses build their nodes with factories, not constructors.
    // oxlint-disable-next-line typescript/unbound-method -- the spy holds the original to wrap it, calling it with the receiver
    const createGain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function () {
      const node = createGain.call(this);
      spy.nodes.push({ node });
      return node;
    };
    // oxlint-disable-next-line typescript/unbound-method -- the spy holds the original to wrap it, calling it with the receiver
    const createStereoPanner = AudioContext.prototype.createStereoPanner;
    AudioContext.prototype.createStereoPanner = function () {
      const node = createStereoPanner.call(this);
      spy.pans.push(node);
      return node;
    };
  });
}

const pans = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { audioSpy: Spy }).audioSpy.pans.map((node) => node.pan.value),
  );
const carrying = (values: number[], wanted: number) =>
  values.filter((value) => Math.abs(value - wanted) < 1e-3).length;

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function savedProject(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8'));
}

const mixerToggle = (page: Page) => page.getByRole('button', { name: 'Audio mixer', exact: true });
const lit = (page: Page, strip: string) =>
  page
    .getByTestId(strip)
    .locator('.strip-meter i')
    .evaluateAll((leds) => leds.filter((led) => getComputedStyle(led).opacity === '1').length);

test('strips run in timeline order with names, the master pinned at the far right', async ({
  page,
}) => {
  await openEditor(page);
  // The timeline's own lane order, to compare against: voice above music.
  const voiceLane = (await page.getByTestId('track-voice').boundingBox())!;
  const musicLane = (await page.getByTestId('track-music').boundingBox())!;
  expect(voiceLane.y).toBeLessThan(musicLane.y);

  await mixerToggle(page).click();
  const strips = await Promise.all(
    ['mixer-voice', 'mixer-music', 'mixer-master'].map(
      async (id) => (await page.getByTestId(id).boundingBox())!,
    ),
  );
  // Left to right exactly as top to bottom, the master strip after the last track strip.
  expect(strips[0].x).toBeLessThan(strips[1].x);
  expect(strips[1].x).toBeLessThan(strips[2].x);
  await expect(page.getByTestId('mixer-voice').locator('.strip-name')).toHaveText('Voiceover');
  await expect(page.getByTestId('mixer-music').locator('.strip-name')).toHaveText('Music');
  await expect(page.getByTestId('mixer-master').locator('.strip-name')).toHaveText('Master');
  // A track strip carries pan, the lane toggles, meter and fader...
  await expect(page.getByRole('slider', { name: 'Voiceover pan' })).toBeVisible();
  await expect(
    page.getByTestId('mixer-voice').getByRole('button', { name: 'Mute Voiceover' }),
  ).toBeVisible();
  // ...the master strip carries only its fader and meter: no pan, no solo/mute.
  await expect(page.getByTestId('mixer-master').getByRole('button')).toHaveCount(0);
  await expect(page.getByTestId('mixer-master').getByRole('slider')).toHaveCount(1);
  await expect(page.getByRole('slider', { name: 'Master fader' })).toBeVisible();
});

test('pan drives preview and scrub, and export pans by the same law', async ({ page }, info) => {
  test.setTimeout(240000);
  await spyOnAudio(page);
  await openEditor(page);
  await mixerToggle(page).click();
  const panSlider = page.getByRole('slider', { name: 'Music pan' });
  await expect(panSlider).toHaveAttribute('aria-valuetext', 'C');
  await panSlider.focus();
  await panSlider.press('End');
  await expect(panSlider).toHaveAttribute('aria-valuetext', 'R100');

  // Preview parity: the music track's bus panner sits hard right, the voice's at centre.
  await expect.poll(async () => carrying(await pans(page), 1)).toBeGreaterThan(0);

  // Scrub parity: a ruler scrub pools one more node sounding at the same pan.
  await mixerToggle(page).click();
  const before = await pans(page);
  const box = (await page.locator('input[aria-label="Timeline playhead"]').boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height / 2);
  await expect.poll(async () => carrying(await pans(page), 1)).toBe(carrying(before, 1) + 1);

  // Export parity: music hard right, voice centre, both at their track gains.
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  await page.getByRole('button', { name: 'Render video', exact: true }).click();
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Video exported', {
    timeout: 180000,
  });
  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Save video', exact: true }).click();
  const download = await downloaded;
  const file = info.outputPath(download.suggestedFilename());
  await download.saveAs(file);
  const pcm = (args: string[]) =>
    execFileSync(
      'ffmpeg',
      ['-v', 'error', ...args, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'],
      {
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  const audio = pcm(['-i', file]);
  let energy = 0;
  for (let i = 0; i + 4 <= audio.length; i += 4) energy += audio.readFloatLE(i) ** 2;
  expect(Math.sqrt(energy / (audio.length / 4))).toBeGreaterThan(0.001);
  // The reference is the 12 s demo mix as the law describes it: the mono voice duplicated at full
  // gain (a centred panner is no panner), the mono music at 0.22 in the right channel only
  // (pan 1: cos(π/2) = 0 left, sin(π/2) = 1 right).
  const reference = pcm([
    '-i',
    'public/media/voice.wav',
    '-i',
    'public/media/music.wav',
    '-filter_complex',
    '[0:a]atrim=start=0:end=12,asetpts=PTS-STARTPTS,volume=1,pan=stereo|c0=c0|c1=c0[v];' +
      '[1:a]atrim=start=0:end=12,asetpts=PTS-STARTPTS,volume=0.22,pan=stereo|c0=0*c0|c1=c0[m];' +
      '[v][m]amix=inputs=2:normalize=0:duration=longest',
  ]);
  let squaredError = 0,
    referenceEnergy = 0;
  for (let i = 0; i + 4 <= Math.min(audio.length, reference.length); i += 4) {
    const expected = reference.readFloatLE(i);
    squaredError += (audio.readFloatLE(i) - expected) ** 2;
    referenceEnergy += expected ** 2;
  }
  console.log(`pan export audio error ${Math.sqrt(squaredError / referenceEnergy)}`);
  expect(Math.sqrt(squaredError / referenceEnergy)).toBeLessThan(0.12);
});

test('one master value across the transport, the toolbar and the strip, outside undo', async ({
  page,
}) => {
  await openEditor(page);
  // An undoable step the master surfaces must not join: a zoom at the playhead.
  await page.getByRole('button', { name: 'Add zoom at playhead' }).click();
  const transportSlider = page.getByRole('slider', { name: 'Master gain' });
  const toolbarSlider = page.getByRole('slider', { name: 'Master output gain' });
  await expect(toolbarSlider).toHaveAttribute('aria-valuetext', '0 dB');
  await transportSlider.focus();
  for (let i = 0; i < 4; i++) await transportSlider.press('ArrowUp');
  await expect(transportSlider).toHaveAttribute('aria-valuetext', '2 dB');
  await expect(toolbarSlider).toHaveAttribute('aria-valuetext', '2 dB');

  // In the mixer view the toolbar surface hands over to the master strip's fader.
  await mixerToggle(page).click();
  await expect(toolbarSlider).toHaveCount(0);
  const stripFader = page.getByRole('slider', { name: 'Master fader' });
  await expect(stripFader).toHaveAttribute('aria-valuetext', '2 dB');
  await stripFader.focus();
  await stripFader.press('ArrowDown');
  await expect(stripFader).toHaveAttribute('aria-valuetext', '1.5 dB');
  await expect(transportSlider).toHaveAttribute('aria-valuetext', '1.5 dB');

  // Undo takes the zoom, not the fader's gain.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(stripFader).toHaveAttribute('aria-valuetext', '1.5 dB');
  // Back in the timeline view the toolbar surface returns, in sync.
  await mixerToggle(page).click();
  await expect(toolbarSlider).toHaveAttribute('aria-valuetext', '1.5 dB');
});

test('strip meters light with playback and respect the lane toggles', async ({ page }) => {
  await openEditor(page);
  await mixerToggle(page).click();
  expect(await lit(page, 'mixer-voice')).toBe(0);
  expect(await lit(page, 'mixer-master')).toBe(0);

  await page.getByRole('button', { name: 'Play composition', exact: true }).click();
  await expect(page.getByTestId('transport-state')).toHaveText('Playing · 1×');
  await expect.poll(async () => lit(page, 'mixer-voice')).toBeGreaterThan(0);
  await expect.poll(async () => lit(page, 'mixer-music')).toBeGreaterThan(0);
  await expect.poll(async () => lit(page, 'mixer-master')).toBeGreaterThan(0);

  // The meter shows what is heard: muting the lane silences its tap, the mix plays on.
  await page.getByTestId('mixer-voice').getByRole('button', { name: 'Mute Voiceover' }).click();
  await expect.poll(async () => lit(page, 'mixer-voice'), { timeout: 9000 }).toBe(0);
  expect(await lit(page, 'mixer-music')).toBeGreaterThan(0);
  await page.getByTestId('mixer-voice').getByRole('button', { name: 'Unmute Voiceover' }).click();
  await expect.poll(async () => lit(page, 'mixer-voice')).toBeGreaterThan(0);

  // Pausing reads silence once the five-second hold lapses, like the transport meter.
  await page.getByRole('button', { name: 'Pause playback', exact: true }).click();
  await expect(page.getByTestId('transport-state')).toHaveText('Paused');
  await expect.poll(async () => lit(page, 'mixer-voice'), { timeout: 9000 }).toBe(0);
  await expect.poll(async () => lit(page, 'mixer-master'), { timeout: 9000 }).toBe(0);
});

test('pan saves with the project and reopens; untouched projects carry no pan', async ({
  page,
}) => {
  test.setTimeout(120000);
  await spyOnAudio(page);
  await openEditor(page);
  // A project pan never touched saves as version 2 without a registry at all, byte-identical to
  // before pan existed.
  let file = await savedProject(page);
  expect(file.version).toBe(2);
  expect(file.tracks).toBeUndefined();

  await mixerToggle(page).click();
  const panSlider = page.getByRole('slider', { name: 'Music pan' });
  await panSlider.focus();
  await panSlider.press('End');
  await expect(panSlider).toHaveAttribute('aria-valuetext', 'R100');
  file = await savedProject(page);
  expect(file.version).toBe(4);
  const registry = file.tracks as { id: string; pan?: number }[];
  expect(registry.find((track) => track.id === 'music')!.pan).toBe(1);
  // Centre stays omitted, so the lane never panned saves exactly as it did before.
  expect(registry.find((track) => track.id === 'voice')).not.toHaveProperty('pan');

  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'pan.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await mixerToggle(page).click();
  await expect(page.getByRole('slider', { name: 'Music pan' })).toHaveAttribute(
    'aria-valuetext',
    'R100',
  );
  await expect(page.getByRole('slider', { name: 'Voiceover pan' })).toHaveAttribute(
    'aria-valuetext',
    'C',
  );
  // The reopened pan drives the preview path again.
  await expect.poll(async () => carrying(await pans(page), 1)).toBeGreaterThan(0);
});

// Reopens the demo with sixteen more audio lanes, 18 in all: a pan writes the version 4 registry
// the extra lanes go into. Leaves the mixer open with the reopen toast gone.
async function openManyTracks(page: Page) {
  await openEditor(page);
  await mixerToggle(page).click();
  const panSlider = page.getByRole('slider', { name: 'Music pan' });
  await panSlider.focus();
  await panSlider.press('End');
  const file = await savedProject(page);
  for (let i = 0; i < 16; i++)
    file.tracks.push({ id: `x${i}`, label: `Extra ${i}`, kind: 'audio', gain: 1 });
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'many-tracks.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await mixerToggle(page).click();
  // The reopen toast sits over the bottom-right strips until it times out; hit test after it.
  const toasts = page.getByRole('region', { name: 'Notifications' }).locator('.toast');
  await expect(toasts).toHaveCount(1);
  await expect(toasts).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByTestId('mixer').locator('.strip')).toHaveCount(19);
}

// The strip under a control's centre, so an overlap fails even when the control is in the box.
const stripAt = async (page: Page, slider: string) => {
  const box = (await page.getByRole('slider', { name: slider, exact: true }).boundingBox())!;
  return page.evaluate(
    ([x, y]) =>
      document.elementFromPoint(x, y)?.closest('[data-testid]')?.getAttribute('data-testid'),
    [box.x + box.width / 2, box.y + box.height / 2],
  );
};

test('the master strip stays pinned at the right edge while many track strips scroll', async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openManyTracks(page);
  const mixer = page.getByTestId('mixer');
  const strips = mixer.locator('.mixer-strips');
  const { scrollWidth, clientWidth } = await strips.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
  expect(scrollWidth).toBeGreaterThan(clientWidth);
  for (const at of [0, (scrollWidth - clientWidth) / 2, scrollWidth]) {
    await strips.evaluate((el, left) => (el.scrollLeft = left), at);
    const area = (await mixer.boundingBox())!;
    const master = (await page.getByTestId('mixer-master').boundingBox())!;
    const track = (await page.getByTestId('mixer-x15').boundingBox())!;
    expect(master.x).toBeGreaterThanOrEqual(area.x);
    expect(master.x + master.width).toBeLessThanOrEqual(area.x + area.width + 0.5);
    expect(await stripAt(page, 'Master fader')).toBe('mixer-master');
    // Master spans the track strips' height; it may run past them only by their scrollbar.
    expect(master.y).toBeCloseTo(track.y, 0);
    expect(master.y + master.height).toBeGreaterThanOrEqual(track.y + track.height - 0.5);
  }
  // Scrolled to the end, the last track strip sits clear of the pinned master.
  const last = (await page.getByTestId('mixer-x15').boundingBox())!;
  expect(last.x + last.width).toBeLessThanOrEqual(
    (await page.getByTestId('mixer-master').boundingBox())!.x,
  );
  expect(await stripAt(page, 'Extra 15 gain')).toBe('mixer-x15');
});

for (const width of [1280, 640, 390])
  test(`Tab and Shift+Tab reach every lane's controls uncovered at ${width}px`, async ({
    page,
  }) => {
    test.setTimeout(180000);
    await page.setViewportSize({ width, height: 800 });
    await openManyTracks(page);
    // Every focused control inside the mixer must sit in the viewport and be the element at its
    // own centre: nothing, the master strip included, may cover it.
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el?.closest('[data-testid="mixer"]')) return null;
        const box = el.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        return {
          name: el.getAttribute('aria-label') ?? el.textContent,
          inView: box.left >= 0 && box.right <= innerWidth,
          uncovered: !!hit && (hit === el || el.contains(hit) || hit.contains(el)),
        };
      });
    const visit = async (key: 'Tab' | 'Shift+Tab', start: string) => {
      await page.getByRole('slider', { name: start, exact: true }).focus();
      const seen: string[] = [];
      for (let state = await focused(); state; state = await focused()) {
        expect(state, `${key} to ${state.name}`).toMatchObject({ inView: true, uncovered: true });
        seen.push(String(state.name));
        await page.keyboard.press(key);
      }
      return seen;
    };
    const forward = await visit('Tab', 'Voiceover pan');
    expect(forward).toContain('Extra 15 gain');
    expect(forward.at(-1)).toBe('Master fader');
    const backward = await visit('Shift+Tab', 'Master fader');
    expect(backward).toContain('Extra 7 pan');
    expect(backward.at(-1)).toBe('Voiceover pan');
  });

test('a pointer drag at the viewport edge, and keys after it, never scroll the strips', async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 640, height: 800 });
  await openManyTracks(page);
  const strips = page.getByTestId('mixer').locator('.mixer-strips');
  const pan = page.getByRole('slider', { name: 'Extra 8 pan', exact: true });
  // Park the centred pan thumb 6 px inside the track viewport's right edge, focus elsewhere first.
  await page.getByRole('slider', { name: 'Master fader', exact: true }).focus();
  const edge = (await strips.boundingBox())!;
  let box = (await pan.boundingBox())!;
  await strips.evaluate(
    (el, by) => (el.scrollLeft += by),
    box.x + box.width / 2 - (edge.x + edge.width - 6),
  );
  box = (await pan.boundingBox())!;
  const before = await strips.evaluate((el) => el.scrollLeft);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const scrollLeft = () => strips.evaluate((el) => el.scrollLeft);
  // Shift pressed mid-drag must not scroll the thumb away from the pointer either.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(x + 3, y);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(pan).toBeFocused();
  expect(await scrollLeft()).toBe(before);
  // Three pixels on a 64 px track move the pan a little, not to the hard right.
  expect(await pan.getAttribute('aria-valuetext')).toMatch(/^R([1-9]|[1-3]\d)$/);
  // Keys after the click leave the strips where they are (Space twice: play, then pause).
  for (const key of ['Escape', 'Shift', 'Control', 'Space', 'Space']) {
    await page.keyboard.press(key);
    expect(await scrollLeft(), key).toBe(before);
  }
});

// CLIP-53.
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

test('Alt+click centres a pan in one step, and a drag snaps to centre near it', async ({
  page,
}) => {
  await openEditor(page);
  await mixerToggle(page).click();
  const pan = page.getByRole('slider', { name: 'Music pan' });
  await pan.focus();
  await pan.press('End');
  await expect(pan).toHaveAttribute('aria-valuetext', 'R100');
  const box = (await pan.boundingBox())!;
  await pan.click({ modifiers: ['Alt'], position: { x: box.width * 0.9, y: box.height / 2 } });
  await expect(pan).toHaveAttribute('aria-valuetext', 'C');
  await undo(page).click();
  await expect(pan).toHaveAttribute('aria-valuetext', 'R100');

  // A sweep from hard right to hard left passes through centre without stopping just off it.
  const y = box.y + box.height / 2;
  const seen = new Set<string>();
  await page.mouse.move(box.x + box.width - 1, y);
  await page.mouse.down();
  for (let x = box.x + box.width - 1; x >= box.x; x--) {
    await page.mouse.move(x, y);
    seen.add((await pan.getAttribute('aria-valuetext'))!);
  }
  await page.mouse.up();
  expect([...seen]).toEqual(expect.arrayContaining(['R15', 'C', 'L15']));
  for (const near of ['R5', 'R10', 'L5', 'L10']) expect(seen.has(near), near).toBe(false);
});

test('Alt+click resets a track or master fader to 0 dB, one step, refused when locked', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Lock Music' }).first().click();
  await mixerToggle(page).click();
  const near = async (fader: ReturnType<Page['getByRole']>) => {
    const box = (await fader.boundingBox())!;
    return { x: box.width / 2, y: box.height * 0.1 };
  };
  const voice = page.getByRole('slider', { name: 'Voiceover gain' });
  await voice.focus();
  await voice.press('End');
  await expect(voice).toHaveAttribute('aria-valuetext', '12.0 dB');
  await voice.click({ modifiers: ['Alt'], position: await near(voice) });
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '12.0 dB');

  const master = page.getByRole('slider', { name: 'Master fader' });
  await master.focus();
  await master.press('Home');
  await expect(master).toHaveAttribute('aria-valuetext', '-24 dB');
  await master.click({ modifiers: ['Alt'], position: await near(master) });
  await expect(master).toHaveAttribute('aria-valuetext', '0 dB');

  const music = page.getByRole('slider', { name: 'Music gain' });
  const locked = (await music.getAttribute('aria-valuetext'))!;
  await music.click({ modifiers: ['Alt'], position: await near(music), force: true });
  await expect(music).toHaveAttribute('aria-valuetext', locked);
});

test('Alt+click resets the transport and toolbar master gain to 0 dB, outside undo', async ({
  page,
}) => {
  await openEditor(page);
  // An undoable step the reset must not join or take: a zoom at the playhead.
  await page.getByRole('button', { name: 'Add zoom at playhead' }).click();
  for (const name of ['Master gain', 'Master output gain']) {
    const slider = page.getByRole('slider', { name });
    await slider.focus();
    await slider.press('Home');
    await expect(slider).toHaveAttribute('aria-valuetext', '-24 dB');
    // Near the low end, so a plain click there would land far from 0 dB.
    const box = (await slider.boundingBox())!;
    await slider.click({ modifiers: ['Alt'], position: { x: box.width * 0.1, y: box.height / 2 } });
    await expect(slider).toHaveAttribute('aria-valuetext', '0 dB');
  }
  await undo(page).click();
  await expect(undo(page)).toBeDisabled();
  await expect(page.getByRole('slider', { name: 'Master gain' })).toHaveAttribute(
    'aria-valuetext',
    '0 dB',
  );
});

test('a track fader at its bottom stop reads -inf and adds nothing to the export', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  await openEditor(page);
  await page.getByRole('button', { name: 'Mute Voiceover' }).first().click();
  await mixerToggle(page).click();
  const music = page.getByRole('slider', { name: 'Music gain' });
  await music.focus();
  await music.press('Home');
  await mixerToggle(page).click();
  await page.getByRole('button', { name: 'Export video', exact: true }).click();
  await page.getByRole('button', { name: 'Render video', exact: true }).click();
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Video exported', {
    timeout: 180000,
  });
  const downloaded = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Save video', exact: true }).click();
  const download = await downloaded;
  const file = info.outputPath(download.suggestedFilename());
  await download.saveAs(file);
  const audio = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  expect(audio.length).toBeGreaterThan(0);
  let peak = 0;
  for (let i = 0; i + 4 <= audio.length; i += 4)
    peak = Math.max(peak, Math.abs(audio.readFloatLE(i)));
  expect(peak).toBe(0);
  await mixerToggle(page).click();
  await expect(music).toHaveAttribute('aria-valuetext', '-inf');
});

test('an enabled solo pulses yellow on the strip and the lane header at 3:1 or more throughout', async ({
  page,
}) => {
  await openEditor(page);
  // The glyph's contrast against what is behind it, at four phases of the pulse: the button's own
  // background and opacity composited over its ancestors', as the screen shows them.
  const look = (button: ReturnType<Page['getByRole']>) =>
    button.evaluate((el) => {
      const context = document.createElement('canvas').getContext('2d', {
        willReadFrequently: true,
      })!;
      context.canvas.width = context.canvas.height = 1;
      const fill = (color: string, alpha = 1) => {
        context.globalAlpha = alpha;
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
      };
      const luminance = (paint: () => void) => {
        paint();
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ancestors: Element[] = [];
      for (let node = el.parentElement; node; node = node.parentElement) ancestors.unshift(node);
      const animation = el.getAnimations()[0];
      const contrasts = [0, 0.25, 0.5, 0.75].map((phase) => {
        if (animation) {
          animation.pause();
          animation.currentTime = phase * Number(animation.effect!.getTiming().duration);
        }
        const style = getComputedStyle(el);
        const opacity = Number(style.opacity);
        const behind = () => {
          fill('#000');
          for (const node of ancestors) fill(getComputedStyle(node).backgroundColor);
          fill(style.backgroundColor, opacity);
        };
        const back = luminance(behind);
        const glyph = luminance(() => (behind(), fill(style.color, opacity)));
        return (Math.max(back, glyph) + 0.05) / (Math.min(back, glyph) + 0.05);
      });
      animation?.play();
      const style = getComputedStyle(el);
      return { color: style.color, animation: style.animationName, contrasts };
    });
  const header = page.getByRole('button', { name: 'Solo Voiceover' }).first();
  const quiet = await look(header);
  await header.click();
  const soloed = page.getByRole('button', { name: 'Unsolo Voiceover' }).first();
  const on = await look(soloed);
  expect(on.color).not.toBe(quiet.color);
  expect(on.color).toBe('rgb(250, 204, 21)');
  expect(on.animation).not.toBe('none');
  for (const contrast of on.contrasts) expect(contrast).toBeGreaterThanOrEqual(3);
  await mixerToggle(page).click();
  const strip = page.getByTestId('mixer-voice').getByRole('button', { name: 'Unsolo Voiceover' });
  const onStrip = await look(strip);
  expect(onStrip).toMatchObject({ color: on.color, animation: on.animation });
  for (const contrast of onStrip.contrasts) expect(contrast).toBeGreaterThanOrEqual(3);
  console.log(JSON.stringify({ soloContrast: { header: on.contrasts, strip: onStrip.contrasts } }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await look(strip)).toMatchObject({ color: on.color, animation: 'none' });
});

test('a legacy -24 dB gain reopens audible, and Home or ArrowDown reaches -inf', async ({
  page,
}) => {
  test.setTimeout(120000);
  await openEditor(page);
  await mixerToggle(page).click();
  const pan = page.getByRole('slider', { name: 'Music pan' });
  await pan.focus();
  await pan.press('End');
  const file = await savedProject(page);
  const musicGain = (saved: { tracks: { id: string; gain: number }[] }) =>
    saved.tracks.find((track) => track.id === 'music')!.gain;
  file.tracks.find((track: { id: string }) => track.id === 'music').gain = 0.0630957;
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'legacy.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await mixerToggle(page).click();
  const music = page.getByRole('slider', { name: 'Music gain' });
  await expect(music).toHaveAttribute('aria-valuetext', '-24.0 dB');
  // A saved gain is never mapped to silence: untouched, it saves as it came.
  expect(musicGain(await savedProject(page))).toBe(0.0630957);
  await music.focus();
  await music.press('ArrowDown');
  await expect(music).toHaveAttribute('aria-valuetext', '-inf');
  expect(musicGain(await savedProject(page))).toBe(0);
  await music.press('ArrowUp');
  await expect(music).toHaveAttribute('aria-valuetext', '-24.0 dB');
  await music.press('Home');
  await expect(music).toHaveAttribute('aria-valuetext', '-inf');
});
