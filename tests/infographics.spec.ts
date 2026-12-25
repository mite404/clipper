import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// Prototype: every Infographics control is a named ui-sdk part, so an agent finds it in the
// bridge's snapshot and runs it, and each change lands in the scene file's text.

// ponytail: these journeys run in new headless. On Chromium 159 the old headless shell's renderer
// dies on a release CHECK (SIGTRAP) mid-edit in 35 of 40 runs, while new headless, which shares
// Chrome's renderer path, passed 40 of 40. Drop `channel` once the shell stops crashing.
test.use({ channel: 'chromium', launchOptions: { executablePath: process.env.CHROME_PATH } });

// The bundled demo slides would fill the media pool; these journeys start from an empty deck.
test.beforeEach(({ page }) =>
  page.route('**/scenes/demo/*', (route) => route.fulfill({ status: 404 })),
);

type Entry = { label?: string; offPage?: boolean; text?: string[] };
type Bridge = {
  snapshot(): Entry[];
  query(input: { text: string }): Promise<Entry[]>;
  act(input: unknown): Promise<{ ok: boolean; error?: { message: string } }>;
};

const labels = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { clipperAgent: Bridge }).clipperAgent
      .snapshot()
      .filter((entry) => !entry.offPage)
      .map((entry) => entry.label),
  );

async function act(page: Page, ref: string, action: string, ...args: unknown[]) {
  await expect.poll(() => labels(page)).toContain(ref);
  const result = await page.evaluate(
    (step) => (window as unknown as { clipperAgent: Bridge }).clipperAgent.act({ steps: [step] }),
    { ref, action, args },
  );
  expect(result.ok, `${ref}: ${result.error?.message}`).toBe(true);
}

test('dragging a layer bar follows the pointer to its final position', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const grip = page.locator('.ig-bar-grip').filter({ hasText: /^shape-box-1$/ });
  const start = page.getByRole('slider', { name: 'shape-box-1 start', exact: true });
  const end = page.getByRole('slider', { name: 'shape-box-1 end', exact: true });
  await expect(grip).toBeVisible();
  const [from, to] = await Promise.all([start.inputValue(), end.inputValue()]);
  const trackWidth = await grip.evaluate((el) => el.parentElement!.clientWidth);
  const { x, y, width, height } = (await grip.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 - (24 * trackWidth) / 300, y + height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(start).toHaveValue(String(Number(from) - 24));
  await expect(end).toHaveValue(String(Number(to) - 24));
});

test('undo restores a bar move, a trim, and keyframe edits one step at a time', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const grip = page.locator('.ig-bar-grip').filter({ hasText: /^shape-box-1$/ });
  await expect(grip).toBeVisible();
  const before = await scene(page);
  const bar = (await grip.boundingBox())!;
  await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width / 2 - 60, bar.y + bar.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => scene(page)).not.toBe(before);
  const moved = await scene(page);
  await page.getByRole('slider', { name: 'shape-box-1 end' }).press('ArrowLeft');
  await expect.poll(() => scene(page)).not.toBe(moved);
  const trimmed = await scene(page);
  await act(page, 'Scene frame', 'setValue', 100);
  await act(page, 'Toggle shape-box-1 properties', 'press');
  await act(page, 'Key shape-box-1 position', 'press');
  await expect.poll(() => scene(page)).not.toBe(trimmed);
  const undo = page.getByRole('button', { name: 'Undo layer action' });
  for (const previous of [trimmed, moved, before]) {
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect.poll(() => scene(page)).toBe(previous);
  }
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

type Deck = { open: string; slides: { id: string; name: string; html: string }[] };
const deck = (page: Page) =>
  page.evaluate(
    () => JSON.parse(localStorage.getItem('clipper.slides') ?? '{"slides":[]}') as Deck,
  );
// The open slide's scene file, as the deck keeps it.
const scene = async (page: Page) => {
  const { slides, open } = await deck(page);
  return slides.find((slide) => slide.id === open)?.html ?? '';
};

const entranceScene = `<!doctype html><html><head><style>
.scene { position: relative; width: 1920px; height: 1080px; }
.scene [id] { position: absolute; animation-fill-mode: both; }
@keyframes fade { from { opacity: 0; } }
#text-heading { left: 100px; top: 100px; opacity: 1; animation: fade 1s 1s linear both; }
#shape-box-1 { left: 400px; top: 100px; width: 200px; height: 150px; background: #ffffff;
  opacity: 1; animation: fade 1s 2s linear both; }
#line-arrow-1 { left: 700px; top: 100px; color: #ffffff; opacity: 1;
  animation: fade 1s 3s linear both; }
#shape-panel-1 { left: 900px; top: 100px; }
</style></head><body><main class="scene" data-duration="10" data-fps="30">
<p id="text-heading">Generated scene</p><div id="shape-box-1"></div>
<svg id="line-arrow-1" width="100" height="25"><path d="M0 0 L100 25" stroke="currentColor"/></svg>
<div id="shape-panel-1"></div></main></body></html>`;

test('a generated scene has clips whose opacity keys move with each bar', async ({ page }) => {
  await page.goto('/?agent-test&authoring=html');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await page.route('**/chat/completions', (route) =>
    route.fulfill({
      json: { choices: [{ message: { role: 'assistant', content: entranceScene } }] },
    }),
  );
  await act(page, 'Toggle scene chat', 'press');
  await page.getByRole('textbox', { name: 'Describe the scene or a change' }).fill('New scene');
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect(page.locator('canvas #text-heading')).toHaveText('Generated scene');
  await expect(page.getByRole('slider', { name: 'shape-panel-1 end' })).toHaveValue('300');
  for (const [id, from] of [
    ['text-heading', 30],
    ['shape-box-1', 60],
    ['line-arrow-1', 90],
  ] as const) {
    const start = page.getByRole('slider', { name: `${id} start` });
    const end = page.getByRole('slider', { name: `${id} end` });
    await expect(start).toHaveValue(String(from));
    await expect(end).toHaveValue('300');
    await act(page, `Toggle ${id} properties`, 'press');
    const key = (frame: number) =>
      page.getByRole('button', {
        name: `Seek ${id} opacity keyframe at frame ${frame}`,
        exact: true,
      });
    await expect(key(from + 30)).toBeVisible();
    const grip = page.locator(`.ig-bar:has([aria-label="${id} start"]) + .ig-bar-grip`);
    if (id === 'line-arrow-1') await expect(grip).toHaveText('Shape Layer - Line');
    await grip.scrollIntoViewIfNeeded();
    const width = await grip.evaluate((el) => el.parentElement!.clientWidth);
    const at = (await grip.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 - width / 20, at.y + at.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(start).toHaveValue(String(from - 15));
    await expect(end).toHaveValue('285');
    await expect(key(from + 15)).toBeVisible();
    await expect(key(from + 30)).toHaveCount(0);
  }
  const heading = page.locator('canvas #text-heading');
  await act(page, 'Layers', 'setValue', await heading.getAttribute('data-layer-id'));
  await act(page, 'Scene frame', 'setValue', 100);
  await act(page, 'Key text-heading txt animate', 'press');
  await expect.poll(() => scene(page)).toContain('data-type-points');
  await expect(page.getByRole('slider', { name: 'text-heading start' })).toHaveValue('15');
  await expect(page.getByRole('slider', { name: 'text-heading end' })).toHaveValue('285');
});

test('a stored legacy scene opens with movable clips and keeps its held end frame', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.evaluate(
    (html) =>
      localStorage.setItem(
        'clipper.slides',
        JSON.stringify({
          open: 'legacy',
          slides: [{ id: 'legacy', name: 'Legacy', html }],
          lastRate: '30',
        }),
      ),
    entranceScene,
  );
  await page.reload();
  await page.getByRole('button', { name: 'Edit slide Legacy' }).dblclick();
  const heading = page.locator('canvas #text-heading');
  await expect(heading).toHaveCSS('visibility', 'visible');
  await expect(heading).toHaveCSS('opacity', '1');
  await expect(page.getByRole('slider', { name: 'text-heading end' })).toHaveValue('300');
  await act(page, 'Toggle text-heading properties', 'press');
  await expect(
    page.getByRole('button', { name: 'Seek text-heading opacity keyframe at frame 60' }),
  ).toBeVisible();
  const migrated = await scene(page);
  expect(migrated).toContain('clipper-clip');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit slide Legacy' })).toBeVisible();
  expect(await scene(page)).toBe(migrated);
});

test('Inspector duration and delay each undo as one interaction', async ({ page }) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const layer = page.locator('canvas #shape-box-1');
  await act(page, 'Layers', 'setValue', await layer.getAttribute('data-layer-id'));
  const undo = page.getByRole('button', { name: 'Undo layer action' });
  const before = await scene(page);
  const duration = page.getByRole('textbox', { name: 'Animation duration' });
  await duration.fill('42');
  await duration.press('Tab');
  await expect(duration).toHaveValue('42');
  await expect(undo).toBeEnabled();
  const resized = await scene(page);
  expect(resized).not.toBe(before);

  const delay = page.getByRole('textbox', { name: 'Animation delay' });
  const originalDelay = Number(await delay.inputValue());
  const label = page.locator('.ig-param-label').filter({ hasText: /^delay$/ });
  const { x, y, width, height } = (await label.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 40, y + height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(delay).toHaveValue(String(originalDelay + 20));
  await undo.click();
  await expect.poll(() => scene(page)).toBe(resized);
  await undo.click();
  await expect.poll(() => scene(page)).toBe(before);
  await expect(undo).toHaveCount(0);
});

test('a downloaded typing slide reopens with editable text and its keyframe', async ({ page }) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const heading = page.locator('canvas #text-heading');
  const id = await heading.getAttribute('data-layer-id');
  await act(page, 'Layers', 'setValue', id);
  await act(page, 'Scene frame', 'setValue', 30);
  await act(page, 'Toggle text-heading properties', 'press');
  await act(page, 'Key text-heading txt animate', 'press');
  await expect.poll(() => scene(page)).toContain('data-type-points');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download slide .html' }).click();
  const packed = await readFile((await (await download).path())!, 'utf8');
  expect(packed).toContain('data-type-render');
  expect(packed).toContain('data-glyph');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open slide .html' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'Typed again.html',
    mimeType: 'text/html',
    buffer: Buffer.from(packed),
  });
  await expect(page.getByRole('button', { name: 'Edit slide Typed again' })).toBeVisible();
  await act(page, 'Layers', 'setValue', id);
  await act(page, 'Layer width', 'setValue', 720);
  await expect.poll(() => scene(page)).toContain('width: 720px');
  const reopened = await scene(page);
  expect(reopened).toContain('data-type-points');
  expect(reopened).not.toMatch(/data-type-render|data-glyph|data-typing-group/);
});

test('the agent can discover what each graphic interaction does before starting it', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await page.locator('canvas #text-heading').click();
  for (const [label, consequence] of [
    ['Pick element', /current frame.*preview/i],
    ['Connect to…', /guide.*not exported/i],
    ['Record move', /arrival frame.*position keyframe/i],
  ] as const) {
    const descriptions = await page.evaluate(async (name) => {
      const bridge = (window as unknown as { clipperAgent: Bridge }).clipperAgent;
      return [bridge.snapshot(), await bridge.query({ text: name })].map((entries) =>
        entries.find((entry) => !entry.offPage && entry.label === name)?.text?.join(' '),
      );
    }, label);
    for (const text of descriptions) expect(text, label).toMatch(consequence);
    await expect(page.getByRole('button', { name: label })).toHaveAccessibleDescription(
      consequence,
    );
  }
});

function dragChatAxis(start: number, size: number, near: boolean, far: boolean) {
  const end = start + size;
  if (near) return { from: start + 3, by: 14, start: start + 14, end };
  if (far) return { from: end - 3, by: -14, start, end: end - 14 };
  // Move diagonally even on a single edge: the perpendicular axis must stay put.
  return { from: start + size / 2, by: -14, start, end };
}

test('each floating scene chat edge and corner resizes without shifting the opposite edges', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByRole('button', { name: 'Toggle scene chat' }).click();
  const chat = page.getByRole('complementary', { name: 'Scene chat' });
  for (const edge of ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw']) {
    const box = (await chat.boundingBox())!;
    const x = dragChatAxis(box.x, box.width, edge.includes('w'), edge.includes('e'));
    const y = dragChatAxis(box.y, box.height, edge.includes('n'), edge.includes('s'));
    await page.mouse.move(x.from, y.from);
    await page.mouse.down();
    await page.mouse.move(x.from + x.by, y.from + y.by, { steps: 5 });
    await page.mouse.up();
    const after = (await chat.boundingBox())!;
    expect(after.x, `${edge}: left`).toBeCloseTo(x.start, 0);
    expect(after.y, `${edge}: top`).toBeCloseTo(y.start, 0);
    expect(after.x + after.width, `${edge}: right`).toBeCloseTo(x.end, 0);
    expect(after.y + after.height, `${edge}: bottom`).toBeCloseTo(y.end, 0);
  }
});

test('the white pill and slide chat buttons toggle the same floating or docked draft', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const slide = page.getByRole('button', { name: 'Toggle scene chat' });
  const pill = page.locator('.ig-pick-dock button').last();
  const chat = page.getByRole('complementary', { name: 'Scene chat' });
  const draft = chat.getByRole('textbox', { name: 'Describe the scene or a change' });
  const pool = page.getByText('Project media', { exact: true });
  await pill.click();
  await draft.fill('Keep the last frame still');
  await pill.click();
  await expect(chat).toBeHidden();
  await slide.click();
  await expect(draft).toHaveValue('Keep the last frame still');
  await page.getByRole('button', { name: 'Dock chat in media pool' }).click();
  await expect(pool).toBeHidden();
  await pill.click();
  await expect(chat).toBeHidden();
  await expect(pool).toBeVisible();
  await pill.click();
  await expect(pool).toBeHidden();
  await expect(draft).toHaveValue('Keep the last frame still');
  await page.getByRole('button', { name: 'Float scene chat' }).click();
  await expect(pool).toBeVisible();
  await slide.click();
  await expect(chat).toBeHidden();
  await expect(pill).toHaveAttribute('aria-expanded', 'false');
});

test('hovering then dropping docks the chat; closing restores the pool without losing the draft', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const media = page.getByText('Project media', { exact: true });
  const chat = page.getByRole('complementary', { name: 'Scene chat' });
  await expect(media).toBeVisible();
  await act(page, 'Toggle scene chat', 'press');
  const input = chat.getByRole('textbox', { name: 'Describe the scene or a change' });
  await input.fill('Explain the handoff');
  const box = (await chat.boundingBox())!;
  await page.mouse.move(box.x + box.width - 3, box.y + box.height - 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 42, box.y + box.height - 24, { steps: 6 });
  await page.mouse.up();
  expect((await chat.boundingBox())!.width).toBeGreaterThan(box.width + 25);
  const pool = (await media.boundingBox())!;
  const title = chat.getByText('Scene chat', { exact: true });
  const hint = page.getByText('Release to dock chat');
  await title.hover();
  await page.mouse.down();
  await page.mouse.move(pool.x + 35, pool.y + 30, { steps: 5 });
  await expect(hint).toBeVisible();
  await page.mouse.move(530, 235);
  await expect(hint).toBeHidden();
  await page.mouse.up();
  await expect(media).toBeVisible();
  await title.hover();
  await page.mouse.down();
  await page.mouse.move(pool.x + 35, pool.y + 30, { steps: 5 });
  await expect(hint).toBeVisible();
  await page.mouse.up();
  await expect(media).toBeHidden();
  await expect(input).toHaveValue('Explain the handoff');
  await act(page, 'Hide scene chat', 'press');
  await expect(media).toBeVisible();
  await act(page, 'Toggle scene chat', 'press');
  await act(page, 'Float scene chat', 'press');
  await expect(input).toHaveValue('Explain the handoff');
  await expect(media).toBeVisible();

  const divider = page.getByRole('separator', { name: 'Resize slide timeline' });
  const timeline = page.getByLabel('Timeline', { exact: true });
  const initial = (await timeline.boundingBox())!.height;
  const d = (await divider.boundingBox())!;
  await page.mouse.move(d.x + d.width * 0.8, d.y + d.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width * 0.8, d.y + d.height / 2 - 80, { steps: 8 });
  await page.mouse.up();
  expect((await timeline.boundingBox())!.height).toBeCloseTo(initial + 80, 0);
  await divider.dblclick();
  expect((await timeline.boundingBox())!.height).toBeCloseTo(initial, 0);
});

test('the reference picker stages a layer without losing the prompt draft', async ({ page }) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const input = page.getByRole('textbox', { name: 'Describe the scene or a change' });
  await act(page, 'Toggle scene chat', 'press');
  await input.fill('Slow the handoff');
  await page.getByRole('button', { name: 'Pick element' }).click();
  const word = page.locator('canvas #text-step-2');
  await word.hover();
  await expect(page.locator('.ig-target')).toContainText('Act');
  await word.click();
  await page.getByRole('button', { name: 'Add to prompt' }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('Slow the handoff');
  await expect(page.getByRole('button', { name: 'Remove reference' })).toBeVisible();
  const before = await scene(page);
  await act(page, 'Scene frame', 'setValue', 150);
  let reply = '{"text":"Check the order"}';
  await page.route('**/chat/completions', (route) => {
    const payload = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
    expect(payload.reference.frame).toBe(299);
    expect(payload.reference.id).toBe('text-step-2');
    return route.fulfill({
      json: { choices: [{ message: { role: 'assistant', content: reply } }] },
    });
  });
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect(word).toHaveText('Check the order');
  expect(await scene(page)).toBe(before);
  await page.getByRole('button', { name: 'Accept edit' }).click();
  await expect.poll(() => scene(page)).toContain('>Check the order</p>');
  await act(page, 'Undo prompt change', 'press');
  await expect(word).toHaveText('Act');
  reply = '{"text":"wrong", "selector":"#text-step-1"}';
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect(page.getByText('Unsupported layer edit.', { exact: false })).toBeVisible();
  await expect(word).toHaveText('Act');
});

test('connect draws a curved editor guide without editing the composition', async ({ page }) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await page.locator('canvas #text-heading').click();
  const before = await scene(page);
  await page.getByRole('button', { name: 'Connect to…' }).click();
  await page.locator('canvas #text-step-2').click();
  const path = page.locator('.ig-stage > .ig-guide path');
  await expect(path).toHaveAttribute('d', /Q/);
  await expect(path).toHaveCSS('stroke', 'rgb(240, 86, 29)');
  expect(await scene(page)).toBe(before);
  await page.locator('canvas #text-step-1').click();
  await expect(path).toHaveCount(0);
});

test('one click reuses canvas and recent colours; two open the full palette', async ({ page }) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const layer = page.locator('canvas #text-heading');
  await layer.click();
  const trigger = page.getByRole('button', { name: 'Choose swatches' });
  await trigger.click();
  const canvas = page.getByRole('listbox', { name: 'On this canvas' });
  const hex = page.getByRole('textbox', { name: 'Hex', exact: true });
  await expect(hex).toBeHidden();
  await canvas.getByTitle('#7dffa0').click();
  await expect(layer).toHaveCSS('color', 'rgb(125, 255, 160)');
  const recent = page.getByRole('listbox', { name: 'Recent colours' });
  await expect(recent.getByTitle('#7dffa0')).toBeVisible();
  await page.keyboard.press('Escape');
  await trigger.dblclick();
  await expect(hex).toBeVisible();
  for (const colour of ['#223344', '#334455', '#445566', '#556677', '#334455'])
    await act(page, 'Layer colour', 'setValue', colour);
  await expect(recent.getByRole('option')).toHaveCount(4);
  await expect(recent.getByRole('option').first()).toHaveAttribute('title', '#334455');
  await expect(recent.getByTitle('#7dffa0')).toHaveCount(0);
});

test('a demonstrated move reaches the dragged location at its arrival frame', async ({ page }) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const layer = page.locator('canvas #text-step-1');
  await layer.click();
  const entrance = () =>
    layer.evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.animationName, s.animationDelay, s.animationDuration];
    });
  const original = await entrance();
  await page.getByRole('button', { name: 'Record move' }).click();
  await page.getByLabel('Arrival frame').fill('180');
  const start = (await layer.boundingBox())!;
  await page.mouse.move(start.x + 25, start.y + 30);
  await page.mouse.down();
  await page.mouse.move(start.x + 95, start.y + 5, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await layer.boundingBox())!.x).toBeCloseTo(start.x + 70, 0);
  await expect.poll(async () => (await layer.boundingBox())!.y).toBeCloseTo(start.y - 25, 0);
  expect(await entrance()).toEqual(original);
  await act(page, 'Toggle text-step-1 properties', 'press');
  for (const frame of [150, 180])
    await expect(
      page.getByRole('button', {
        name: `Seek text-step-1 position keyframe at frame ${frame}`,
        exact: true,
      }),
    ).toBeVisible();
  await act(page, 'Scene frame', 'setValue', 150);
  await expect.poll(async () => (await layer.boundingBox())!.x).toBeCloseTo(start.x, 0);
  await act(page, 'Scene frame', 'setValue', 165);
  const mid = (await layer.boundingBox())!;
  expect(mid.x).toBeGreaterThan(start.x + 1);
  expect(mid.x).toBeLessThan(start.x + 69);
  await act(page, 'Undo layer action', 'press');
  await expect.poll(async () => (await layer.boundingBox())!.x).toBeCloseTo(start.x, 0);
  await act(page, 'Layers', 'setValue', await layer.getAttribute('data-layer-id'));
  await act(page, 'Scene frame', 'setValue', 250);
  await act(page, 'Key text-step-1 position', 'press');
  await act(page, 'Key text-step-1 scale', 'press');
  await page.getByRole('button', { name: 'Record move' }).press('Enter');
  await page.getByLabel('Arrival frame').fill('270');
  const destination = page.locator('canvas #text-step-3');
  await act(page, 'Destination layer', 'setValue', await destination.getAttribute('data-layer-id'));
  await page.getByRole('button', { name: 'Set landing' }).press('Enter');
  await expect
    .poll(async () => (await layer.boundingBox())!.x)
    .toBeCloseTo((await destination.boundingBox())!.x, 0);
  await expect(
    page.getByRole('button', { name: 'Seek text-step-1 position keyframe at frame 270' }),
  ).toBeVisible();
  for (const property of ['position', 'scale'])
    await expect(
      page.getByRole('button', { name: `Seek text-step-1 ${property} keyframe at frame 250` }),
    ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Seek text-step-1 position keyframe at frame 240' }),
  ).toHaveCount(0);
});

test('timeline colors distinguish layer types and persist independently of artwork', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const color = (id: string) =>
    page
      .locator(`.ig-bar:has([aria-label="${id} start"]) [data-slot="slider-indicator"]`)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  const text = await color('text-heading');
  expect(await color('text-kicker')).toBe(text);
  const shape = await color('shape-box-1');
  expect(shape).not.toBe(text);
  expect(await color('shape-box-2')).toBe(shape);
  expect([text, shape]).not.toContain(await color('line-arrow-1'));
  const heading = page.locator('canvas #text-heading');
  await heading.click();
  const paint = await heading.evaluate((el) => getComputedStyle(el).color);
  await page.getByLabel('Clip color', { exact: true }).fill('#e67fbe');
  await expect(heading).toHaveCSS('color', paint);
  await page.reload();
  await page.getByRole('button', { name: 'Edit slide Slide 1', exact: true }).dblclick();
  expect(await color('text-heading')).not.toBe(text);
  expect(await color('text-kicker')).toBe(text);
  await heading.click();
  await expect(page.getByLabel('Clip color', { exact: true })).toHaveValue('#e67fbe');
});

test('new compositions inherit the last selected rate without changing earlier slides', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  await expect(page.locator('.ig-name')).toHaveText('Slide 1');
  await act(page, 'New slide', 'press');
  await expect(page.locator('.ig-name')).toHaveText('Slide 2');
  await act(page, 'Composition frame rate', 'setValue', '24');
  await expect(page.locator('.ig-duration')).toContainText('240 frames');
  await act(page, 'Scene frame', 'setValue', 47);
  await expect(page.locator('.ig-timecode')).toHaveText('00:01:23');
  await act(page, 'Composition frame rate', 'setValue', '23.976');
  await act(page, 'Scene frame', 'setValue', 24);
  await expect
    .poll(() =>
      page
        .locator('canvas .scene')
        .evaluate((el) => el.getAnimations({ subtree: true })[0]?.currentTime),
    )
    .toBeCloseTo(1001, 4);
  await page.reload();
  await page.getByRole('button', { name: 'Edit slide Slide 1', exact: true }).dblclick();
  await expect(page.getByRole('combobox', { name: 'Composition frame rate' })).toContainText(
    '30 fps',
  );
  await act(page, 'New slide', 'press');
  await expect
    .poll(async () => (await deck(page)).slides.map((s) => /data-fps="([\d.]+)"/.exec(s.html)?.[1]))
    .toEqual(['30', '23.976', '23.976']);
});

test('an agent finds and runs every Infographics control, on a timeline in frames', async ({
  page,
}) => {
  await page.route('**/scenes/agent-flow.html', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      '#text-step-1 {',
      '#text-step-1 {\n        animation-fill-mode: forwards;',
    );
    await route.fulfill({ response, body });
  });
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  const unsupported = page.getByText('needs a browser with HTML-in-Canvas');
  const empty = page.getByText('This project has no slides yet.');
  await expect(unsupported.or(empty)).toBeVisible();
  test.skip(await unsupported.isVisible(), 'this Chrome cannot draw HTML into a canvas');

  await act(page, 'New slide', 'press');
  await expect(page.getByRole('listbox', { name: 'Layers' })).toBeVisible();
  const uid = await page.locator('canvas #text-step-1').getAttribute('data-layer-id');
  expect(uid).toMatch(/^[a-f\d-]{36}$/);
  await act(page, 'Layers', 'setValue', uid);
  await act(page, 'Layer name', 'setValue', 'Customer “intent” & priority');
  await expect(page.getByRole('option', { selected: true })).toContainText(
    'Customer “intent” & priority',
  );
  await expect(page.locator('canvas #text-step-1')).toHaveText('Understand');
  await page.reload();
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'Layers', 'setValue', uid);
  await expect(page.getByRole('textbox', { name: 'Layer name' })).toHaveValue(
    'Customer “intent” & priority',
  );
  const names = await labels(page);
  for (const name of [
    'Layers',
    'Play scene',
    'Scene frame',
    'Timing of text-step-1',
    'Timing of line-arrow-1',
    'Layer text',
    'Layer font',
    'Layer X',
    'Layer Y',
    'Layer opacity',
    'Layer colour',
    'Animation duration',
    'Animation delay',
    'Export with alpha',
    'Export slide',
    'Download slide .html',
    'New slide',
    'Undo prompt change',
  ])
    expect(names, `${name} is missing from the snapshot`).toContain(name);
  const ticks = page.locator('.ig-tick');
  await expect(ticks.first()).toHaveText('00s');
  await expect(ticks.nth(1)).toHaveText('02s');
  await act(page, 'Scene frame', 'setValue', 45);
  for (let step = 0; step < 4; step++) await act(page, 'Zoom in on composition', 'press');
  await expect(ticks.filter({ hasText: /^01s 15f$/ })).toHaveAttribute('title', 'Frame 45');
  for (let step = 0; step < 4; step++) await act(page, 'Zoom out of composition', 'press');
  await expect(ticks.nth(1)).toHaveText('02s');

  await act(page, 'Layer text', 'setValue', 'Listen');
  await act(page, 'Layer font', 'setValue', 'Lora');
  await act(page, 'Layer X', 'setValue', 300);
  await act(page, 'Layer Y', 'setValue', 400);
  await act(page, 'Layer opacity', 'setValue', 50);
  await act(page, 'Layer colour', 'setValue', '#ff0000');
  await act(page, 'Toggle text-step-1 properties', 'press');
  await act(page, 'Key text-step-1 opacity', 'press');
  await act(page, 'Animation duration', 'setValue', 60);
  await act(page, 'Animation delay', 'setValue', 15);
  await expect.poll(() => scene(page)).toContain('animation-delay: 0.5s');
  const opacityKey = (frame: number) =>
    page.getByRole('button', { name: `Seek text-step-1 opacity keyframe at frame ${frame}` });
  await expect(opacityKey(60)).toBeVisible();
  // Moving the 60-frame clip from 15 to 90 also moves the opacity key by 75 frames.
  await act(page, 'Timing of text-step-1', 'setValue', [90, 150]);
  await expect.poll(() => scene(page)).toContain('animation-delay: 3s');
  await expect(opacityKey(135)).toBeVisible();

  const text = await scene(page);
  const rule = /#text-step-1 \{([^}]*)\}/.exec(text)?.[1] ?? '';
  await expect(page.locator('canvas #text-step-1')).toHaveAttribute('data-layer-id', uid!);
  await expect(page.locator('canvas #text-step-1')).toHaveText('Listen');
  for (const declaration of [
    "font-family: 'Lora', serif",
    'left: 300px',
    'top: 400px',
    'opacity: 0.5',
    'color: #ff0000',
    'animation-delay: 3s',
    'animation-duration: 2s',
  ])
    expect(rule).toContain(declaration);

  await act(page, 'Scene frame', 'setValue', 132);
  await expect(page.locator('.ig-transport output')).toHaveText('132 f');
  await expect(page.locator('.ig-timecode')).toHaveText('00:04:12');
  await expect(page.getByLabel('Timeline', { exact: true })).toContainText(
    'Composition duration: 300 frames · 00:10:00',
  );
  await act(page, 'Export with alpha', 'setChecked', true);
  await expect(page.locator('.ig-stage')).toHaveAttribute('data-alpha', 'true');
  await act(page, 'Play scene', 'setPressed', true);
  await expect(page.locator('.ig-transport output')).not.toHaveText('132 f');
  await act(page, 'Play scene', 'setPressed', false);

  await act(page, 'Export slide', 'press');
  await expect(page.getByRole('radio', { name: '4444 alpha' })).toBeChecked();
  await act(page, 'Close export', 'press');
  await expect(page.getByRole('dialog', { name: 'Export slide' })).toBeHidden();
});

test('the wheel magnifies only the hovered preview and leaves timeline scrolling native', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const canvas = page.getByLabel('Scene', { exact: true });
  const width = () => canvas.evaluate((el) => el.getBoundingClientRect().width);
  const fit = await width();
  await canvas.hover();
  await page.mouse.wheel(0, -180);
  await expect.poll(width).toBeGreaterThan(fit);
  const magnified = await width();
  const timeline = page.getByRole('region', { name: 'Scrollable slide timeline' });
  await timeline.hover();
  await page.mouse.wheel(0, 180);
  await expect.poll(() => timeline.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await width()).toBe(magnified);
  // The panel's padding belongs to the preview too, even when the wheel misses the canvas.
  await page.locator('.ig-stage').hover({ position: { x: 2, y: 2 } });
  await page.mouse.wheel(0, 180);
  await expect.poll(width).toBeCloseTo(fit, 1);
});

for (const [seconds, duration, tick] of [
  [600, '18000 frames · 10:00:00', '04:00'],
  [4000, '120000 frames · 1:06:40:00', '1:00:00'],
] as const) {
  test(`a ${seconds}-second composition shows elapsed time on the ruler`, async ({ page }) => {
    await page.route('**/scenes/agent-flow.html', async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        'data-duration="10"',
        `data-duration="${seconds}"`,
      );
      await route.fulfill({ response, body });
    });
    await page.goto('/');
    await page.getByRole('radio', { name: 'Infographics' }).click();
    await page.getByRole('button', { name: 'New slide' }).click();
    await expect(page.locator('.ig-duration')).toContainText(duration);
    await expect(page.locator('.ig-tick').filter({ hasText: tick })).toBeVisible();
    await page.getByRole('button', { name: 'Export slide' }).click();
    await page.getByRole('button', { name: 'Download file' }).click();
    await expect(
      page.getByText('ProRes export supports compositions up to 2 minutes.'),
    ).toBeVisible();
  });
}

async function openExportFixture(page: Page, seconds = 0.1, background = '#24af50') {
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><style>main.scene{width:1920px;height:1080px;background:${background}!important;font-family:Inter} #panel{width:128px;height:128px;background:#fff}</style></head><body><main class="scene" data-duration="${seconds}"><div id="panel">A</div></main></body></html>`,
    }),
  );
  await page.goto('/?authoring=html');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  await page.getByRole('button', { name: 'Export slide', exact: true }).click();
  return page.getByRole('dialog', { name: 'Export slide' });
}

for (const [format, tag] of [
  ['422', 'apcn'],
  ['4444 alpha', 'ap4h'],
] as const) {
  test(`slide export downloads a playable MOV with ${format} pixels`, async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }),
    );
    const dialog = await openExportFixture(page);
    await dialog.getByRole('radio', { name: format, exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Save As…' })).toHaveCount(0);
    await dialog.getByRole('textbox', { name: 'Filename' }).fill('Opening');
    const downloaded = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download file' }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toBe('Opening.mov');
    const path = (await file.path())!;
    const probe = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'stream=codec_tag_string,nb_frames', '-of', 'csv=p=0', path],
      { encoding: 'utf8' },
    );
    expect(probe.trim()).toBe(`${tag},3`);
    const pixel = (x: number) =>
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-i',
        path,
        '-vf',
        `format=rgba,crop=1:1:${x}:64`,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-',
      ]);
    expect(pixel(64)[3]).toBe(255);
    if (tag === 'ap4h') expect(pixel(500)[3]).toBe(0);
    else expect(pixel(500)[1]).toBeGreaterThan(150);
  });
}

test('a filtered backdrop is drawn once, exports its colours and stays SVG in the slide', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }),
  );
  const drawing = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1920' height='1080'%3E%3Cfilter id='f' color-interpolation-filters='sRGB'%3E%3CfeFlood flood-color='%2324af50'/%3E%3C/filter%3E%3Crect width='1920' height='1080' fill='red' filter='url(%23f)'/%3E%3C/svg%3E")`;
  const dialog = await openExportFixture(page, 0.1, drawing);
  // Left as SVG, the filter would run again on every frame drawn.
  await expect(page.locator('canvas .scene')).toHaveCSS('background-image', /^url\("blob:/);
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download file' }).click();
  const path = (await (await downloaded).path())!;
  const pixel = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    path,
    '-vf',
    'format=rgb24,crop=1:1:1000:600',
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-',
  ]);
  for (const [index, expected] of [0x24, 0xaf, 0x50].entries())
    expect(Math.abs(pixel[index] - expected)).toBeLessThan(12);
  const saved = await scene(page);
  expect(saved).toContain('feFlood');
  expect(saved).not.toContain('blob:');
});

test('a prompt accepted mid-export cannot splice new artwork into the MOV', async ({ page }) => {
  const dialog = await openExportFixture(page, 1);
  await dialog.getByRole('button', { name: 'Close export' }).click();
  const next = (await scene(page)).replace('background:#fff', 'background:red');
  let reply!: () => Promise<void>;
  await page.route('**/chat/completions', (route) => {
    reply = () =>
      route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: next } }] } });
  });
  await page.getByRole('button', { name: 'Toggle scene chat' }).click();
  await page
    .getByRole('textbox', { name: 'Describe the scene or a change' })
    .fill('Make the panel red');
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await page.getByRole('button', { name: 'Export slide', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download file' }).click();
  await expect(dialog.getByRole('status')).toHaveText(/Rendering [1-9]\d*%/);
  await reply();
  await expect.poll(() => scene(page)).toContain('background:red');
  await expect(dialog.getByRole('status')).toHaveText(/Rendering/);
  const path = (await (await downloaded).path())!;
  const frames = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    path,
    '-vf',
    'format=rgb24,crop=1:1:64:64',
    '-f',
    'rawvideo',
    '-',
  ]);
  expect(frames).toHaveLength(30 * 3);
  expect(Math.min(...frames)).toBeGreaterThan(245);
  await expect(page.locator('canvas #panel')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
});

test('canceling a running MOV export writes nothing and restores the preview', async ({ page }) => {
  const files: string[] = [];
  page.on('download', (file) => files.push(file.suggestedFilename()));
  const dialog = await openExportFixture(page, 10);
  await dialog.getByRole('radio', { name: '4444 alpha' }).click();
  await dialog.getByRole('button', { name: 'Download file' }).click();
  await expect(dialog.getByRole('status')).toHaveText(/Rendering [1-9]\d*%/);
  await dialog.getByRole('button', { name: 'Cancel export' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Export slide' })).toBeEnabled();
  await expect(page.locator('canvas .scene')).toHaveCSS('background-color', 'rgb(36, 175, 80)');
  expect(files).toEqual([]);
});

test('canceling Save As leaves the portable HTML available for download', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'showSaveFilePicker', {
      value: () => Promise.reject(new DOMException('Canceled', 'AbortError')),
    }),
  );
  const files: string[] = [];
  page.on('download', (file) => files.push(file.suggestedFilename()));
  const dialog = await openExportFixture(page);
  await dialog.getByRole('radio', { name: 'Portable HTML' }).click();
  await dialog.getByRole('button', { name: 'Save As…' }).click();
  await expect(dialog.getByRole('button', { name: 'Download file' })).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  const downloaded = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download file' }).click();
  const html = await readFile((await (await downloaded).path())!, 'utf8');
  expect(html).toContain('data:font/woff2;base64,');
  expect(html).toContain('id="panel"');
  expect(files).toEqual(['Slide 1.html']);
});

test('opening Video preserves stored slide source; preview and export omit only unsupported CSS', async ({
  page,
}) => {
  const original = (await readFile('public/scenes/agent-flow.html', 'utf8')).replace(
    'font-size: 64px;',
    '/* mobile width < 600px */ cursor: none; font-size: 64px;',
  );
  const saved = (html: string) =>
    JSON.stringify(
      { slides: [{ id: 'old', name: 'Saved', html }], open: 'old', lastRate: '30' },
      null,
      2,
    );
  await page.goto('/');
  await page.evaluate((value) => localStorage.setItem('clipper.slides', value), saved(original));
  await page.reload();
  const card = page.getByRole('button', { name: 'Edit slide Saved' });
  await expect(card).toBeVisible();
  const stamped = await scene(page);
  expect(stamped.replace(/ data-layer-id="[a-f\d-]{36}"/g, '')).toBe(original);
  expect(stamped).toContain('data-layer-id=');
  await page.evaluate((value) => localStorage.setItem('clipper.slides', value), saved(stamped));
  await page.reload();
  await expect(card).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('clipper.slides'))).toBe(saved(stamped));
  await card.dblclick();
  const heading = page.locator('canvas #text-heading');
  await expect(heading).toHaveCSS('font-size', '64px');
  await expect(heading).toHaveCSS('position', 'absolute');
  await expect(heading).toHaveCSS('cursor', 'auto');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download slide .html' }).click();
  const exported = await readFile((await (await download).path())!, 'utf8');
  expect(exported).toContain('font-size: 64px;');
  expect(exported).not.toContain('cursor');
  expect(exported).not.toContain('width < 600px');
  await expect(page.getByRole('status').filter({ hasText: 'Not shown in preview' })).toHaveText(
    'Not shown in preview or export: scene CSS',
  );
  await heading.click();
  await page.getByRole('textbox', { name: 'Layer name' }).fill('Heading');
  await expect(
    page.getByText('Unsupported scene CSS. The slide was not changed.', { exact: true }).first(),
  ).toBeVisible();
  expect(await scene(page)).toBe(stamped);
});

test('an opened slide keeps its layers and cadence, and no media reaches the model', async ({
  page,
}) => {
  const still =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
  const source = (await readFile('public/scenes/agent-flow.html', 'utf8'))
    .replace('</style>', `.scene { background: url("${still}") center / cover; }\n</style>`)
    .replace(
      'data-fps="30">',
      `data-fps="24">\n<div id="gif-art" style="background: url(${gif})"></div>`,
    )
    .replace(
      'font-size: 64px;',
      'font-size: 64px; backdrop-filter: blur(40px); background: color-mix(in srgb, white 30%, transparent);',
    );
  expect(source).toContain('gif-art');
  await page.goto('/?agent-test&authoring=html');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const openFile = async (name: string, text: string) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Open slide .html' }).click();
    await (await chooser).setFiles({ name, mimeType: 'text/html', buffer: Buffer.from(text) });
  };
  await openFile('Still.html', source);
  await expect(page.getByRole('button', { name: 'Edit slide Still' })).toBeVisible();
  const heading = page.locator('canvas #text-heading');
  await expect(page.locator('canvas .scene')).toHaveCSS('background-image', `url("${still}")`);
  await expect(heading).toHaveCSS('backdrop-filter', 'blur(40px)');
  await expect(heading).toHaveCSS('background-color', 'color(srgb 1 1 1 / 0.3)');
  await expect(page.getByRole('status').filter({ hasText: 'Not shown in preview' })).toHaveText(
    'Not shown in preview or export: scene CSS',
  );
  expect(await scene(page)).toContain('data-fps="24"');

  // The whole scene goes out with short names in place of the still and the omitted GIF.
  let sent = '';
  await page.route('**/chat/completions', (route) => {
    sent = route.request().postData() ?? '';
    const echoed = /```html\\n([\s\S]*?)\\n```/.exec(sent)![1]!;
    const content = JSON.parse(`"${echoed}"`).replace('font-size: 64px;', 'font-size: 72px;');
    return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
  });
  await act(page, 'Toggle scene chat', 'press');
  await page
    .getByRole('textbox', { name: 'Describe the scene or a change' })
    .fill('Bigger heading');
  await page.getByRole('button', { name: 'Send prompt' }).click();
  // The restored reply still holds the GIF the stage cannot draw, so it is refused as before.
  await expect(page.locator('.ig-prompt .ig-note')).toContainText(/unsupported.*CSS.*not changed/i);
  expect(sent).toContain('clipper-still-1');
  expect(sent).not.toMatch(/base64|R0lGOD|iVBORw/);
  expect(await scene(page)).toContain(still);

  // The download opens back with the same layer identities, so its keyframes still apply.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download slide .html' }).click();
  const packed = await readFile((await (await download).path())!, 'utf8');
  expect(packed).toContain('Fonts embedded by Clipper');
  await openFile('Again.html', packed);
  await expect(page.getByRole('button', { name: 'Edit slide Again' })).toBeVisible();
  const reopened = await scene(page);
  const ids = (html: string) => [...html.matchAll(/data-layer-id="([^"]+)"/g)].map((m) => m[1]);
  expect(ids(packed).length).toBeGreaterThan(0);
  expect(ids(reopened)).toEqual(ids(packed));
  expect(reopened).toContain(still);
  expect(reopened).toContain('data-fps="24"');
  expect(reopened).not.toMatch(/http-equiv|Fonts embedded by Clipper/);
  await expect(page.getByText('Not shown in preview', { exact: false })).toHaveCount(0);

  // Two layers claiming one identity would share keyframes and Inspector edits: refused.
  const [first] = ids(packed);
  const shared = packed.replace(/(data-layer-id=")[^"]+/g, `$1${first}`);
  await openFile('Shared.html', shared);
  await expect(page.getByText(/Conflicting layer identity/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit slide Shared' })).toHaveCount(0);
});

test('a layer edit on a pictured layer reaches the model with a short name for the picture', async ({
  page,
}) => {
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const source = (await readFile('public/scenes/agent-flow.html', 'utf8')).replace(
    '#text-step-2 {',
    `#text-step-2 {\n        background: url("${png}") center / cover;`,
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open slide .html' }).click();
  await (
    await chooser
  ).setFiles({ name: 'Pictured.html', mimeType: 'text/html', buffer: Buffer.from(source) });
  const word = page.locator('canvas #text-step-2');
  await expect(word).toHaveCSS('background-image', `url("${png}")`);
  await act(page, 'Toggle scene chat', 'press');
  await page.getByRole('textbox', { name: 'Describe the scene or a change' }).fill('Rename it');
  await page.getByRole('button', { name: 'Pick element' }).click();
  await word.click();
  await page.getByRole('button', { name: 'Add to prompt' }).click();
  const sent: string[] = [];
  await page.route('**/chat/completions', (route) => {
    sent.push(route.request().postData() ?? '');
    return route.fulfill({
      json: { choices: [{ message: { role: 'assistant', content: '{"text":"Renamed"}' } }] },
    });
  });
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect(word).toHaveText('Renamed');
  expect(sent).toHaveLength(1);
  const payload = JSON.parse(JSON.parse(sent[0]!).messages.at(-1).content);
  expect(payload.rule).toContain('url("clipper-still-1")');
  expect(sent[0]).not.toMatch(/base64|iVBORw/);
});

test('a lossy prompt reply is refused without changing the scene or its history', async ({
  page,
}) => {
  await page.goto('/?agent-test&authoring=html');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const heading = page.locator('canvas #text-heading');
  await expect(heading).toHaveCSS('font-size', '64px');
  const before = await scene(page);
  let content = '';
  await page.route('**/chat/completions', (route) =>
    route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } }),
  );
  await act(page, 'Toggle scene chat', 'press');
  for (const [proposal, reason] of [
    [
      before.replace('font-size: 64px;', 'font-size: 64px; cursor: none;'),
      /unsupported.*CSS.*not changed/i,
    ],
    [
      '<style>body{color:rgb(123,45,67)}</style><main class="scene"><p>Inherits page color</p></main>',
      /color.*\.scene/i,
    ],
    [
      '<style>/* class="scene" */ .scene-title{color:green}</style><title>No artwork</title>',
      /scene root/i,
    ],
  ] as const) {
    content = proposal;
    await page
      .getByRole('textbox', { name: 'Describe the scene or a change' })
      .fill('Update the heading');
    await page.getByRole('button', { name: 'Send prompt' }).click();
    await expect(page.locator('.ig-prompt .ig-note')).toContainText(reason);
    expect(await scene(page)).toBe(before);
    await expect(heading).toHaveCSS('font-size', '64px');
  }
  await expect(page.getByRole('button', { name: 'Undo prompt change' })).toBeDisabled();
});

test('imported scene artwork and its portable HTML make no external requests', async ({
  page,
  context,
}) => {
  const external = 'https://assets.invalid/scene';
  const requests: string[] = [];
  await context.route(`${external}**`, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.route('**/scenes/agent-flow.html', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<link rel="stylesheet" href="${external}.css"><meta http-equiv="refresh" content="0;url=${external}.html">
      <style>@import "${external}.css";</style><style>.scene { width:1920px; height:1080px; color:green }</style>
      <main class="scene"><p id="text-heading" style="background:image-set('${external}.png' 1x)">Local title</p>
      <img srcset="${external}.png 1x"><video poster="${external}.jpg"></video>
      <svg><image href="${external}.svg"/><path stroke="url(${external}.svg)"/></svg></main>`,
    }),
  );
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  await expect(page.locator('canvas #text-heading')).toHaveCSS('color', 'rgb(0, 128, 0)');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download slide .html' }).click();
  const html = await readFile((await (await download).path())!, 'utf8');
  expect(html).not.toContain(external);
  const url = await page.evaluate(
    (text) => URL.createObjectURL(new Blob([text], { type: 'text/html' })),
    html,
  );
  await page.goto(url);
  await expect(page.locator('#text-heading')).toHaveCSS('color', 'rgb(0, 128, 0)');
  await expect(page.locator('head > meta').first()).toHaveAttribute(
    'content',
    /default-src 'none'/,
  );
  expect(requests).toEqual([]);
});

test('Save As reports a denied write and can retry to the selected file', async ({ page }) => {
  await page.addInitScript(() => {
    let first = true;
    Object.defineProperty(window, 'showSaveFilePicker', {
      value: async ({ suggestedName }: { suggestedName: string }) => {
        if (!navigator.userActivation.isActive) throw new Error('Picker lost its activation.');
        if (first) {
          first = false;
          return {
            createWritable: () =>
              Promise.reject(new DOMException('File write failed.', 'AbortError')),
          };
        }
        const dir = await navigator.storage.getDirectory();
        return dir.getFileHandle(suggestedName, { create: true });
      },
    });
  });
  const dialog = await openExportFixture(page);
  await dialog.getByRole('radio', { name: 'Portable HTML' }).click();
  await dialog.getByRole('textbox', { name: 'Filename' }).fill('Saved slide.html');
  const saveAs = dialog.getByRole('button', { name: 'Save As…' });
  await saveAs.click();
  await expect(dialog.getByRole('alert')).toHaveText('File write failed.');
  await saveAs.click();
  await expect(dialog).toBeHidden();
  const file = await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle('Saved slide.html');
    return (await handle.getFile()).text();
  });
  expect(file).toContain('id="panel"');
  expect(file).toContain('data:font/woff2;base64,');
});

test('a slide is one clip in the media pool: a double-click opens it, and a removal can be undone', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  const unsupported = page.getByText('needs a browser with HTML-in-Canvas');
  await expect(unsupported.or(page.getByText('This project has no slides yet.'))).toBeVisible();
  test.skip(await unsupported.isVisible(), 'this Chrome cannot draw HTML into a canvas');
  await act(page, 'New slide', 'press');
  await expect(page.getByRole('listbox', { name: 'Layers' })).toBeVisible();

  await page.getByRole('radio', { name: 'Video' }).click();
  const card = page.locator('.slide-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Slide 1');
  await expect(card).toContainText('300 frames');

  await card.dblclick();
  await expect(page.getByRole('listbox', { name: 'Layers' })).toBeVisible();
  await expect(page.locator('.ig-name')).toHaveText('Slide 1');

  await page.getByRole('radio', { name: 'Video' }).click();
  await page.getByRole('button', { name: 'Remove slide Slide 1' }).click();
  await expect(card).toHaveCount(0);
  await page.locator('[data-slot="toast-action"]').click();
  await expect(card).toHaveCount(1);
  // The keyboard's way in: Enter on the slide's name.
  await page.getByRole('button', { name: 'Edit slide Slide 1' }).press('Enter');
  await expect(page.locator('.ig-name')).toHaveText('Slide 1');
});

test('a prompt can target one of two identically named layers without changing its identity', async ({
  page,
}) => {
  await page.goto('/?agent-test&authoring=html');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  test.skip(
    await page.getByText('needs a browser with HTML-in-Canvas').isVisible(),
    'HTML-in-Canvas required',
  );
  await act(page, 'New slide', 'press');
  const first = page.locator('canvas #text-step-1');
  const second = page.locator('canvas #text-step-2');
  for (const layer of [first, second]) {
    await act(page, 'Layers', 'setValue', await layer.getAttribute('data-layer-id'));
    await act(page, 'Layer name', 'setValue', 'Step title');
  }
  const uid = await second.getAttribute('data-layer-id');
  const before = await scene(page);
  let sent = '';
  let response = before
    .replace('>Act</p>', '>Investigate</p>')
    .replace('</main>', '<p id="text-caption">Next</p></main>');
  await page.route('**/chat/completions', (route) => {
    sent = route.request().postDataJSON().messages.at(-1).content;
    return route.fulfill({
      json: { choices: [{ message: { role: 'assistant', content: response } }] },
    });
  });
  const ask = async (request: string) => {
    await page.getByRole('textbox', { name: 'Describe the scene or a change' }).fill(request);
    await page.getByRole('button', { name: 'Send prompt' }).click();
  };
  await act(page, 'Toggle scene chat', 'press');
  await ask('Change this Step title to Investigate and add a caption');
  await expect(second).toHaveText('Investigate');
  expect(sent).toContain(`Selected layer (data-layer-id): ${uid}`);
  expect(sent).toContain(before);
  await expect(first).toHaveText('Understand');
  await expect(second).toHaveAttribute('data-layer-id', uid!);
  const ids = await page
    .locator('canvas .scene [id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-layer-id')));
  expect(ids).not.toContain(null);
  expect(new Set(ids).size).toBe(ids.length);
  const accepted = await scene(page);
  response = accepted.replace(`id="text-caption"`, `id="text-step-2"`);
  await ask('Make another edit');
  await expect(
    page.getByRole('status').filter({ hasText: 'Conflicting layer identity' }),
  ).toBeVisible();
  expect(await scene(page)).toBe(accepted);
  await act(page, 'Layers', 'setValue', await first.getAttribute('data-layer-id'));
  let release!: () => Promise<void>;
  await page.route('**/chat/completions', (route) => {
    release = () =>
      route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: accepted } }] } });
  });
  await ask('Change the heading again');
  await act(page, 'Layer text', 'setValue', 'QA edit');
  await release();
  await expect(page.locator('.ig-prompt .ig-note')).toContainText('The slide changed');
  await expect(page.getByRole('button', { name: 'Undo prompt change' })).toBeDisabled();
  await expect(first).toHaveText('QA edit');
  await expect(second).toHaveText('Investigate');
});

test('a whole-slide prompt cannot overwrite edits made after remounting the editor', async ({
  page,
}) => {
  await page.goto('/?agent-test&authoring=html');
  const infographics = page.getByRole('radio', { name: 'Infographics' });
  await infographics.click();
  await act(page, 'New slide', 'press');
  const text = page.locator('canvas #text-step-2');
  await expect(text).toHaveText('Act');
  const content = (await scene(page)).replace('>Act</p>', '>Mock reply</p>');
  let release!: () => Promise<void>;
  await page.route('**/chat/completions', (route) => {
    release = () =>
      route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
  });
  await act(page, 'Toggle scene chat', 'press');
  await page.getByRole('textbox', { name: 'Describe the scene or a change' }).fill('Change Act');
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect.poll(() => Boolean(release)).toBe(true);
  await page.getByRole('radio', { name: 'Video' }).click();
  await infographics.click();
  await act(page, 'Layers', 'setValue', await text.getAttribute('data-layer-id'));
  await act(page, 'Layer text', 'setValue', 'Keep this edit');
  await expect(text).toHaveText('Keep this edit');
  await release();
  const refused = page.getByRole('listitem', { name: /the slide changed/i });
  await expect(refused.or(text.filter({ hasText: 'Mock reply' }))).toBeVisible();
  await expect(text).toHaveText('Keep this edit');
});

test('clicking to select a layer updates the cursor without another pointer move', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await page.getByRole('button', { name: 'New slide' }).click();
  const canvas = page.getByLabel('Scene', { exact: true });
  const at = (await canvas.locator('#text-heading').boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await expect(canvas).toHaveCSS('cursor', 'default');
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('.ig-handle[data-grip="se"]')).toBeVisible();
  await expect(canvas).toHaveCSS('cursor', 'move');
});

test('handles resize the selected layer, a drag moves it, and Inspector names scrub', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const layer = page.locator('canvas #shape-box-1');
  await act(page, 'Layers', 'setValue', await layer.getAttribute('data-layer-id'));
  const rule = async (id = 'shape-box-1') =>
    new RegExp(`#${id} \\{([^}]*)\\}`).exec(await scene(page))?.[1] ?? '';
  const box = async () => (await layer.boundingBox())!;
  const grip = (name: string) => page.locator(`.ig-handle[data-grip="${name}"]`);
  const drag = async (name: string, dx: number, dy: number, shift = false) => {
    const at = (await grip(name).boundingBox())!;
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2 + dx, at.y + at.height / 2 + dy, { steps: 6 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
  const css = (await page.getByLabel('Scene', { exact: true }).boundingBox())!.width / 1920; // → CSS px per scene px
  const start = await box();
  await expect(grip('se')).toBeVisible();
  await expect(page.locator('.ig-handle')).toHaveCount(8);

  // The text overlays the shape in this template, so the pointer hits the text layer first.
  const overlay = page.locator('canvas #text-step-1');
  await act(page, 'Layers', 'setValue', await overlay.getAttribute('data-layer-id'));
  const canvas = page.getByLabel('Scene', { exact: true });
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await expect(canvas).toHaveCSS('cursor', 'move');
  const other = (await page.locator('canvas #shape-box-2').boundingBox())!;
  await page.mouse.move(other.x + other.width / 5, other.y + other.height / 4);
  await expect(canvas).toHaveCSS('cursor', 'default');
  await canvas.hover({ position: { x: 5, y: 5 } });
  await expect(canvas).toHaveCSS('cursor', 'default');
  await act(page, 'Layers', 'setValue', await layer.getAttribute('data-layer-id'));
  await grip('se').hover();
  await expect(grip('se')).toHaveCSS('cursor', 'nwse-resize');

  // A corner changes width and height; the opposite corner stays where it was.
  await drag('se', 60 * css, 30 * css);
  await expect.poll(async () => (await box()).width).toBeCloseTo(start.width + 60 * css, 0);
  expect((await box()).height).toBeCloseTo(start.height + 30 * css, 0);
  expect((await box()).x).toBeCloseTo(start.x, 0);
  expect(await rule()).toMatch(/width: 300px[\s\S]*height: 270px/);
  expect(await rule()).not.toContain('scale:');
  await act(page, 'Undo layer action', 'press');
  await expect.poll(async () => (await box()).width).toBeCloseTo(start.width, 0);

  // Shift on a corner keeps the proportion; a drag never goes under 40 px.
  await drag('se', 60 * css, 0, true);
  await expect.poll(rule).toMatch(/width: 300px[\s\S]*height: 300px/);
  await drag('e', -400 * css, 0);
  await expect.poll(rule).toContain('width: 40px');
  await act(page, 'Undo layer action', 'press');

  // On a layer scaled in the Inspector, the left edge follows the pointer and the right stays put.
  const unscaled = await box();
  await act(page, 'Layer scale', 'setValue', 140);
  await expect(layer).toHaveCSS('scale', '1.4');
  const scaled = await box();
  expect(scaled.x + scaled.width / 2).toBeCloseTo(unscaled.x + unscaled.width / 2, 0);
  expect(scaled.y + scaled.height / 2).toBeCloseTo(unscaled.y + unscaled.height / 2, 0);
  await drag('w', -42 * css, 0);
  await expect.poll(async () => (await box()).x).toBeCloseTo(scaled.x - 42 * css, 0);
  expect((await box()).x + (await box()).width).toBeCloseTo(scaled.x + scaled.width, 0);
  expect(await rule()).toContain('width: 330px');

  // Dragging sideways on a name scrubs its number.
  const name = page.getByLabel('Inspector').locator('.ig-param-label').filter({ hasText: /^h$/ });
  const at = (await name.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 40, at.y + at.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => Number(/height: (\d+)px/.exec(await rule())?.[1]))
    .toBeGreaterThan(300);

  // A text layer's height follows its words: no top or bottom handle, and corners change width.
  const text = page.locator('canvas #text-label-1');
  await act(page, 'Layers', 'setValue', await text.getAttribute('data-layer-id'));
  await expect(page.locator('.ig-handle')).toHaveCount(6);
  await expect(grip('n')).toHaveCount(0);
  await drag('se', 40 * css, 40 * css);
  await expect.poll(() => rule('text-label-1')).toContain('width: 340px');
  expect(await rule('text-label-1')).not.toContain('height:');

  // A drag on the layer itself moves it.
  const before = (await text.boundingBox())!;
  const grab = async (dx: number, dy: number) => {
    const b = (await text.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 6 });
    await page.mouse.up();
  };
  await grab(50 * css, 20 * css);
  await expect.poll(async () => (await text.boundingBox())!.x).toBeCloseTo(before.x + 50 * css, 0);
  expect((await text.boundingBox())!.y).toBeCloseTo(before.y + 20 * css, 0);

  // An animated position takes a keyframe at the playhead instead of a declaration.
  await act(page, 'Scene frame', 'setValue', 250);
  await act(page, 'Toggle text-label-1 properties', 'press');
  await act(page, 'Key text-label-1 position', 'press');
  await act(page, 'Scene frame', 'setValue', 280);
  await grab(0, 30 * css);
  await expect(
    page.getByRole('button', { name: 'Seek text-label-1 position keyframe at frame 280' }),
  ).toBeVisible();
});

test('Inspector geometry follows keyframes and the scene pivot, scrubs undo in one step, and Record move owns the handles', async ({
  page,
}) => {
  // No entrance on the square, so one shift can keep its whole path.
  const source = (await readFile('public/scenes/agent-flow.html', 'utf8')).replace(
    /#shape-box-2 \{([^}]*)animation-name: pop;/,
    '#shape-box-2 {\n        transform-origin: 0 0;\n        rotate: 45deg;$1',
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open slide .html' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'Pivot.html',
    mimeType: 'text/html',
    buffer: Buffer.from(source),
  });
  await expect(page.getByRole('button', { name: 'Edit slide Pivot' })).toBeVisible();
  const rule = async (id: string) =>
    new RegExp(`#${id} \\{([^}]*)\\}`).exec(await scene(page))?.[1] ?? '';
  const select = async (id: string) =>
    act(
      page,
      'Layers',
      'setValue',
      await page.locator(`canvas #${id}`).getAttribute('data-layer-id'),
    );
  const undo = page.getByRole('button', { name: 'Undo layer action' });

  // Scale keeps the scene's own pivot, so a 1% step barely moves the rotated square.
  const square = page.locator('canvas #shape-box-2');
  await select('shape-box-2');
  const centre = async () => {
    const b = (await square.boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  // A scale keyed around the corner pivot is refused before the scene changes.
  await act(page, 'Scene frame', 'setValue', 250);
  await act(page, 'Toggle shape-box-2 properties', 'press');
  await act(page, 'Key shape-box-2 scale', 'press');
  const keyed = await scene(page);
  await act(page, 'Layer scale', 'setValue', 150);
  expect(await scene(page)).toBe(keyed);
  await expect(
    page
      .getByRole('region', { name: 'Notifications' })
      .getByText('Scale is animated around another pivot'),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Seek shape-box-2 scale keyframe at frame 250' })
    .press('Delete');

  // 100 to 200% grows about the visible centre, at every keyed frame, whatever the scene's pivot.
  await act(page, 'Key shape-box-2 position', 'press');
  await act(page, 'Scene frame', 'setValue', 280);
  await act(page, 'Layer X', 'setValue', 900);
  const centres = async () => {
    const out = [];
    for (const frame of [250, 280]) {
      await act(page, 'Scene frame', 'setValue', frame);
      out.push(...(await centre()));
    }
    return out;
  };
  const before = await centres();
  await act(page, 'Layer scale', 'setValue', 200);
  await expect.poll(() => rule('shape-box-2')).toMatch(/transform-origin: center[\s\S]*scale: 2/);
  const after = await centres();
  for (const [i, v] of before.entries()) expect(after[i]).toBeCloseTo(v, 0);
  await act(page, 'Scene frame', 'setValue', 299);

  // Height stops at the 40 px floor.
  await select('shape-box-1');
  await act(page, 'Layer height', 'setValue', 15);
  await expect.poll(() => rule('shape-box-1')).toContain('height: 40px');

  // A scrub is one Undo step.
  await act(page, 'Layer height', 'setValue', 240);
  const name = page.getByLabel('Inspector').locator('.ig-param-label').filter({ hasText: /^w$/ });
  const at = (await name.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 40, at.y + at.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => rule('shape-box-1')).toContain('width: 260px');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect.poll(() => rule('shape-box-1')).not.toContain('width: 260px');
  // Only the scrub went back: the height set before it stays.
  expect(await rule('shape-box-1')).toContain('height: 240px');

  // A click on a handle past the canvas edge changes nothing.
  await select('shape-box-3');
  await act(page, 'Layer width', 'setValue', 540);
  await expect.poll(() => rule('shape-box-3')).toContain('width: 540px');
  const east = (await page.locator('.ig-handle[data-grip="e"]').boundingBox())!;
  expect(east.x).toBeGreaterThan(
    (await page.getByLabel('Scene', { exact: true }).boundingBox())!.x +
      (await page.getByLabel('Scene', { exact: true }).boundingBox())!.width,
  );
  await page.mouse.click(east.x + east.width / 2, east.y + east.height / 2);
  await page.waitForTimeout(200);
  expect(await rule('shape-box-3')).toContain('width: 540px');
  await select('shape-box-1');

  // With position and scale keyed, x and scale write keys at the playhead and show the keyed values.
  await act(page, 'Scene frame', 'setValue', 250);
  await act(page, 'Toggle shape-box-1 properties', 'press');
  await act(page, 'Key shape-box-1 position', 'press');
  await act(page, 'Key shape-box-1 scale', 'press');
  await act(page, 'Scene frame', 'setValue', 280);
  await act(page, 'Layer X', 'setValue', 600);
  await act(page, 'Layer scale', 'setValue', 150);
  for (const lane of ['position', 'scale'])
    await expect(
      page.getByRole('button', { name: `Seek shape-box-1 ${lane} keyframe at frame 280` }),
    ).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Layer X' })).toHaveValue('600');
  await expect(page.getByRole('textbox', { name: 'Layer scale' })).toHaveValue('150');

  // Record move takes a drag that starts where a handle would be, and records the move.
  const label = page.locator('canvas #text-label-1');
  await select('text-label-1');
  await page.getByRole('button', { name: 'Record move' }).click();
  await page.getByLabel('Arrival frame').fill('180');
  const b = (await label.boundingBox())!;
  await page.mouse.move(b.x + b.width - 3, b.y + b.height - 3);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width + 40, b.y + b.height + 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Record move' })).toBeVisible();
  expect(await rule('text-label-1')).not.toContain('width:');
  await act(page, 'Toggle text-label-1 properties', 'press');
  await expect(
    page.getByRole('button', { name: 'Seek text-label-1 position keyframe at frame 180' }),
  ).toBeVisible();
});

test('a picture layer has a brightness row that filters the stage, and other layers have none', async ({
  page,
}) => {
  const still =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const source = (await readFile('public/scenes/agent-flow.html', 'utf8')).replace(
    '#shape-box-1 {',
    `#shape-box-1 {\n        background: url("${still}") center / cover;`,
  );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open slide .html' }).click();
  await (
    await chooser
  ).setFiles({ name: 'Photo.html', mimeType: 'text/html', buffer: Buffer.from(source) });
  await expect(page.getByRole('button', { name: 'Edit slide Photo' })).toBeVisible();
  const photo = page.locator('canvas #shape-box-1');
  const plain = page.locator('canvas #shape-box-2');
  const brightness = page.getByRole('textbox', { name: 'Layer brightness' });

  await act(page, 'Layers', 'setValue', await plain.getAttribute('data-layer-id'));
  await expect(page.getByRole('textbox', { name: 'Layer width' })).toBeVisible();
  await expect(brightness).toHaveCount(0);

  await act(page, 'Layers', 'setValue', await photo.getAttribute('data-layer-id'));
  await expect(brightness).toHaveValue('100');
  await act(page, 'Layer brightness', 'setValue', 150);
  await expect(photo).toHaveCSS('filter', 'brightness(1.5)');
  expect(/#shape-box-1 \{([^}]*)\}/.exec(await scene(page))?.[1]).toContain(
    'filter: brightness(150%)',
  );
  await expect(brightness).toHaveValue('150');
});

test('Inspector scale refuses a corner pivot that a CSS animation turns', async ({ page }) => {
  const source = (await readFile('public/scenes/agent-flow.html', 'utf8'))
    .replace(
      '@keyframes pop {',
      '@keyframes spin {\n        from {\n          rotate: 0deg;\n        }\n      }\n      @keyframes pop {',
    )
    .replace(
      /#shape-box-2 \{([^}]*)animation-name: pop;/,
      '#shape-box-2 {\n        transform-origin: 0 0;\n        rotate: 45deg;$1animation-name: spin;',
    );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open slide .html' }).click();
  await (
    await chooser
  ).setFiles({ name: 'Spin.html', mimeType: 'text/html', buffer: Buffer.from(source) });
  await expect(page.getByRole('button', { name: 'Edit slide Spin' })).toBeVisible();
  const square = page.locator('canvas #shape-box-2');
  const centreAt = async (frame: number) => {
    await act(page, 'Scene frame', 'setValue', frame);
    const b = (await square.boundingBox())!;
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  await act(page, 'Layers', 'setValue', await square.getAttribute('data-layer-id'));
  const entrance = await centreAt(115);
  expect(entrance).not.toEqual(await centreAt(140));
  const before = await scene(page);
  await act(page, 'Layer scale', 'setValue', 110);
  await expect(page.getByText('Scale is animated around another pivot')).toBeVisible();
  expect(await scene(page)).toBe(before);
  expect(await centreAt(115)).toEqual(entrance);
});

test('brightness reads any syntax, keeps other filters, shows under a gradient and undoes a scrub in one step', async ({
  page,
}) => {
  const still =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const source = (await readFile('public/scenes/agent-flow.html', 'utf8'))
    .replace(
      '#shape-box-1 {',
      `#shape-box-1 {\n        background: linear-gradient(#0008, #0008), url("${still}") center / cover;\n        filter: blur(2px) brightness(calc(100% + 20%));`,
    )
    .replace('.box {', '.box {\n        filter: blur(2px) brightness(1.2);')
    .replace(
      '#shape-box-3 {',
      `#shape-box-3 {\n        background: url("${still}") center / cover;`,
    );
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open slide .html' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'Graded.html',
    mimeType: 'text/html',
    buffer: Buffer.from(source),
  });
  await expect(page.getByRole('button', { name: 'Edit slide Graded' })).toBeVisible();
  const photo = page.locator('canvas #shape-box-1');
  const rule = async () => /#shape-box-1 \{([^}]*)\}/.exec(await scene(page))?.[1] ?? '';
  const brightness = page.getByRole('textbox', { name: 'Layer brightness' });
  await act(page, 'Layers', 'setValue', await photo.getAttribute('data-layer-id'));
  await expect(brightness).toHaveValue('120');

  await act(page, 'Layer brightness', 'setValue', 150);
  await expect.poll(rule).toContain('filter: blur(2px) brightness(150%)');
  await expect(photo).toHaveCSS('filter', 'blur(2px) brightness(1.5)');

  const name = page
    .getByLabel('Inspector')
    .locator('.ig-param-label')
    .filter({ hasText: /^brightness$/ });
  const at = (await name.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 20, at.y + at.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(rule).toContain('filter: blur(2px) brightness(160%)');
  const undo = page.getByRole('button', { name: 'Undo layer action' });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect.poll(rule).toContain('filter: blur(2px) brightness(150%)');

  // A filter from the layer's classes is the start of its own.
  const boxed = page.locator('canvas #shape-box-3');
  await act(page, 'Layers', 'setValue', await boxed.getAttribute('data-layer-id'));
  await expect(brightness).toHaveValue('120');
  await act(page, 'Layer brightness', 'setValue', 150);
  await expect(boxed).toHaveCSS('filter', 'blur(2px) brightness(1.5)');
});

// Three routes to a slide behind one style-guide check.
const authoredText = (id: string, text: string, size: number, top: number) => ({
  id,
  text,
  left: 100,
  top,
  style: { 'font-size': `${size}px`, 'font-weight': '700', color: '#ffffff' },
});
const authored = (caption: number) => [
  { op: 'stage', clear: true, seconds: 1, background: '#101820' },
  { op: 'text', ...authoredText('text-heading', 'Proof first', 120, 200) },
  { op: 'text', ...authoredText('text-caption', 'Then the answer', caption, 500) },
  {
    op: 'animate',
    layer: 'text-heading',
    property: 'reveal',
    keys: [
      { frame: 0, value: 0 },
      { frame: 15, value: 100 },
    ],
  },
];
// The same slide as each route's model would write it.
const AUTHORED = {
  html: (caption: number) => `<!doctype html><html><head><style>
.scene { position: relative; width: 1920px; height: 1080px; background: #101820; color: #ffffff; font-family: 'Inter', sans-serif; font-weight: 700; }
#text-heading { position: absolute; margin: 0; left: 100px; top: 200px; font-size: 120px; clip-path: inset(0 0% 0 0); animation: wipe 0.5s both; }
#text-caption { position: absolute; left: 100px; top: 500px; font-size: ${caption}px; }
@keyframes wipe { from { clip-path: inset(0 100% 0 0); } }
</style></head><body><main class="scene" data-duration="1" data-fps="30"><p id="text-heading">Proof first</p><p id="text-caption">Then the answer</p></main></body></html>`,
  operations: (caption: number) => JSON.stringify({ operations: authored(caption) }),
  script: (caption: number) =>
    `for (const { op, ...args } of ${JSON.stringify(authored(caption))}) ({ stage, text, animate })[op](args);`,
};

for (const route of ['html', 'operations', 'script'] as const)
  test(`the ${route} route repairs a refused draft, undoes in one step, survives a reload and exports what the preview shows`, async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }),
    );
    // JSON operations are what the plain address gives.
    await page.goto(route === 'operations' ? '/?agent-test' : `/?agent-test&authoring=${route}`);
    await page.getByRole('radio', { name: 'Infographics' }).click();
    await act(page, 'New slide', 'press');
    await expect(page.locator('canvas #text-heading')).toBeVisible();
    const before = await scene(page);
    const sent: string[] = [];
    let captions = [200, 120, 119.5]; // larger, equal, then smaller
    await page.route('**/chat/completions', (request) => {
      sent.push(request.request().postData() ?? '');
      const content = AUTHORED[route](captions[Math.min(sent.length, captions.length) - 1]!);
      return request.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
    });
    await act(page, 'Toggle scene chat', 'press');
    const prompt = page.getByRole('textbox', { name: 'Describe the scene or a change' });
    const status = page.getByRole('region', { name: 'Scene prompt' }).getByRole('status');
    await prompt.fill('Make a slide');
    await page.getByRole('button', { name: 'Send prompt' }).click();
    await expect(status).toContainText('Scene updated.');
    expect(sent).toHaveLength(3);
    // The repair names the layers, frames and sizes, then what would fix them.
    expect(sent[1]).toContain('frames 1-29: expected text-heading larger than text-caption');
    expect(sent[1]).toContain('measured 120px against 200px');
    expect(sent[1]).toContain('Hint: On those frames, make text-heading larger');
    const after = await scene(page);
    expect(after).toContain('Proof first');
    expect(after).not.toMatch(/<script|onload/);

    const undo = page.getByRole('button', { name: 'Undo', exact: false }).first();
    await undo.click();
    await expect.poll(() => scene(page)).toBe(before);

    // Every attempt fails: the slide keeps its exact text.
    captions = [200];
    sent.length = 0;
    await prompt.fill('Again');
    await page.getByRole('button', { name: 'Send prompt' }).click();
    await expect(status).toContainText('The slide was not changed.');
    expect(sent).toHaveLength(3);
    expect(await scene(page)).toBe(before);

    captions = [60];
    sent.length = 0;
    await page.getByRole('button', { name: 'Send prompt' }).click();
    await expect(status).toContainText('Scene updated.');
    const kept = await scene(page);
    await page.reload();
    await page.getByRole('radio', { name: 'Infographics' }).click();
    await expect(page.locator('canvas #text-heading')).toHaveText('Proof first');
    expect(await scene(page)).toBe(kept);

    // Halfway through the reveal, the exported frame is the frame the preview holds there.
    await act(page, 'Scene frame', 'setValue', 5);
    const inset = await page
      .locator('canvas #text-heading')
      .evaluate((el) => Number(/([\d.]+)%/.exec(getComputedStyle(el).clipPath)?.[1]));
    expect(inset).toBeGreaterThan(5);
    const edge = await page.locator('canvas #text-heading').evaluate((el) => {
      const { offsetLeft, offsetWidth } = el as HTMLElement;
      return offsetLeft + offsetWidth;
    });
    await page.getByRole('button', { name: 'Export slide', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export slide' });
    await dialog.getByRole('radio', { name: '4444 alpha', exact: true }).click();
    const downloaded = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download file' }).click();
    const path = (await (await downloaded).path())!;
    const alpha = execFileSync(
      'ffmpeg',
      [
        ...['-v', 'error', '-i', path, '-vf', 'select=eq(n\\,5),format=rgba,crop=1920:140:0:200'],
        ...['-frames:v', '1', '-f', 'rawvideo', '-'],
      ],
      { maxBuffer: 4 * 1920 * 1080 },
    );
    const lit = Array.from({ length: 1920 }, (_, x) =>
      Array.from({ length: 140 }, (_, y) => alpha[(y * 1920 + x) * 4 + 3]! > 128).some(Boolean),
    );
    const right = lit.lastIndexOf(true);
    const mask = 100 + (edge - 100) * (1 - inset / 100);
    expect(right).toBeLessThanOrEqual(mask + 1);
    expect(right).toBeGreaterThan(mask - 60); // at most one letter gap before the mask's edge
  });

test('the html route names the CSS it refused, so a repair can remove it', async ({ page }) => {
  await page.goto('/?agent-test&authoring=html');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const bad = AUTHORED.html(60).replace(
    '@keyframes',
    '#text-caption { cursor: none; color: #ffffff; } #text-caption:hover { left: 0; }\n@keyframes',
  );
  const sent: string[] = [];
  await page.route('**/chat/completions', (request) => {
    sent.push(request.request().postData() ?? '');
    const content = sent.length === 1 ? bad : AUTHORED.html(60);
    return request.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
  });
  await act(page, 'Toggle scene chat', 'press');
  await page.getByRole('textbox', { name: 'Describe the scene or a change' }).fill('Make a slide');
  await page.getByRole('button', { name: 'Send prompt' }).click();
  await expect(
    page.getByRole('region', { name: 'Scene prompt' }).getByRole('status'),
  ).toContainText('Scene updated.');
  expect(sent[1]).toContain('Not supported: cursor: none; #text-caption:hover.');
  expect(sent[1]).toContain('Hint: Remove or rewrite what is listed.');
});

test('a resize that parts a number from its unit is sent back, and an odd colour is only reported', async ({
  page,
}) => {
  await page.goto('/?agent-test');
  await page.getByRole('radio', { name: 'Infographics' }).click();
  await act(page, 'New slide', 'press');
  const curve = { left: 100, top: 700, width: 1700, height: 300, path: 'M0 300 L1700 0' };
  const resize = (top: number) => [
    { op: 'style', layer: 'text-stat-1', style: { 'font-size': '240px', top: `${top}px` } },
  ];
  // At line-height 1 the baseline is 0.864 of the type size under the top.
  const tight = (id: string, text: string, size: number, top: number) => {
    const layer = authoredText(id, text, size, top);
    return { op: 'text', ...layer, style: { ...layer.style, 'line-height': '1' } };
  };
  const replies = [
    [
      { op: 'stage', clear: true, seconds: 1, background: '#101820' },
      { op: 'text', ...authoredText('text-heading', 'Growth', 260, 60) },
      tight('text-stat-1', '500%', 200, 400),
      { ...tight('text-note-1', 'gypsy', 60, 521), left: 760 },
      { op: 'line', id: 'line-curve-1', ...curve, color: '#ffffff', thickness: 6 },
    ],
    resize(400),
    resize(366),
    [{ op: 'style', layer: 'text-heading', style: { color: '#ffe27a' } }],
  ];
  const sent: string[] = [];
  await page.route('**/chat/completions', (request) => {
    sent.push(request.request().postData() ?? '');
    const content = JSON.stringify({ operations: replies[sent.length - 1] });
    return request.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
  });
  await act(page, 'Toggle scene chat', 'press');
  const prompt = page.getByRole('textbox', { name: 'Describe the scene or a change' });
  const status = page.getByRole('region', { name: 'Scene prompt' }).getByRole('status');
  const send = async (text: string) => {
    await prompt.fill(text);
    await page.getByRole('button', { name: 'Send prompt' }).click();
  };
  const stat = page.locator('canvas #text-stat-1');

  await send('Make a slide');
  await expect(status).toContainText('Scene updated.');
  await expect(status).not.toContainText('statColor');
  await expect(stat).toHaveCSS('font-size', '200px');

  await send('Make the number 20% bigger');
  await expect(stat).toHaveCSS('font-size', '240px');
  expect(sent).toHaveLength(3);
  expect(sent[2]).toContain('error sharedBaseline');
  expect(sent[2]).toMatch(/Hint: Add -3[345](\.\d)? to the top of text-stat-1/);
  await expect(stat).toHaveCSS('top', '366px');

  await send('Make the headline yellow');
  await expect(page.locator('canvas #text-heading')).toHaveCSS('color', 'rgb(255, 226, 122)');
  await expect(status).toContainText('warning statColor');
  expect(sent).toHaveLength(4);
});
