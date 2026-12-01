import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { DEFAULT_TRACKS } from '../src/timeline-model';

// The demo is 360 frames long; c1 (camera) and a1 (voice) are the linked pair in every fixture.
const LENGTH = 360;

async function openEditor(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

async function savedProject(page: Page) {
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saved).path())!, 'utf8'));
}

type SavedClip = {
  id: string;
  track: string;
  start: number;
  duration: number;
  linkId?: string;
  hidden?: true;
};

// Reopens the demo as a version 5 file whose camera clip c1 (0 to 120) and voice clip a1 are one
// link, as a simultaneous insertion would leave them. a1 starts and runs as asked.
// `tail` splits c1 into a linked pair on its lane: c1 (0 to 20) and cTail (30 to 120); `music`
// links the music clip a2 too, over the same 0 to 120; `path` opens the editor at another URL.
async function openLinked(
  page: Page,
  voice: { start?: number; duration?: number; hidden?: true } = {},
  { tail = false, music = false, path = '/' } = {},
) {
  await openEditor(page, path);
  const file = await savedProject(page);
  file.version = 5;
  file.tracks = DEFAULT_TRACKS;
  const linked: Record<string, object> = {
    c1: { duration: tail ? 20 : 120, linkId: 'link-1' },
    a1: { start: 0, duration: 120, ...voice, linkId: 'link-1' },
    ...(music && { a2: { start: 0, duration: 120, offset: 0, linkId: 'link-1' } }),
  };
  const clips = file.clips as SavedClip[];
  for (const clip of clips) Object.assign(clip, linked[clip.id]);
  const camera = clips.find((c) => c.id === 'c1')!;
  if (tail) file.clips.push({ ...camera, id: 'cTail', start: 30, duration: 90, offset: 30 });
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'linked.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  });
  // Open replaces the whole edit once it has read the embedded media, and c1 is already at 0 in
  // the demo, so only the status says it is done: a drag made before it is overwritten by it.
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
  await expect.poll(() => start(page, 'c1')).toBe(0);
}

// A clip's timeline start in frames, read from where the timeline draws it.
const start = (page: Page, id: string) =>
  page
    .locator(`[data-clip="${id}"]`)
    .evaluate((el, length) => Math.round((parseFloat(el.style.left) / 100) * length), LENGTH);

const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });
const linkToggle = (page: Page) => page.getByRole('button', { name: 'Link clips', exact: true });

// Where a press on clip `id` lands: a point on the clip, once the clip is drawn and that point
// hits it and not something covering it. The box is read again until that holds.
async function pressPoint(page: Page, id: string) {
  const clip = page.locator(`[data-clip="${id}"]`);
  await expect(clip).toBeVisible();
  let point = { x: 0, y: 0 };
  await expect
    .poll(async () => {
      const box = (await clip.boundingBox())!;
      point = { x: box.x + 20, y: box.y + box.height / 2 };
      return page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest('[data-clip]')?.getAttribute('data-clip'),
        point,
      );
    })
    .toBe(id);
  return point;
}

// Drags a clip body by `frames` along its lane, and optionally onto another lane's row. It
// presses where the clip really is and does not retry: a drag the app ignores fails the caller.
async function dragClip(page: Page, id: string, frames: number, onto?: string) {
  const lane = (await page.getByTestId('track-camera').boundingBox())!;
  const { x, y } = await pressPoint(page, id);
  const target = onto ? (await page.getByTestId(`track-${onto}`).boundingBox())! : undefined;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (frames / LENGTH) * lane.width, target ? target.y + 10 : y, {
    steps: 8,
  });
  await page.mouse.up();
}

test('a linked clip moves its members by the same frames as one undo step', async ({ page }) => {
  await openLinked(page);
  await expect(linkToggle(page)).toHaveAttribute('aria-pressed', 'true');
  await dragClip(page, 'c1', 60);
  const moved = await start(page, 'c1');
  expect(moved).toBeGreaterThan(40);
  await expect.poll(() => start(page, 'a1')).toBe(moved);
  // Linked, they stay in sync: no drift to show.
  await expect(page.getByTestId('drift-c1')).toHaveCount(0);
  await undo(page).click();
  await expect.poll(() => start(page, 'c1')).toBe(0);
  await expect.poll(() => start(page, 'a1')).toBe(0);
  await expect(undo(page)).toBeDisabled();
  // The link saves as version 5.
  const file = await savedProject(page);
  expect(file.version).toBe(5);
  const linkOf = (id: string) => (file.clips as SavedClip[]).find((c) => c.id === id)?.linkId;
  expect([linkOf('c1'), linkOf('a1'), linkOf('a2')]).toEqual(['link-1', 'link-1', undefined]);
});

test('two linked members on one lane move without leaving a piece of either behind', async ({
  page,
}) => {
  await openLinked(page, {}, { tail: true });
  await dragClip(page, 'c1', 50);
  await expect.poll(() => start(page, 'c1')).toBeGreaterThan(30);
  const camera = ((await savedProject(page)).clips as SavedClip[]).filter(
    (c) => c.track === 'camera',
  );
  // Only the two members, still 30 frames apart: no remnant of cTail where c1 passed.
  expect(camera.map((c) => c.id).sort()).toEqual(['c1', 'cTail']);
  const at = (id: string) => camera.find((c) => c.id === id)!;
  expect(at('cTail').start - at('c1').start).toBe(30);
  expect([at('c1').duration, at('cTail').duration]).toEqual([20, 90]);
});

test('a linked member on a locked lane refuses a move that only changes lane', async ({ page }) => {
  await openLinked(page);
  await page.getByRole('button', { name: 'Lock Voiceover' }).click();
  const screen = await page.getByTestId('track-screen').locator('[data-clip]').count();
  await dragClip(page, 'c1', 0, 'screen');
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Voiceover is locked.');
  await expect(page.getByTestId('track-camera').locator('[data-clip="c1"]')).toHaveCount(1);
  await expect(page.getByTestId('track-screen').locator('[data-clip]')).toHaveCount(screen);
  await expect(undo(page)).toBeDisabled();
});

test('a linked move whose members would land on each other is refused whole', async ({ page }) => {
  await openLinked(page, {}, { music: true });
  // a1 dragged onto Music would cover a2, which travels with it on that lane.
  await dragClip(page, 'a1', 10, 'music');
  await expect(page.locator('.app-footer [role="status"]')).toContainText(
    'Linked clips would overlap on Music. Nothing moved.',
  );
  await expect(page.getByTestId('track-voice').locator('[data-clip="a1"]')).toHaveCount(1);
  expect([await start(page, 'a1'), await start(page, 'a2'), await start(page, 'c1')]).toEqual([
    0, 0, 0,
  ]);
  await expect(undo(page)).toBeDisabled();
});

test('the agent bridge cuts a linked clip with its members, and a locked member refuses', async ({
  page,
}) => {
  await openLinked(page, {}, { path: '/?agent-test' });
  type Snap = { ref: string; component: string; label?: string; offPage?: boolean }[];
  const camera = async () =>
    (
      await page.evaluate(() =>
        (window as unknown as { clipperAgent: { snapshot(): Snap } }).clipperAgent.snapshot(),
      )
    ).find((c) => c.label === 'A conversation at 0.0 seconds' && !c.offPage)!.ref;
  const split = (ref: string) =>
    page.evaluate(
      (r) =>
        (
          window as unknown as { clipperAgent: { act(i: unknown): Promise<{ ok: boolean }> } }
        ).clipperAgent.act({ steps: [{ ref: r, action: 'split', args: [2] }] }),
      ref,
    );
  // A locked member holds the whole link: nothing is cut and the bridge says so.
  await page.getByRole('button', { name: 'Lock Voiceover' }).click();
  expect((await split(await camera())).ok).toBe(false);
  await expect(undo(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Lock Voiceover' }).click();
  expect((await split(await camera())).ok).toBe(true);
  const clips = (await savedProject(page)).clips as SavedClip[];
  const lane = (track: string) =>
    clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start);
  const [cameraLeft, cameraRight] = lane('camera');
  const [voiceLeft, voiceRight] = lane('voice');
  expect([cameraRight.start, voiceRight.start]).toEqual([60, 60]);
  expect([cameraLeft.linkId, voiceLeft.linkId]).toEqual(['link-1', 'link-1']);
  expect(cameraRight.linkId).not.toBe('link-1');
  expect(voiceRight.linkId).toBe(cameraRight.linkId);
});

test('each released drag is its own undo step, however soon it follows the last', async ({
  page,
}) => {
  await openLinked(page);
  await dragClip(page, 'c1', 10);
  await expect.poll(() => start(page, 'c1')).toBeGreaterThan(0);
  const first = await start(page, 'c1');
  await dragClip(page, 'c1', 10);
  await expect.poll(() => start(page, 'c1')).toBeGreaterThan(first);
  await undo(page).click();
  await expect.poll(() => start(page, 'c1')).toBe(first);
  expect(await start(page, 'a1')).toBe(first);
});

test('a hidden linked member moves with its link and stays hidden through save and reopen', async ({
  page,
}) => {
  await openLinked(page, { hidden: true });
  await dragClip(page, 'c1', 60);
  await expect.poll(() => start(page, 'c1')).toBeGreaterThan(40);
  const moved = await start(page, 'c1');
  const saved = await savedProject(page);
  const voice = (file: { clips: SavedClip[] }) => file.clips.find((c) => c.id === 'a1')!;
  expect(voice(saved)).toMatchObject({ start: moved, hidden: true, linkId: 'link-1' });
  await page.getByLabel('Open local project').setInputFiles({
    name: 'moved.clipper.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(saved)),
  });
  await expect(page.locator('.app-footer [role="status"]')).toContainText('Project reopened');
  expect(voice(await savedProject(page))).toMatchObject({
    start: moved,
    hidden: true,
    linkId: 'link-1',
  });
});

test('with linking off a member moves alone, and the choice survives a reload', async ({
  page,
}) => {
  await openLinked(page);
  await linkToggle(page).click();
  await expect(linkToggle(page)).toHaveAttribute('aria-pressed', 'false');
  await dragClip(page, 'c1', 60);
  await expect.poll(() => start(page, 'c1')).toBeGreaterThan(40);
  expect(await start(page, 'a1')).toBe(0);
  // The pair is out of sync now, and both clips say by how much.
  await expect(page.getByTestId('drift-a1')).toHaveText(/^-\ds \d+f$/);
  await expect(page.getByTestId('drift-c1')).toHaveText(
    (await page.getByTestId('drift-a1').textContent())!,
  );
  await page.reload();
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
  await expect(linkToggle(page)).toHaveAttribute('aria-pressed', 'false');
});

test('drift reads in frames below a second and in seconds and frames beyond', async ({ page }) => {
  await openLinked(page, { start: 5 });
  await expect(page.getByTestId('drift-a1')).toHaveText('+5f');
  await expect(page.getByTestId('drift-c1')).toHaveText('+5f');
  await openLinked(page, { start: 37 });
  await expect(page.getByTestId('drift-a1')).toHaveText('+1s 7f');
  await expect(page.getByTestId('drift-c1')).toHaveText('+1s 7f');
  // An unlinked clip never shows one.
  await expect(page.getByTestId('drift-a2')).toHaveCount(0);
});

test('a Razor cut cuts every linked member spanning the frame, and each side is its own link', async ({
  page,
}) => {
  await openLinked(page, { duration: 50 });
  const razor = page.getByRole('button', { name: 'Razor tool', exact: true });
  await razor.click();
  await expect(razor).toHaveAttribute('aria-pressed', 'true');
  const lane = (await page.getByTestId('track-camera').boundingBox())!;
  const camera = page.getByTestId('track-camera').locator('[data-clip]');
  // Clicks the camera lane at `frame`, then waits until it draws `count` pieces.
  const cut = async (frame: number, count: number) => {
    await page.mouse.click(lane.x + (frame / LENGTH) * lane.width + 1, lane.y + lane.height / 2);
    await expect(camera).toHaveCount(count);
  };
  const before = await camera.count();
  await cut(30, before + 1);
  // a1 (0 to 50) spans the cut, so it is cut with c1 at the same frame.
  const pieces = async (track: string) =>
    ((await savedProject(page)).clips as SavedClip[])
      .filter((c) => c.track === track)
      .sort((a, b) => a.start - b.start);
  let [cameraLeft, cameraRight] = await pieces('camera');
  const [voiceLeft, voiceRight] = await pieces('voice');
  expect(voiceRight.start).toBe(cameraRight.start);
  expect([cameraLeft.linkId, voiceLeft.linkId]).toEqual(['link-1', 'link-1']);
  const right = cameraRight.linkId;
  expect(right).toBeDefined();
  expect(right).not.toBe('link-1');
  expect(voiceRight.linkId).toBe(right);
  expect((await pieces('music'))[0].linkId).toBeUndefined();
  // At frame 90 the right voice piece (to 50) does not span: it keeps the left-hand link.
  await cut(90, before + 2);
  const voice = await pieces('voice');
  [, cameraRight] = await pieces('camera');
  const [, , cameraLast] = await pieces('camera');
  expect(voice).toHaveLength(2);
  expect(voice[1].linkId).toBe(right);
  expect(cameraRight.linkId).toBe(right);
  expect(cameraLast.linkId).toBeDefined();
  expect(cameraLast.linkId).not.toBe(right);
});

test('a locked member, or a lane that refuses the dragged clip, refuses the whole move', async ({
  page,
}) => {
  await openLinked(page);
  // The dragged clip onto an audio lane: a camera clip cannot go there, so nothing moves.
  await dragClip(page, 'c1', 60, 'music');
  expect(await start(page, 'c1')).toBe(0);
  expect(await start(page, 'a1')).toBe(0);
  await expect(page.getByTestId('track-camera').locator('[data-clip="c1"]')).toHaveCount(1);
  // A member on a locked lane holds the whole link where it is.
  await page.getByRole('button', { name: 'Lock Voiceover' }).click();
  await dragClip(page, 'c1', 60);
  await expect(page.locator('.app-footer [role="status"]')).toContainText('locked');
  expect(await start(page, 'c1')).toBe(0);
  expect(await start(page, 'a1')).toBe(0);
  await expect(undo(page)).toBeDisabled();
});
