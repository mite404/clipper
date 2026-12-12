import { test, expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

async function openEditor(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('media-status')).toHaveText('4 assets ready', { timeout: 30000 });
}

const radiusLabel = (page: Page) =>
  page.locator('label.slider-label', { hasText: 'Corner radius' });
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

// Press on the start of a label's text, move `dx` px right in two halves with `between` run after
// the first, and release. `between` is where a test pauses, presses Escape or reads mid-drag.
async function drag(page: Page, label: Locator, dx: number, between?: () => Promise<void>) {
  await label.scrollIntoViewIfNeeded();
  const box = (await label.boundingBox())!;
  const [x, y] = [box.x + 6, box.y + 6];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 6 });
  await between?.();
  await page.mouse.move(x + dx, y, { steps: 6 });
  await page.mouse.up();
}

test('dragging a label changes the value, 2 px a step, Shift ten times and Alt a tenth as far', async ({
  page,
}) => {
  await openEditor(page);
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  await expect(radius).toHaveValue('22');
  await drag(page, radiusLabel(page), 40);
  await expect(radius).toHaveValue('42');
  await drag(page, radiusLabel(page), -10);
  await expect(radius).toHaveValue('37');
  // The bounds hold: 60 px more would be 30 steps past 60.
  await drag(page, radiusLabel(page), 60);
  await expect(radius).toHaveValue('60');
  await page.keyboard.down('Shift');
  await drag(page, radiusLabel(page), -4);
  await page.keyboard.up('Shift');
  await expect(radius).toHaveValue('40');
  await page.keyboard.down('Alt');
  await drag(page, radiusLabel(page), 20);
  await page.keyboard.up('Alt');
  await expect(radius).toHaveValue('41');
  // A label press leaves the value where the drag put it, on the radius's whole-number grid.
  await expect(page.getByRole('status', { name: 'Corner radius' })).toHaveText('41px');
});

test('one drag is one undo step however long it pauses, and a second drag is another', async ({
  page,
}) => {
  await openEditor(page);
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  await expect(undo(page)).toBeDisabled();
  // The pause outlasts the 800 ms window that ends a typed or slider step.
  await drag(page, radiusLabel(page), 40, () => page.waitForTimeout(1200));
  await expect(radius).toHaveValue('42');
  await drag(page, radiusLabel(page), 20);
  await expect(radius).toHaveValue('52');
  await undo(page).click();
  await expect(radius).toHaveValue('42');
  await undo(page).click();
  await expect(radius).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('Escape puts the value back and leaves no undo entry', async ({ page }) => {
  await openEditor(page);
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  await radius.fill('30');
  await expect(undo(page)).toBeEnabled();
  await drag(page, radiusLabel(page), 40, async () => {
    await expect(radius).toHaveValue('40');
    await page.keyboard.press('Escape');
    await expect(radius).toHaveValue('30');
  });
  // The rest of the drag after Escape changes nothing.
  await expect(radius).toHaveValue('30');
  // One Undo reverts the typed edit, not a leftover of the cancelled drag.
  await undo(page).click();
  await expect(radius).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('a drag that comes back to where it started leaves no undo entry', async ({ page }) => {
  await openEditor(page);
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  const label = radiusLabel(page);
  await label.scrollIntoViewIfNeeded();
  const box = (await label.boundingBox())!;
  const [x, y] = [box.x + 6, box.y + 6];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 6 });
  await expect(radius).toHaveValue('42');
  await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
  await expect(radius).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('a shortcut pressed mid-drag changes nothing and the undo chain stays intact', async ({
  page,
}) => {
  await openEditor(page);
  const radius = page.getByRole('slider', { name: 'Corner radius' });
  await radius.fill('30');
  await expect(radius).toHaveValue('30');
  // Wait out the 800 ms window so the drag below is not a continuation of the typed step.
  await page.waitForTimeout(900);
  await drag(page, radiusLabel(page), 40, async () => {
    await expect(radius).toHaveValue('40');
    await page.keyboard.press('Control+z');
    await expect(radius).toHaveValue('40');
  });
  await expect(radius).toHaveValue('50');
  // One Undo takes back the drag, the next the typed edit: no step was lost or added.
  await undo(page).click();
  await expect(radius).toHaveValue('30');
  await undo(page).click();
  await expect(radius).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('a click on a label still focuses its input, and a press on the input does not scrub', async ({
  page,
}) => {
  await openEditor(page);
  const crop = page.getByRole('spinbutton', { name: 'screen horizontal crop' });
  const label = page.locator('.crop-controls label', { has: crop });
  const value = await crop.inputValue();
  await label.scrollIntoViewIfNeeded();
  const box = (await label.boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + 4);
  await expect(crop).toBeFocused();
  await expect(crop).toHaveValue(value);
  await expect(undo(page)).toBeDisabled();
  // A 3 px wobble is still a click: it focuses, changes nothing and records nothing.
  await crop.blur();
  await page.mouse.move(box.x + 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + 7, box.y + 4, { steps: 3 });
  await page.mouse.up();
  await expect(crop).toBeFocused();
  await expect(crop).toHaveValue(value);
  await expect(undo(page)).toBeDisabled();
  // Dragging across the field itself selects text as before and moves nothing.
  const field = (await crop.boundingBox())!;
  await page.mouse.move(field.x + 8, field.y + field.height / 2);
  await page.mouse.down();
  await page.mouse.move(field.x + 48, field.y + field.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(crop).toHaveValue(value);
  await expect(undo(page)).toBeDisabled();
  // Shift with the arrows steps ten; a plain arrow keeps the native single step.
  await crop.focus();
  await page.keyboard.press('Shift+ArrowUp');
  await expect(crop).toHaveValue(String(Number(value) + 10));
  await page.keyboard.press('ArrowUp');
  await expect(crop).toHaveValue(String(Number(value) + 11));
});

test('a zoom scrubs by frames, stops at its neighbour and says so once', async ({ page }) => {
  await openEditor(page);
  const playhead = page.getByRole('slider', { name: 'Timeline playhead' });
  const start = page.getByLabel('Zoom start seconds', { exact: true });
  const addZoom = page.getByRole('button', { name: 'Add zoom at playhead' }).first();
  await playhead.fill('0');
  await addZoom.click();
  await expect(start).toHaveValue('0');
  await playhead.fill('180');
  await addZoom.click();
  await expect(start).toHaveValue('6');
  const label = page.locator('.numeric-pair label', { has: start });
  // The field steps by 0.1 s, so 20 px is ten steps: a whole second, three frames each.
  await drag(page, label, 20);
  await expect(start).toHaveValue('7');
  await drag(page, label, -20);
  await expect(start).toHaveValue('6');

  // The first zoom ends at 4 s. Dragging far past it stops short of it and reports it, one time.
  await page.evaluate(() => {
    const status = document.querySelector('.app-footer [role="status"]')!;
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => seen.push(status.textContent ?? '')).observe(status, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });
  await drag(page, label, -400);
  const stopped = Number(await start.inputValue());
  expect(stopped).toBeGreaterThanOrEqual(4);
  expect(stopped).toBeLessThan(6);
  await expect(page.getByText('Zooms cannot overlap.')).toBeVisible();
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen.filter((text) => text.includes('Zooms cannot overlap.'))).toHaveLength(1);
  // The whole drag, from 6 s to where it stopped, is one undo step.
  await undo(page).click();
  await expect(start).toHaveValue('6');
});

// REF-73: a drag owns only its own pointer moves. Any other edit, Undo included, first ends it as
// one step from its start value (none at net zero), then applies; the drag then ignores moves
// until release.

// Presses a label's text and returns how to move the held pointer `dx` px from the press.
async function press(page: Page, label: Locator) {
  await label.scrollIntoViewIfNeeded();
  const box = (await label.boundingBox())!;
  const [x, y] = [box.x + 3, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  return (dx: number) => page.mouse.move(x + dx, y, { steps: 6 });
}
const radiusOf = (page: Page) => page.getByRole('slider', { name: 'Corner radius' });
const warnsOnUnload = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
async function savedLayout(page: Page) {
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save project', exact: true }).click();
  return JSON.parse(readFileSync((await (await saving).path())!, 'utf8')).layout;
}
// A typed radius of 30 as its own step, past the 800 ms window a drag could fold into.
async function typedRadius(page: Page) {
  await radiusOf(page).fill('30');
  await page.waitForTimeout(900);
}

test('Undo mid-drag takes the drag back, and the release adds nothing', async ({ page }) => {
  await openEditor(page);
  await typedRadius(page);
  const move = await press(page, radiusLabel(page));
  await move(20);
  await expect(radiusOf(page)).toHaveValue('40');
  await undo(page).dispatchEvent('click');
  await expect(radiusOf(page)).toHaveValue('30');
  await page.mouse.up();
  await expect(radiusOf(page)).toHaveValue('30');
  await undo(page).click();
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('a drag carried on after Undo changes nothing more', async ({ page }) => {
  await openEditor(page);
  await typedRadius(page);
  const move = await press(page, radiusLabel(page));
  await move(20);
  await undo(page).dispatchEvent('click');
  await expect(radiusOf(page)).toHaveValue('30');
  await move(60);
  await expect(radiusOf(page)).toHaveValue('30');
  await page.mouse.up();
  await expect(radiusOf(page)).toHaveValue('30');
  await undo(page).click();
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('another Inspector control keyed mid-drag ends the drag as its own step', async ({ page }) => {
  await openEditor(page);
  const shadow = page.getByRole('slider', { name: 'Panel shadow', exact: true });
  await expect(shadow).toHaveValue('0');
  const move = await press(page, radiusLabel(page));
  await move(12);
  await expect(radiusOf(page)).toHaveValue('28');
  await shadow.focus();
  await page.keyboard.press('ArrowRight');
  await expect(shadow).toHaveValue('1');
  await move(40);
  await expect(radiusOf(page)).toHaveValue('28');
  await page.mouse.up();
  await expect(radiusOf(page)).toHaveValue('28');
  await expect(shadow).toHaveValue('1');
  await undo(page).click();
  await expect(shadow).toHaveValue('0');
  await expect(radiusOf(page)).toHaveValue('28');
  await undo(page).click();
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

// Presses a mixer strip's vertical fader low down and returns how to sweep it up, still held, to
// a reading, and how to move it far away.
async function holdFader(page: Page, name: string) {
  const fader = page.getByRole('slider', { name, exact: true });
  const box = (await fader.boundingBox())!;
  const x = box.x + box.width / 2;
  let y = box.y + box.height * 0.75;
  await page.mouse.move(x, y);
  await page.mouse.down();
  return {
    fader,
    to: async (db: string) => {
      for (; y > box.y; y--) {
        await page.mouse.move(x, y);
        if ((await fader.getAttribute('aria-valuetext')) === db) return;
      }
      throw new Error(`No pixel reads ${db}`);
    },
    away: () => page.mouse.move(x, box.y + box.height * 0.05, { steps: 6 }),
  };
}

test('another fader keyed mid fader drag ends the drag as its own step', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
  const music = page.getByRole('slider', { name: 'Music gain' });
  const { fader: voice, to, away } = await holdFader(page, 'Voiceover gain');
  await to('-2.0 dB');
  const before = (await music.getAttribute('aria-valuetext'))!;
  await music.focus();
  await page.keyboard.press('ArrowRight');
  await expect(music).not.toHaveAttribute('aria-valuetext', before);
  const keyed = (await music.getAttribute('aria-valuetext'))!;
  await away();
  await expect(voice).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await page.mouse.up();
  await expect(voice).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await expect(music).toHaveAttribute('aria-valuetext', keyed);
  await undo(page).click();
  await expect(music).toHaveAttribute('aria-valuetext', before);
  await expect(voice).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

test('a drag back to its start value adds no step and reads as saved', async ({ page }) => {
  await openEditor(page);
  // Empty history: nothing to undo, nothing to warn about.
  let move = await press(page, radiusLabel(page));
  await move(40);
  await expect(radiusOf(page)).toHaveValue('42');
  await move(0);
  await page.mouse.up();
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
  expect(await warnsOnUnload(page)).toBe(false);
  // With history, after a Save: still saved, and Undo still takes the typed edit.
  await typedRadius(page);
  await savedLayout(page);
  move = await press(page, radiusLabel(page));
  await move(40);
  await expect(radiusOf(page)).toHaveValue('50');
  await move(0);
  await page.mouse.up();
  await expect(radiusOf(page)).toHaveValue('30');
  expect(await warnsOnUnload(page)).toBe(false);
  await undo(page).click();
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
});

test('a screen mask X drag from no mask is one step, cleared on the way or not', async ({
  page,
}) => {
  await openEditor(page);
  const x = page.getByLabel('screen mask x');
  const start = Number(await x.inputValue());
  const label = page.locator('.crop-controls label', { has: x });
  expect((await savedLayout(page)).screenMask).toBeUndefined();
  let move = await press(page, label);
  await move(18);
  await page.mouse.up();
  await expect(x).toHaveValue(String(start + 9));
  expect((await savedLayout(page)).screenMask.x).toBe(start + 9);
  await undo(page).click();
  await expect(x).toHaveValue(String(start));
  expect((await savedLayout(page)).screenMask).toBeUndefined();
  await expect(undo(page)).toBeDisabled();
  // Back at the start the bounds match the default and the mask clears; the drag carries on.
  move = await press(page, label);
  await move(18);
  await move(0);
  await move(8);
  await page.mouse.up();
  await expect(x).toHaveValue(String(start + 4));
  expect((await savedLayout(page)).screenMask.x).toBe(start + 4);
  await undo(page).click();
  await expect(x).toHaveValue(String(start));
  expect((await savedLayout(page)).screenMask).toBeUndefined();
  await expect(undo(page)).toBeDisabled();
});

test('a screen mask X drag right after a typed Y keeps the Y', async ({ page }) => {
  await openEditor(page);
  const x = page.getByLabel('screen mask x');
  const y = page.getByLabel('screen mask y');
  const [x0, y0] = [Number(await x.inputValue()), Number(await y.inputValue())];
  // The press on X's label blurs Y, which commits it just before the drag starts.
  await y.fill(String(y0 + 7));
  const move = await press(page, page.locator('.crop-controls label', { has: x }));
  await move(10);
  await page.mouse.up();
  await expect(x).toHaveValue(String(x0 + 5));
  await expect(y).toHaveValue(String(y0 + 7));
  await undo(page).click();
  await expect(x).toHaveValue(String(x0));
  await expect(y).toHaveValue(String(y0 + 7));
  await undo(page).click();
  await expect(y).toHaveValue(String(y0));
  await expect(undo(page)).toBeDisabled();
});

// REF-73 review round 1.
// Opens the mixer and presses the Voiceover strip's fader, ready to sweep.
async function holdVoiceover(page: Page) {
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
  const { fader: voice, to, away } = await holdFader(page, 'Voiceover gain');
  return { voice, to, away };
}

test('a fader released after its mixer closed ends the drag, so shortcuts work again', async ({
  page,
}) => {
  await openEditor(page);
  const { voice, to } = await holdVoiceover(page);
  await to('-6.0 dB');
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(voice).toBeHidden();
  await page.mouse.up();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await expect(page.getByTestId('transport-state')).toHaveText('Playing · 1×');
  await page.keyboard.press('k');
  // The drag was one step.
  await undo(page).click();
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

test('an arrow key on the held fader ends its drag, and later pointer moves change nothing', async ({
  page,
}) => {
  await openEditor(page);
  const { voice, to, away } = await holdVoiceover(page);
  await to('-6.0 dB');
  await page.keyboard.press('ArrowRight');
  await expect(voice).toHaveAttribute('aria-valuetext', '-5.5 dB');
  await away();
  await expect(voice).toHaveAttribute('aria-valuetext', '-5.5 dB');
  await page.mouse.up();
  await expect(voice).toHaveAttribute('aria-valuetext', '-5.5 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

test('a mute mid-drag ends the drag, outside undo itself', async ({ page }) => {
  await openEditor(page);
  const { voice, to, away } = await holdVoiceover(page);
  await to('-6.0 dB');
  const mute = page.getByRole('button', { name: 'Mute Voiceover' }).first();
  await mute.dispatchEvent('click');
  await expect(page.getByRole('button', { name: 'Unmute Voiceover' }).first()).toBeVisible();
  await away();
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await page.mouse.up();
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(page.getByRole('button', { name: 'Unmute Voiceover' }).first()).toBeVisible();
  await expect(undo(page)).toBeDisabled();
});

test('Undo is ready during a first drag and takes it back with empty history', async ({ page }) => {
  await openEditor(page);
  await expect(undo(page)).toBeDisabled();
  const move = await press(page, radiusLabel(page));
  await move(20);
  await expect(radiusOf(page)).toHaveValue('32');
  await expect(undo(page)).toBeEnabled();
  await undo(page).dispatchEvent('click');
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
  await move(40);
  await page.mouse.up();
  await expect(radiusOf(page)).toHaveValue('22');
  await expect(undo(page)).toBeDisabled();
  expect(await warnsOnUnload(page)).toBe(false);
});

test('a pan drag ends as its own step when the master fader is keyed, outside undo', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
  const pan = page.getByRole('slider', { name: 'Voiceover pan' });
  const master = page.getByRole('slider', { name: 'Master fader' });
  await expect(pan).toHaveAttribute('aria-valuetext', 'C');
  const box = (await pan.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.85, y, { steps: 6 });
  const panned = (await pan.getAttribute('aria-valuetext'))!;
  expect(panned).toMatch(/^R/);
  const level = (await master.getAttribute('aria-valuetext'))!;
  await master.focus();
  await page.keyboard.press('ArrowUp');
  await expect(master).not.toHaveAttribute('aria-valuetext', level);
  await page.mouse.move(box.x + box.width * 0.1, y, { steps: 6 });
  await expect(pan).toHaveAttribute('aria-valuetext', panned);
  await page.mouse.up();
  await expect(pan).toHaveAttribute('aria-valuetext', panned);
  // The master level is outside undo, so the one Undo takes back the pan drag.
  await undo(page).click();
  await expect(pan).toHaveAttribute('aria-valuetext', 'C');
  await expect(master).not.toHaveAttribute('aria-valuetext', level);
  await expect(undo(page)).toBeDisabled();
});

// REF-73 review round 3: a drag owns one control and one pointer.
test('a pan filled mid fader drag ends the drag, which then ignores its moves', async ({
  page,
}) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
  const pan = page.getByRole('slider', { name: 'Music pan' });
  const { fader: voice, to, away } = await holdFader(page, 'Voiceover gain');
  await to('-6.0 dB');
  await pan.fill('0.5');
  await expect(pan).toHaveAttribute('aria-valuetext', 'R50');
  await away();
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await page.mouse.up();
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(pan).toHaveAttribute('aria-valuetext', 'C');
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

// REF-73 review round 5.
test('a value filled into the held fader ends its drag, which then ignores its moves', async ({
  page,
}) => {
  await openEditor(page);
  const { voice, to, away } = await holdVoiceover(page);
  await to('-6.0 dB');
  await voice.fill('-2');
  await expect(voice).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await away();
  await expect(voice).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await page.mouse.up();
  await expect(voice).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

test('a fresh press drags again after an ended drag lost its release', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
  const pan = page.getByRole('slider', { name: 'Music pan' });
  const first = await holdFader(page, 'Voiceover gain');
  await first.to('-6.0 dB');
  await pan.fill('0.5');
  // The release never reaches the window, as when capture is lost without pointerup.
  await page.evaluate(() =>
    window.addEventListener('pointerup', (event) => event.stopPropagation(), {
      capture: true,
      once: true,
    }),
  );
  await page.mouse.up();
  const second = await holdFader(page, 'Voiceover gain');
  await second.to('-2.0 dB');
  await page.mouse.up();
  await expect(second.fader).toHaveAttribute('aria-valuetext', '-2.0 dB');
  await undo(page).click();
  await expect(second.fader).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(pan).toHaveAttribute('aria-valuetext', 'C');
  await undo(page).click();
  await expect(second.fader).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

// REF-73 review round 6.
test('a drag whose capture is lost without a release ends, so shortcuts work again', async ({
  page,
}) => {
  await openEditor(page);
  const { voice, to } = await holdVoiceover(page);
  await to('-6.0 dB');
  // Chromium still fires lostpointercapture; only the window's pointerup goes missing.
  await page.evaluate(() =>
    window.addEventListener('pointerup', (event) => event.stopPropagation(), {
      capture: true,
      once: true,
    }),
  );
  await page.mouse.up();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await expect(page.getByTestId('transport-state')).toHaveText('Playing · 1×');
  await page.keyboard.press('k');
  await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
  await undo(page).click();
  await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
  await expect(undo(page)).toBeDisabled();
});

test.describe('with a touchscreen', () => {
  test.use({ hasTouch: true });

  test('a touch on another control commits the mouse drag first, and Undo restores all', async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
    const pan = page.getByRole('slider', { name: 'Music pan' });
    const { fader: voice, to, away } = await holdFader(page, 'Voiceover gain');
    await to('-6.0 dB');
    const box = (await pan.boundingBox())!;
    // A second pointer, with its own pointer ID, while the mouse stays down on the fader.
    await page.touchscreen.tap(box.x + box.width * 0.9, box.y + box.height / 2);
    await expect(pan).not.toHaveAttribute('aria-valuetext', 'C');
    const panned = (await pan.getAttribute('aria-valuetext'))!;
    await away();
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await page.mouse.up();
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await expect(pan).toHaveAttribute('aria-valuetext', panned);
    await undo(page).click();
    await expect(pan).toHaveAttribute('aria-valuetext', 'C');
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await undo(page).click();
    await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
    await expect(undo(page)).toBeDisabled();
  });
});

test.describe('with a touchscreen on the held fader', () => {
  test.use({ hasTouch: true });

  // CLIP-53 review round 2: an Alt touch that moves before it lifts, as Playwright's tap cannot.
  async function altTouchDrag(page: Page, slider: Locator, from: number, to: number) {
    const box = (await slider.boundingBox())!;
    const x = box.x + box.width / 2;
    const at = (share: number) => [{ x, y: box.y + box.height * share }];
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: at(from),
      modifiers: 1,
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(to),
      modifiers: 1,
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], modifiers: 1 });
    await cdp.detach();
  }

  test('an Alt touch on the master resets it once, and its moves and release change nothing', async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
    const master = page.getByRole('slider', { name: 'Master fader' });
    await master.focus();
    await master.press('End');
    await expect(master).toHaveAttribute('aria-valuetext', '12 dB');
    const { fader: voice, to } = await holdFader(page, 'Voiceover gain');
    await to('-12.0 dB');
    await altTouchDrag(page, master, 0.1, 0.5);
    await expect(master).toHaveAttribute('aria-valuetext', '0 dB');
    await page.mouse.up();
    await expect(master).toHaveAttribute('aria-valuetext', '0 dB');
    await expect(voice).toHaveAttribute('aria-valuetext', '-12.0 dB');
  });

  test('an Alt touch on the master a mouse holds is refused, and the drag carries on', async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
    const { fader: master, to } = await holdFader(page, 'Master fader');
    await to('-12 dB');
    await altTouchDrag(page, master, 0.1, 0.3);
    await expect(master).toHaveAttribute('aria-valuetext', '-12 dB');
    await to('-6 dB');
    await page.mouse.up();
    await expect(master).toHaveAttribute('aria-valuetext', '-6 dB');
    // The master stays outside undo.
    await expect(undo(page)).toBeDisabled();
  });

  // CLIP-53 review round 1.
  test('an Alt touch on the fader a mouse holds is refused, and the drag carries on', async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
    const { fader: voice, to } = await holdFader(page, 'Voiceover gain');
    await to('-6.0 dB');
    const box = (await voice.boundingBox())!;
    await page.keyboard.down('Alt');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.1);
    await page.keyboard.up('Alt');
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await to('-3.0 dB');
    await page.mouse.up();
    await expect(voice).toHaveAttribute('aria-valuetext', '-3.0 dB');
    await undo(page).click();
    await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
    await expect(undo(page)).toBeDisabled();
  });

  test('an Alt touch on another control resets it once, and the touch changes nothing more', async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
    const pan = page.getByRole('slider', { name: 'Music pan' });
    await pan.focus();
    await pan.press('End');
    const { fader: voice, to, away } = await holdFader(page, 'Voiceover gain');
    await to('-6.0 dB');
    const box = (await pan.boundingBox())!;
    await page.keyboard.down('Alt');
    await page.touchscreen.tap(box.x + box.width * 0.9, box.y + box.height / 2);
    await page.keyboard.up('Alt');
    await expect(pan).toHaveAttribute('aria-valuetext', 'C');
    await away();
    await page.mouse.up();
    await expect(pan).toHaveAttribute('aria-valuetext', 'C');
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await undo(page).click();
    await expect(pan).toHaveAttribute('aria-valuetext', 'R100');
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await undo(page).click();
    await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
    await undo(page).click();
    await expect(pan).toHaveAttribute('aria-valuetext', 'C');
    await expect(undo(page)).toBeDisabled();
  });

  test('a touch on the fader a mouse holds is refused, and the drag stays one step', async ({
    page,
  }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Audio mixer', exact: true }).click();
    const { fader: voice, to } = await holdFader(page, 'Voiceover gain');
    await to('-6.0 dB');
    const box = (await voice.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.1);
    await expect(voice).toHaveAttribute('aria-valuetext', '-6.0 dB');
    await to('-3.0 dB');
    await page.mouse.up();
    await expect(voice).toHaveAttribute('aria-valuetext', '-3.0 dB');
    await undo(page).click();
    await expect(voice).toHaveAttribute('aria-valuetext', '0.0 dB');
    await expect(undo(page)).toBeDisabled();
  });
});
