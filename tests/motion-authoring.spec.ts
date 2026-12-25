import { expect, test, type Page } from '@playwright/test';

// The style-guide check and the authoring operations, run in the browser that draws the scenes.
// Whole journeys through the prompt box are in infographics.spec.ts.
// Some checks count pixels in a screenshot, so one is one stage pixel whatever the runner captures at.
test.use({
  channel: 'chromium',
  launchOptions: { executablePath: process.env.CHROME_PATH },
  deviceScaleFactor: 1,
});

type Box = { left: number; right: number; width: number; height: number };
type Finding = {
  rule: string;
  severity: string;
  kind: string;
  layers: string[];
  frames: [number, number][];
  measured: string;
  hint: string;
};

test.beforeEach(({ page }) => page.goto('/'));

// A two-second scene at 30 fps: a 72px headline over a 40px caption, then the case's own CSS.
const scene = (css: string, body = '', seconds = 2) => `<!doctype html><html><head><style>
.scene { position: relative; width: 1920px; height: 1080px; font-family: 'Inter', sans-serif; font-weight: 700; color: #ffffff; }
#text-heading { position: absolute; left: 100px; top: 100px; font-size: 72px; }
#text-caption { position: absolute; left: 100px; top: 300px; font-size: 40px; }
${css}</style></head><body><main class="scene" data-duration="${seconds}" data-fps="30">${
  body || '<p id="text-heading">Headline</p><p id="text-caption">Caption</p>'
}</main></body></html>`;

// Checks a scene as an accepted reply would be stored: identified, clipped and with keys on lanes.
const check = (page: Page, html: string) =>
  page.evaluate(async (html) => {
    const [{ measureScene }, { HOUSE_GUIDE }, { cleanScene }] = await Promise.all([
      import('/src/design-measure.ts' as string),
      import('/src/design-rules.ts' as string),
      import('/src/scene-stage.ts' as string),
    ]);
    const { findings } = await measureScene(cleanScene(html, [], '30'), HOUSE_GUIDE);
    return findings as Finding[];
  }, html);

const brief = (findings: Finding[]) =>
  findings.map(({ rule, kind, frames }) => ({ rule, kind, frames }));
const smaller = (...frames: [number, number][]) => [
  { rule: 'headlineLargest', kind: 'violation', frames },
];
const font = (kind: string, ...frames: [number, number][]) => [
  { rule: 'headlineFont', kind, frames },
];

const half = 'animation: grow-in 1s linear both; } @keyframes grow-in { from { scale: 0.5; }';
for (const [name, css, expected] of [
  ['a plain headline over a smaller caption', '', []],
  // 72 × (0.5 + f / 60) stays at or under 40 up to f = 3.33.
  ['a headline that scales up beside its caption', `#text-heading { ${half} }`, smaller([0, 3])],
  [
    'the same entrance with the caption held back',
    `#text-heading { ${half} } #text-caption { animation: fade 0.2s 0.5s both; } @keyframes fade { from { opacity: 0; } }`,
    [],
  ],
  [
    'a masked headline at full size',
    '#text-heading { animation: wipe 1s both; } @keyframes wipe { from { clip-path: inset(0 100% 0 0); } }',
    [],
  ],
  ['equal sizes', '#text-caption { font-size: 72px; }', smaller([0, 59])],
  // The headline shrinks only between frames 58 and 59, its last.
  [
    'one bad exit frame',
    '#text-heading { animation: out 0.03334s 1.93334s linear both; } @keyframes out { to { scale: 0.5; } }',
    smaller([59, 59]),
  ],
  ['a large caption at opacity 0', '#text-caption { font-size: 200px; opacity: 0; }', []],
  ['a large hidden caption', '#text-caption { font-size: 200px; visibility: hidden; }', []],
  [
    'a large caption behind a full mask',
    '#text-caption { font-size: 200px; clip-path: inset(0 0 100% 0); }',
    [],
  ],
  ['a large caption off the stage', '#text-caption { font-size: 200px; left: 1920px; }', []],
  [
    'a barely visible large caption',
    '#text-caption { font-size: 200px; opacity: 0.01; }',
    smaller([0, 59]),
  ],
  // Their colours end in a zero, as a transparent one does.
  [
    'a large black caption',
    '#text-caption { font-size: 200px; color: #000000; }',
    smaller([0, 59]),
  ],
  [
    'a large yellow caption',
    '#text-caption { font-size: 200px; color: #ffff00; }',
    smaller([0, 59]),
  ],
  [
    'a large caption filled by a gradient',
    '#text-caption { font-size: 200px; color: rgba(0, 0, 0, 0); background: linear-gradient(red, blue); background-clip: text; }',
    smaller([0, 59]),
  ],
  [
    'a large caption seen by its shadow',
    '#text-caption { font-size: 200px; color: rgba(0, 0, 0, 0); text-shadow: 0 0 2px red; }',
    smaller([0, 59]),
  ],
  [
    'a large transparent caption',
    '#text-caption { font-size: 200px; color: rgba(0, 0, 0, 0); }',
    [],
  ],
  ['a caption stretched along one axis', '#text-caption { scale: 2 1; }', smaller([0, 59])],
  ['a serif headline', "#text-heading { font-family: 'Lora', serif; }", font('violation', [0, 59])],
  ['a light headline', '#text-heading { font-weight: 300; }', []],
  [
    'an approved font behind a missing one',
    "#text-heading { font-family: 'Nope', 'Inter'; }",
    font('violation', [0, 59]),
  ],
  [
    'an approved font Clipper cannot load',
    "#text-heading { font-family: 'Helvetica Neue', sans-serif; }",
    font('unverified', [0, 59]),
  ],
  ['a serif caption, which no rule covers', "#text-caption { font-family: 'Lora', serif; }", []],
] as [string, string, unknown[]][])
  test(`style guide: ${name}`, async ({ page }) => {
    expect(brief(await check(page, scene(css)))).toEqual(expected);
  });

test('style guide: size follows inheritance and every nested transform', async ({ page }) => {
  const nested = (outer: string) =>
    scene(
      `#shape-group { position: absolute; font-size: 36px; ${outer} } #text-heading { font-size: 2em; }`,
      '<div id="shape-group"><p id="text-heading">Headline</p></div><p id="text-caption">Caption</p>',
    );
  expect(await check(page, nested(''))).toEqual([]);
  // 36 × 2 × 0.8 × 0.6 = 34.56
  const [found] = await check(page, nested('scale: 0.8; transform: scale(0.6) rotate(20deg);'));
  expect(found).toMatchObject({ layers: ['text-heading', 'text-caption'], frames: [[0, 59]] });
  expect(found?.measured).toContain('34.56px against 40px');
});

test('style guide: an overshoot between two valid keys fails only where it overshoots', async ({
  page,
}) => {
  const [found, ...rest] = await check(
    page,
    scene(
      '#text-caption { animation: spring 1s cubic-bezier(0.3, 6, 0.6, 1) both; } @keyframes spring { from { scale: 0.5; } }',
    ),
  );
  expect(rest).toEqual([]);
  expect(found?.frames).toHaveLength(1);
  const [from, to] = found!.frames[0]!;
  expect(from).toBeGreaterThan(0);
  expect(to).toBeLessThan(29);
});

test('style guide: what cannot be measured is reported, never passed', async ({ page }) => {
  const kinds = async (css: string, body?: string) =>
    (await check(page, scene(css, body))).map(({ rule, kind }) => `${rule} ${kind}`);
  expect(await kinds('#text-caption { rotate: x 40deg; }')).toEqual(['headlineLargest unverified']);
  expect(await kinds('', '<p id="text-caption">Caption</p>')).toEqual([
    'headlinePresent unverified',
  ]);
  expect(
    await kinds(
      '',
      '<p id="text-heading">Headline</p><svg id="line-1" width="300" height="99"><text y="50">A</text></svg>',
    ),
  ).toEqual(['headlineLargest unverified']);
  expect(await kinds('', '<p id="text-heading">Headline 漢</p>')).toEqual([
    'headlineFont unverified',
  ]);
});

// Two messages in a 1000px column, with no headline: a question, and a longer reply that wraps.
const chat = (css: string) =>
  scene(
    `#text-message-1, #text-message-2 { position: absolute; margin: 0; box-sizing: border-box; width: max-content; max-width: 600px; padding: 20px 40px; font-size: 32px; background: #e9ece0; }
#text-message-1 { left: 100px; top: 100px; } #text-message-2 { left: 500px; top: 300px; }
${css}`,
    '<p id="text-message-1">Where is my order?</p><p id="text-message-2">It left our warehouse this morning and should reach you on Friday.</p>',
  );
const bubbles = (kind: string, ...frames: [number, number][]) => [
  { rule: 'messageBubbles', kind, frames },
];
for (const [name, css, expected] of [
  ['matching bubbles around different words', '', []],
  [
    'bubbles that differ only in colour and corners',
    '#text-message-2 { background: #3f6247; color: #ffffff; border-radius: 6px 32px 32px 32px; }',
    [],
  ],
  [
    'a bubble that pops in',
    '#text-message-2 { animation: pop 0.5s both; } @keyframes pop { from { scale: 0.8; } }',
    [],
  ],
  [
    'larger type in one bubble',
    '#text-message-2 { font-size: 34px; }',
    bubbles('violation', [0, 59]),
  ],
  [
    'heavier type in one bubble',
    '#text-message-2 { font-weight: 400; }',
    bubbles('violation', [0, 59]),
  ],
  [
    'more padding in one bubble',
    '#text-message-2 { padding: 20px 41px; }',
    bubbles('violation', [0, 59]),
  ],
  [
    'a later line break in one bubble',
    '#text-message-2 { max-width: 640px; }',
    bubbles('violation', [0, 59]),
  ],
  [
    'a fixed width in one bubble',
    '#text-message-1 { width: 420px; }',
    bubbles('violation', [0, 59]),
  ],
  ['a scaled bubble', '#text-message-2 { scale: 1.1; }', bubbles('violation', [0, 59])],
  [
    'a message with no bubble of its own',
    '#text-message-2 { background: none; }',
    bubbles('unverified', [0, 59]),
  ],
] as [string, string, unknown[]][])
  test(`chat bubbles: ${name}`, async ({ page }) => {
    expect(brief(await check(page, chat(css)))).toEqual(expected);
  });

test('style guide: renaming the headline in an edit does not change its role', async ({ page }) => {
  const findings = await page.evaluate(async (html) => {
    const [{ checkDraft }, { cleanScene }] = await Promise.all([
      import('/src/authoring.ts' as string),
      import('/src/scene-stage.ts' as string),
    ]);
    const original = cleanScene(html, [], '30') as string;
    const renamed = original
      .replaceAll('text-heading', 'text-quote')
      .replace('font-size: 72px', 'font-size: 20px');
    return (await checkDraft(renamed, original)).findings as Finding[];
  }, scene(''));
  expect(findings.map((f) => f.layers)).toEqual([['text-quote', 'text-caption']]);
});

test('style guide: an edit is excused only for what its layers already got wrong', async ({
  page,
}) => {
  const severities = await page.evaluate(async (html) => {
    const [{ checkDraft }, { cleanScene, parseScene }] = await Promise.all([
      import('/src/authoring.ts' as string),
      import('/src/scene-stage.ts' as string),
    ]);
    const original = cleanScene(html, [], '30') as string;
    const check = async (draft: string) =>
      ((await checkDraft(draft, original)).findings as Finding[]).map(
        (f) => `${f.severity} ${f.layers.at(-1)}`,
      );
    const { layers } = parseScene(original);
    return {
      recoloured: await check(original.replace('</style>', '#text-caption{color:#ff0000}</style>')),
      added: await check(
        cleanScene(
          original.replace(
            '</main>',
            '<p id="text-label-1" style="font-size:300px;top:600px">New</p></main>',
          ),
          layers,
          '30',
        ),
      ),
      // The same words and ids on new layers are a new composition.
      rebuilt: await check(cleanScene(html, [], '30')),
    };
  }, scene('#text-caption { font-size: 200px; }'));
  expect(severities.recoloured).toEqual(['warning text-caption']);
  expect(severities.added).toContain('error text-label-1');
  expect(severities.rebuilt).toEqual(['error text-caption']);
});

// A big line with a smaller one beside it, each at a size with its font baseline at a height.
const BASELINE = 0.8636; // Inter's at line-height 1, as a share of the type size
const pair = (
  words: [string, string],
  sizes: [number, number],
  baselines: [number, number],
  more = '',
) => {
  const at = (id: string, i: 0 | 1, x: string) =>
    `#${id} { position: absolute; margin: 0; ${x}; white-space: nowrap; line-height: 1;
       font-size: ${sizes[i]}px; top: ${(baselines[i] - BASELINE * sizes[i]).toFixed(1)}px; }`;
  return scene(
    `${at('text-stat-1', 0, 'right: 920px')} ${at('text-note-1', 1, 'left: 1030px')} ${more}`,
    `<p id="text-stat-1">${words[0]}</p><p id="text-note-1">${words[1]}</p>`,
  );
};

// The baseline faults of an edit, each with the move its hint asks for.
const parted = (page: Page, from: string, to: string) =>
  page.evaluate(
    async ([from, to]) => {
      const [{ checkDraft }, { cleanScene }] = await Promise.all([
        import('/src/authoring.ts' as string),
        import('/src/scene-stage.ts' as string),
      ]);
      const [original, draft] = [from, to].map((html) => cleanScene(html, [], '30'));
      return ((await checkDraft(draft, original)).findings as Finding[])
        .filter((f) => f.rule === 'sharedBaseline')
        .map((f) => ({
          layer: `${f.severity} ${f.layers[0]}`,
          shift: Number(/^Add (-?[\d.]+)/.exec(f.hint)?.[1]),
        }));
    },
    [from, to] as const,
  );

test('shared baseline: resizing text keeps it level with the text beside it', async ({ page }) => {
  // Descenders in either line, both or neither: only the fonts' baselines count.
  for (const words of [
    ['500%', 'YoY'],
    ['500%', 'gypsy'],
    ['gypsy', '500'],
    ['Typing', 'per day'],
  ] as [string, string][]) {
    const start = pair(words, [200, 60], [400, 400]);
    expect(await parted(page, start, pair(words, [240, 60], [400, 400])), words.join()).toEqual([]);
    // Each fault says how far to move the resized line, and moving it that far makes it level.
    const [number, ...more] = await parted(page, start, pair(words, [240, 60], [434, 400]));
    expect(number?.layer, words.join()).toBe('error text-stat-1');
    expect(more).toEqual([]);
    expect(await parted(page, start, pair(words, [240, 60], [434 + number!.shift, 400]))).toEqual(
      [],
    );
    const [unit] = await parted(page, start, pair(words, [200, 90], [400, 394]));
    expect(unit?.layer, words.join()).toBe('error text-note-1');
    expect(await parted(page, start, pair(words, [200, 90], [400, 394 + unit!.shift]))).toEqual([]);
  }
  const words: [string, string] = ['500%', 'gypsy'];
  const start = pair(words, [200, 60], [400, 400]);
  // Level by the bottoms of the drawn letters, so not by the baseline.
  expect(await parted(page, start, pair(words, [240, 60], [414, 400]))).toHaveLength(1);
  // A whole-pixel miss passes.
  expect(await parted(page, start, pair(words, [240, 60], [401, 400]))).toEqual([]);
  // Moving a line on purpose is not a fault, but the next resize brings the two together again.
  const moved = pair(words, [200, 60], [400, 440]);
  expect(await parted(page, start, moved)).toEqual([]);
  const [again] = await parted(page, moved, pair(words, [240, 60], [400, 440]));
  expect(again?.layer).toBe('error text-stat-1');
  expect(await parted(page, moved, pair(words, [240, 60], [400 + again!.shift, 440]))).toEqual([]);
  // A number beside two stacked labels cannot be level with both.
  const stacked = (size: number) =>
    pair(words, [size, 40], [400, 340]).replace(
      '</p></main>',
      '</p><p id="text-note-2" style="position: absolute; margin: 0; left: 1030px; top: 360px; font-size: 40px; line-height: 1">since May</p></main>',
    );
  expect(stacked(200)).toContain('text-note-2');
  expect(await parted(page, stacked(200), stacked(240))).toEqual([]);
  // An entrance is not where a line rests.
  const rising =
    '#text-stat-1 { animation: rise 1s both; } @keyframes rise { from { translate: 0 90px; } }';
  expect(await parted(page, start, pair(words, [240, 60], [400, 400], rising))).toEqual([]);
  expect(await parted(page, start, pair(words, [240, 60], [434, 400], rising))).toHaveLength(1);
});

// Where the ink of each line's first letter ends, read from the drawn picture.
async function inkBottoms(page: Page, html: string, ids: string[]) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const letters = await page.evaluate(
    async ([html, ids]) => {
      const { cleanScene, holdFrame, mount, parseScene, registerFonts } = await import(
        '/src/scene-stage.ts' as string
      );
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;background:#000';
      document.body.replaceChildren(host);
      registerFonts();
      const parsed = parseScene(cleanScene(html, [], '30'));
      mount(host, parsed, false);
      holdFrame(host, parsed.frames - 1, parsed.fps);
      await Promise.all([...document.fonts].map((face) => face.load().catch(() => {})));
      return ids.map((id) => {
        const range = document.createRange();
        const text = host.shadowRoot!.getElementById(id)!.firstChild!;
        range.setStart(text, 0);
        range.setEnd(text, 1);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y, width, height };
      });
    },
    [html, ids] as const,
  );
  const bottoms: number[] = [];
  for (const clip of letters) {
    const shot = (await page.screenshot({ clip })).toString('base64');
    const row = await page.evaluate(async (shot) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, image.width, image.height);
      let last = -1;
      for (let i = 0; i < data.length; i += 4)
        if (data[i]! > 127) last = Math.floor(i / 4 / image.width);
      return last;
    }, shot);
    expect(row).toBeGreaterThan(0);
    bottoms.push(Math.floor(clip.y) + row);
  }
  await page.goto('/');
  return bottoms;
}

test('shared baseline: the hint lines up the drawn letters, whatever the font', async ({
  page,
}) => {
  const ids = ['text-stat-1', 'text-note-1'];
  // H stands on the baseline; the letters after it hang below.
  for (const [big, small] of [
    ['Inter', 'Inter'],
    ['Playfair Display', 'Inter'],
    ['Oswald', 'Lora'],
  ]) {
    const faces = `#text-stat-1 { font-family: '${big}'; } #text-note-1 { font-family: '${small}'; }`;
    const at = (size: number, baseline: number) =>
      pair(['Hgyp', 'Hyp'], [size, 60], [baseline, 440], faces);
    const [found] = await parted(page, at(200, 400), at(240, 400));
    expect(found?.layer, big).toBe('error text-stat-1');
    const [number, unit] = await inkBottoms(page, at(240, 400 + found!.shift), ids);
    expect(Math.abs(number! - unit!), `${big} beside ${small}`).toBeLessThanOrEqual(1);
    const [loose, still] = await inkBottoms(page, at(240, 400), ids);
    expect(Math.abs(loose! - still!), `${big} before the hint`).toBeGreaterThan(5);
  }
});

test('stat colour: the headline and graph line match the large stat', async ({ page }) => {
  const chart = (headline: string, line: string, stats: string[], graph = 'line-graph') =>
    scene(
      `#text-heading { color: ${headline}; } #${graph} { position: absolute; top: 600px; color: ${line}; }
       ${stats.map((c, i) => `#text-stat-${i + 1} { position: absolute; top: ${400 + i * 80}px; font-size: 60px; color: ${c}; }`).join('')}`,
      `<p id="text-heading">Growth</p>${stats.map((_, i) => `<p id="text-stat-${i + 1}">500%</p>`).join('')}
       <svg id="${graph}" viewBox="0 0 400 100" width="400" height="100"><path d="M0 100L400 0" fill="none" stroke="currentColor" stroke-width="6"/></svg>`,
    );
  const found = async (html: string) =>
    (await check(page, html))
      .filter((f) => f.rule === 'statColor')
      .map((f) => `${f.severity} ${f.layers[0]}`);
  expect(await found(chart('#ffffff', '#ffffff', ['#ffffff']))).toEqual([]);
  expect(await found(chart('#ffe27a', '#ffffff', ['#ffffff']))).toEqual(['warning text-heading']);
  expect(await found(chart('#ffffff', '#ffe27a', ['#ffffff'], 'line-curve-1'))).toEqual([
    'warning line-curve-1',
  ]);
  // The same colour, fainter.
  expect(await found(chart('#ffffff', 'rgba(255, 255, 255, 0.6)', ['#ffffff']))).toEqual([]);
  // Stats of two colours give the others nothing to match, and neither does a slide without a graph.
  expect(await found(chart('#ffe27a', '#ffffff', ['#ffffff', '#ff0000']))).toEqual([]);
  expect(await found(scene('#text-heading { color: #ffe27a; }'))).toEqual([]);

  // A colour chosen in one edit is reported then, and not again by the next.
  const edits = await page.evaluate(
    async (scenes) => {
      const [{ checkDraft }, { cleanScene }] = await Promise.all([
        import('/src/authoring.ts' as string),
        import('/src/scene-stage.ts' as string),
      ]);
      const [white, yellow] = scenes.map((html) => cleanScene(html, [], '30'));
      const count = async (draft: string, original: string) =>
        ((await checkDraft(draft, original)).findings as Finding[]).filter(
          (f) => f.rule === 'statColor',
        ).length;
      return [await count(yellow, white), await count(yellow, yellow)];
    },
    [chart('#ffffff', '#ffffff', ['#ffffff']), chart('#ffe27a', '#ffffff', ['#ffffff'])],
  );
  expect(edits).toEqual([1, 0]);
});

const COLOURS = ['#f6f5f3', '#8bbff5', '#4faf62', '#e8ad73', '#ffffff'];
const LINES = ['Every', 'agent', 'answer', 'should', 'be proven'];
const KINETIC = `
const words = ${JSON.stringify(LINES)};
const colours = ${JSON.stringify(COLOURS)};
stage({ clear: true, seconds: 4, background: "#101820" });
words.forEach((word, i) => {
  const last = i === words.length - 1;
  const id = last ? "text-heading" : "text-label-" + (i + 1);
  const top = 90 + i * 100 + i * i * 14, start = 6 + i * 6;
  text({ id, text: word, left: 160, top, style: { color: colours[i], "font-size": 80 + i * 30 + "px", "font-weight": "700", "line-height": "1" } });
  animate({ layer: id, property: "position", keys: [{ frame: start, value: [i % 2 ? 460 : -140, top] }, { frame: start + 15, value: [160, top] }] });
  animate({ layer: id, property: "opacity", keys: [{ frame: start, value: 0 }, { frame: start + 12, value: 100 }] });
});`;

// Runs in the page: an authoring call on a blank or given scene, with its error as text.
const author = (page: Page, route: 'script' | 'operations', reply: string, from = scene('')) =>
  page.evaluate(
    async ({ route, reply, from }) => {
      const [{ runScript, runOperations, checkDraft }, { cleanScene }, { listLayers }] =
        await Promise.all([
          import('/src/authoring.ts' as string),
          import('/src/scene-stage.ts' as string),
          import('/src/scene-operations.ts' as string),
        ]);
      const before = from.includes('data-layer-id') ? from : (cleanScene(from, [], '30') as string);
      const { signal } = new AbortController();
      try {
        const html: string =
          route === 'script'
            ? await runScript(before, reply, (draft: string) => checkDraft(draft, before), signal)
            : runOperations(before, reply);
        const { findings, layers } = await checkDraft(html, before);
        return { before, html, findings, readings: layers, layers: listLayers(html), error: '' };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { before, html: '', findings: [], readings: [], layers: [], error: message };
      }
    },
    { route, reply, from },
  );

test('a loop authors five kinetic lines with editable keys and no guide violation', async ({
  page,
}) => {
  const { error, findings, layers, html } = await author(page, 'script', KINETIC);
  expect(error).toBe('');
  expect(findings).toEqual([]);
  expect(layers.map((l: { text: string }) => l.text)).toEqual(LINES);
  const starts = layers.map(
    (l: { keys: Record<string, { frame: number; values: number[] }[]> }) => {
      const [first] = l.keys.position!;
      return [first!.frame, Math.sign(first!.values[0]! - 160)];
    },
  );
  expect(starts).toEqual([
    [6, -1],
    [12, 1],
    [18, -1],
    [24, 1],
    [30, -1],
  ]);
  expect(html).not.toContain('<script');
});

test('the JSON route builds the same scene from the same operations', async ({ page }) => {
  const operations = [
    { op: 'stage', clear: true, seconds: 2 },
    {
      op: 'text',
      id: 'text-heading',
      text: 'Hi',
      left: 100,
      top: 100,
      style: { 'font-size': '90px', 'font-weight': '700' },
    },
    {
      op: 'animate',
      layer: 'text-heading',
      property: 'reveal',
      keys: [
        { frame: 0, value: 0 },
        { frame: 20, value: 100 },
      ],
    },
  ];
  const script = operations.map(({ op, ...args }) => `${op}(${JSON.stringify(args)});`).join('\n');
  const json = await author(page, 'operations', JSON.stringify({ operations }));
  const run = await author(page, 'script', script);
  // An identity that starts with a digit is escaped where it names a rule.
  const plain = (html: string) =>
    html.replace(/\\3(\d) /g, '$1').replace(/[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/g, 'uid');
  expect(json.error + run.error).toBe('');
  expect(plain(run.html)).toBe(plain(json.html));
});

test('speeding up every entrance but the headline changes only those keys', async ({ page }) => {
  const built = await author(
    page,
    'script',
    `${KINETIC}
     animate({ layer: "text-label-1", property: "opacity", keys: [{ frame: 6, value: 0 }, { frame: 18, value: 100 }, { frame: 80, value: 100 }, { frame: 92, value: 0 }] });
     line({ id: "line-underline", left: 160, top: 1000, width: 600, height: 20, path: "M0 10 L600 10", color: "#ffffff", thickness: 8 });
     animate({ layer: "line-underline", property: "draw", keys: [{ frame: 60, value: 0 }, { frame: 84, value: 100 }] });`,
  );
  expect(built.error).toBe('');
  const fast = await author(
    page,
    'script',
    'for (const { id } of await layers()) if (id !== "text-heading") speedUp({ layer: id, percent: 20 });',
    built.html,
  );
  expect(fast.error).toBe('');
  type Row = { id: string; keys: Record<string, { frame: number; values: number[] }[]> };
  const frames = (rows: Row[], id: string, property: string) =>
    rows.find((l) => l.id === id)!.keys[property]!.map((key) => key.frame);
  // 15 / 1.2 = 12.5 and 12 / 1.2 = 10 frames; the exit at 80 to 92 stays.
  expect(frames(fast.layers, 'text-label-1', 'position')).toEqual([6, 19]);
  expect(frames(fast.layers, 'text-label-1', 'opacity')).toEqual([6, 16, 80, 92]);
  expect(frames(fast.layers, 'text-heading', 'position')).toEqual([30, 45]);
  expect(fast.html).toMatch(/animation-duration: [\d.]+s, 0\.6666s/); // 24 / 1.2 = 20 frames
  const still = (rows: { id: string; uid: string; text?: string }[]) =>
    rows.map(({ id, uid, text }) => ({ id, uid, text }));
  expect(still(fast.layers)).toEqual(still(built.layers));
  // Only times moved. An edited layer's generated CSS moves to the end, so order is left out.
  const timeless = (html: string) =>
    html
      .replace(/data-[\w-]*points="[^"]*"/g, '')
      .replace(/[\d.]+(?=s\b|%)/g, '#')
      .replace(/\/\*|\*\//g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .sort();
  expect(timeless(fast.html)).toEqual(timeless(built.html));
});

test('retiming keys without naming an easing keeps the one they had', async ({ page }) => {
  const keys = (...at: number[]) => at.map((frame, i) => ({ frame, value: i * 100 }));
  const eased = [0.9, 0.1, 0.2, 1];
  const animate = (layer: string, property: string, at: number[], easing?: number[]) => ({
    op: 'animate',
    layer,
    property,
    keys: keys(...at),
    easing,
  });
  const box = { op: 'shape', id: 'shape-bar-1', left: 0, top: 600, width: 50, height: 300 };
  const { error, layers, html } = await author(
    page,
    'operations',
    JSON.stringify({
      operations: [
        box,
        animate('text-caption', 'opacity', [0, 10], eased),
        animate('text-caption', 'opacity', [5, 15]),
        animate('shape-bar-1', 'grow', [0, 10], eased),
        animate('shape-bar-1', 'grow', [5, 15]),
      ],
    }),
  );
  expect(error).toBe('');
  const caption = layers.find((l: { id: string }) => l.id === 'text-caption')!;
  expect(caption.easing).toEqual({ opacity: eased });
  expect(html).toContain('animation-timing-function: linear, cubic-bezier(0.9, 0.1, 0.2, 1)');
});

test('a filled line and a supplied picture draw as asked', async ({ page }) => {
  const picture = `url(data:image/png;base64,${'A'.repeat(600)})`;
  const { error, html } = await author(
    page,
    'operations',
    JSON.stringify({
      operations: [
        { op: 'stage', background: picture },
        {
          op: 'line',
          id: 'line-arrow-1',
          left: 0,
          top: 0,
          width: 100,
          height: 100,
          path: 'M0 50 L100 0 V100 H0 Z',
          color: '#ffffff',
          thickness: 1,
          fill: '#3f6247',
        },
      ],
    }),
  );
  expect(error).toBe('');
  expect(html).toContain(`background: ${picture};`);
  expect(html).toContain('fill="#3f6247"');
});

// Draws a scene at one moment and returns its red pixels as [x, y].
async function redPixels(page: Page, html: string, ms: number) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.setContent(html);
  await page.addStyleTag({ content: 'body { margin: 0; }' });
  await page.evaluate((ms) => {
    for (const motion of document.getAnimations()) {
      motion.pause();
      motion.currentTime = ms;
    }
  }, ms);
  const shot = (await page.screenshot()).toString('base64');
  await page.goto('/');
  return page.evaluate(async (shot) => {
    const image = new Image();
    image.src = `data:image/png;base64,${shot}`;
    await image.decode();
    const canvas = new OffscreenCanvas(1920, 1080).getContext('2d')!;
    canvas.drawImage(image, 0, 0);
    const { data } = canvas.getImageData(0, 0, 1920, 1080);
    const red: [number, number][] = [];
    for (let i = 0; i < 1920 * 1080; i++)
      if (data[i * 4]! > 127) red.push([i % 1920, Math.floor(i / 1920)]);
    return red;
  }, shot);
}

async function redRows(page: Page, html: string, times: number[]) {
  const rows: number[][] = [];
  for (const ms of times)
    rows.push([...new Set((await redPixels(page, html, ms)).map(([, y]) => y))]);
  return rows;
}

async function redArea(page: Page, html: string) {
  const red = await redPixels(page, html, 500);
  const span = (values: number[]) =>
    values.reduce(([a, b], v) => [Math.min(a!, v), Math.max(b!, v)], [Infinity, 0]);
  const [[left, right], [top, bottom]] = [span(red.map(([x]) => x)), span(red.map(([, y]) => y))];
  return { left, top, right: right! + 1, bottom: bottom! + 1, pixels: red.length };
}

test('style guide: a border on one side of a box is a warning', async ({ page }) => {
  const box = (n: number, css: string) =>
    `#shape-box-${n} { position: absolute; top: 500px; left: ${n * 200}px; width: 90px; height: 90px; ${css} }`;
  const found = await check(
    page,
    scene(
      [
        box(1, 'background: #333333; border-left: 10px solid #4faf62;'),
        box(2, 'border: 4px solid #4faf62;'),
        box(3, 'border-top: 4px solid #4faf62; border-bottom: 4px solid #4faf62;'),
        box(4, 'height: 0; border-top: 4px solid #4faf62;'),
        box(5, 'border: 4px solid #4faf62; border-width: 0 0 4px;'),
        box(6, 'border: 1px solid #ffffff; border-top: 6px solid #4faf62;'),
        '#text-heading { border-bottom: 4px solid #4faf62; }',
        '#text-caption { background: #333333; border-top: 4px solid #4faf62; }',
      ].join('\n'),
      `<p id="text-heading">Headline</p><p id="text-caption">Caption</p>${[1, 2, 3, 4, 5, 6]
        .map((n) => `<div id="shape-box-${n}"></div>`)
        .join('')}`,
    ),
  );
  expect(
    found.map(({ rule, severity, layers, measured }) => [rule, severity, ...layers, measured]),
  ).toEqual([
    [
      'oneSidedBorder',
      'warning',
      'text-caption',
      'a border on the top unlike the other three sides',
    ],
    [
      'oneSidedBorder',
      'warning',
      'shape-box-1',
      'a border on the left unlike the other three sides',
    ],
    [
      'oneSidedBorder',
      'warning',
      'shape-box-5',
      'a border on the bottom unlike the other three sides',
    ],
    [
      'oneSidedBorder',
      'warning',
      'shape-box-6',
      'a border on the top unlike the other three sides',
    ],
  ]);
});

test('style guide: words that something covers or strikes through are refused', async ({
  page,
}) => {
  const at = (css: string) => `{ position: absolute; ${css} }`;
  // Each word is 40px type in a 48px line at top: 300px, so its letters' bodies are near 324px.
  const word = (css: string, more = '') =>
    scene(
      `#text-caption { line-height: 48px; margin: 0; white-space: nowrap; } #shape-box-1 ${at(css)} ${more}`,
      '<p id="text-heading">Headline</p><p id="text-caption">Before the stay</p><div id="shape-box-1"></div>',
    );
  const line = 'left: 0; top: 323px; width: 900px;';
  const measured = async (html: string) => (await check(page, html)).map((f) => f.measured);
  const struck = ['shape-box-1 runs through a line like a strikethrough'];
  const under = 'z-index: -1;';
  const ground = '.scene { background: #ffffff; color: #101010; isolation: isolate; }';

  expect(
    await measured(word(`${line} height: 3px; background: #006838; ${under}`, ground)),
  ).toEqual(struck);
  expect(await measured(word(`${line} height: 3px; background: #006838;`, ground))).toEqual(struck);
  // A faint gridline, an underline, a highlight and a card behind the words are all fine.
  for (const css of [
    `${line} height: 3px; background: #ebe9e4; ${under}`,
    'left: 0; top: 343px; width: 900px; height: 3px; background: #006838;',
    `left: 0; top: 320px; width: 900px; height: 24px; background: #8bbff5; ${under}`,
    `left: 0; top: 280px; width: 900px; height: 90px; background: #006838; ${under}`,
  ])
    expect(await measured(word(css, ground)), css).toEqual([]);
  // A card over the end of a pill, and the same card under it.
  const pill = '#text-caption { background: #302e2d; color: #ffffff; padding: 0 40px; }';
  const card = 'left: 390px; top: 200px; width: 400px; height: 300px; background: #ffffff;';
  expect(await measured(word(card, pill))).toEqual([
    expect.stringMatching(/^shape-box-1 covers \d+% of a line$/),
  ]);
  expect(
    await measured(word(`${card} ${under}`, `${pill} .scene { isolation: isolate; }`)),
  ).toEqual([]);
  // A clear overlay hides nothing, and neither does a card that has left by then.
  expect(await measured(word(`${card} background: rgba(255, 255, 255, 0.2);`, pill))).toEqual([]);
  expect(
    await measured(
      word(`${card} animation: off 0.2s both;`, `${pill} @keyframes off { to { opacity: 0; } }`),
    ),
  ).toEqual([]);
});

test('a rising headline stays behind one fixed edge and lands whole', async ({ page }) => {
  const operations = [
    { op: 'stage', clear: true, seconds: 1, background: '#000000' },
    {
      op: 'text',
      id: 'text-heading',
      text: 'gypsy jumps',
      left: 100,
      top: 300,
      style: { 'font-size': '100px', 'line-height': '100px', color: '#ff0000' },
    },
    {
      op: 'animate',
      layer: 'text-heading',
      property: 'rise',
      keys: [
        { frame: 6, value: 0 },
        { frame: 16, value: 100 },
      ],
      easing: 'linear',
    },
  ];
  const { error, html, findings } = await author(
    page,
    'operations',
    JSON.stringify({ operations }),
  );
  expect(error).toBe('');
  expect(findings).toEqual([]);
  const rows = await redRows(page, html, [100, 200, 300, 400, 900]);
  const [before, start, third, later, landed] = rows;
  expect([before, start]).toEqual([[], []]);
  // The edge is a tenth of the box below it, at 410px, for as long as the words are crossing it.
  expect(third!.at(-1)).toBe(409);
  expect(later!.at(-1)).toBeLessThanOrEqual(409);
  expect(third![0]!).toBeGreaterThan(later![0]!);
  expect(later![0]!).toBeGreaterThan(landed![0]!);
  // Landed, its descenders are inside the edge.
  expect(landed!.at(-1)).toBeLessThan(409);
});

test('wrapped text leaves no stray word, and nowrap still holds one line', async ({ page }) => {
  const text = (id: string, style = {}) => ({
    op: 'text',
    id,
    text: 'What the agent says it did',
    left: 100,
    top: id === 'text-heading' ? 100 : 400,
    style: { 'font-size': '60px', 'line-height': '60px', width: '720px', ...style },
  });
  const operations = [
    { op: 'stage', clear: true, seconds: 1 },
    text('text-heading'),
    text('text-label-1', { 'font-size': '50px', width: '300px', 'white-space': 'nowrap' }),
  ];
  const { error, html } = await author(page, 'operations', JSON.stringify({ operations }));
  expect(error).toBe('');
  await page.setContent(html);
  const lines = (id: string) =>
    page.locator(`#${id}`).evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return Array.from(range.getClientRects(), ({ width }) => width);
    });
  const [first, last, ...more] = await lines('text-heading');
  expect(more).toEqual([]);
  expect(last! / first!).toBeGreaterThan(0.6);
  expect(await lines('text-label-1')).toHaveLength(1);
});

test('lines that share a left edge look aligned, and other text stays put', async ({ page }) => {
  // The headline's margin once its slide is accepted, as an edit of `from` or as a new slide.
  const margins = (css: string, body: string, from?: string) =>
    page.evaluate(
      async ({ html, from }) => {
        const [{ alignEdges }, { cleanScene, parseScene }, { getDecl }] = await Promise.all([
          import('/src/authoring.ts' as string),
          import('/src/scene-stage.ts' as string),
          import('/src/scene.ts' as string),
        ]);
        const original = cleanScene(from, [], '30') as string;
        const draft = cleanScene(html, parseScene(original).layers, '30') as string;
        const once = (await alignEdges(draft, original)) as string;
        const twice = (await alignEdges(once, original)) as string;
        const read = (id: string) => parseFloat(getDecl(once, `#${id}`, 'margin-left') ?? '0');
        return {
          heading: read('text-heading'),
          caption: read('text-caption'),
          settled: twice === once,
        };
      },
      { html: scene(css, body), from: from ?? scene('', '<i id="shape-box-1"></i>') },
    );
  const words = (heading: string, caption = 'Compare') =>
    `<p id="text-heading">${heading}</p><p id="text-caption">${caption}</p>`;
  const big = '#text-heading { font-size: 160px; }';
  const still = { heading: 0, caption: 0, settled: true };

  // A round letter hangs out a little, and a T, whose stem is far from its edge, further.
  const round = await margins(big, words('Check'));
  expect(round).toMatchObject({ caption: 0, settled: true });
  // Its ink starts about 5px further in than the caption's; past that it hangs by under 5% of 160px.
  expect(round.heading).toBeLessThan(-6);
  expect(round.heading).toBeGreaterThan(-13);
  expect((await margins(big, words('Take', 'Hold'))).heading).toBeLessThan(
    (await margins(big, words('Hold', 'Hold'))).heading - 5,
  );
  // A margin the slide already has is moved, not replaced. The caption is on the same edge.
  const inset = `${big} #text-heading { left: 80px; margin: 0 0 0 20px; }`;
  expect((await margins(inset, words('Check'))).heading).toBeCloseTo(20 + round.heading, 1);

  expect(await margins(`${big} p { text-align: center; }`, words('Check'))).toEqual(still);
  expect(await margins(`${big} #text-heading { left: 60px; }`, words('Check'))).toEqual(still);
  // An edit leaves a headline where its user put it.
  expect(await margins(big, words('Check'), scene('', words('Check')))).toEqual(still);
});

test('ring slices meet on one circle, whatever share they take', async ({ page }) => {
  const slice = (n: number, from: number, to: number) => ({
    op: 'arc',
    id: `line-segment-${n}`,
    left: 700,
    top: 300,
    size: 400,
    from,
    to,
    color: '#ff0000',
    thickness: 60,
  });
  const reply = (...slices: object[]) =>
    JSON.stringify({
      operations: [{ op: 'stage', clear: true, background: '#000000' }, ...slices],
    });
  const areas = [];
  for (const slices of [
    [slice(1, 0, 100)],
    [slice(1, 0, 50), slice(2, 50, 80), slice(3, 80, 100)],
    [slice(1, 0, 25)],
  ]) {
    const { error, html } = await author(page, 'operations', reply(...slices));
    expect(error).toBe('');
    areas.push(await redArea(page, html));
  }
  const [whole, split, quarter] = areas;
  const ring = Math.PI * (200 ** 2 - 140 ** 2);
  expect(whole).toMatchObject({ left: 700, top: 300, right: 1100, bottom: 700 });
  expect(split).toMatchObject({ left: 700, top: 300, right: 1100, bottom: 700 });
  expect(Math.abs(whole!.pixels - ring)).toBeLessThan(ring * 0.01);
  expect(Math.abs(split!.pixels - ring)).toBeLessThan(ring * 0.01);
  // The first quarter is the top right one.
  expect(quarter).toMatchObject({ left: 900, top: 300, right: 1100, bottom: 500 });
  const { error } = await author(page, 'operations', reply(slice(1, 80, 50)));
  expect(error).toContain('Hint: Make to larger than from.');
});

test('a drawn line ends round past its box unless it asks for flat ends', async ({ page }) => {
  const line = (n: number, more = {}) => ({
    op: 'line',
    id: `line-arrow-${n}`,
    left: 200,
    top: n * 200,
    width: 400,
    height: 40,
    path: 'M0 20 L400 20',
    color: '#ff0000',
    thickness: 40,
    ...more,
  });
  const draw = (layer: string) => ({
    op: 'animate',
    layer,
    property: 'draw',
    keys: [
      { frame: 10, value: 0 },
      { frame: 20, value: 100 },
    ],
  });
  const operations = [
    { op: 'stage', clear: true, seconds: 1, background: '#000000' },
    line(1),
    line(2, { ends: 'flat' }),
    line(3, { thickness: 20 }),
    {
      op: 'style',
      layer: 'line-arrow-3',
      style: { 'stroke-linecap': 'butt', 'stroke-width': '40px' },
    },
    draw('line-arrow-1'),
    draw('line-arrow-2'),
  ];
  const { error, html } = await author(page, 'operations', JSON.stringify({ operations }));
  expect(error).toBe('');

  // Where each line starts and stops across one row, at one moment. The third row is one only the
  // thicker line reaches.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.setContent(html);
  await page.addStyleTag({ content: 'body { margin: 0; }' });
  const spans = async (ms: number) => {
    await page.evaluate((ms) => {
      for (const motion of document.getAnimations()) {
        motion.pause();
        motion.currentTime = ms;
      }
    }, ms);
    const shot = (await page.screenshot()).toString('base64');
    return page.evaluate(async (shot) => {
      const image = new Image();
      image.src = `data:image/png;base64,${shot}`;
      await image.decode();
      const canvas = new OffscreenCanvas(1920, 1080).getContext('2d')!;
      canvas.drawImage(image, 0, 0);
      return [220, 420, 605].map((y) => {
        const { data } = canvas.getImageData(0, y, 1920, 1);
        const lit = [...Array(1920).keys()].filter((x) => data[x * 4]! > 127);
        return lit.length ? [lit[0], lit.at(-1)! + 1] : [];
      });
    }, shot);
  };
  expect(await spans(0)).toEqual([[], [], [200, 600]]);
  expect(await spans(900)).toEqual([
    [180, 620],
    [200, 600],
    [200, 600],
  ]);
});

test('messages with the same words get identical bubbles on either side of the column', async ({
  page,
}) => {
  const long = 'Your order left our warehouse this morning and should reach you on Friday. ';
  const message = (n: number, from: string, text: string) => ({
    op: 'message',
    id: `text-message-${n}`,
    text,
    from,
    left: 200,
    top: n * 200 - 150,
    width: 1000,
    style: { 'font-size': '32px', background: n % 2 ? '#e9ece0' : '#f1eee3' },
  });
  const operations = [
    { op: 'stage', clear: true, seconds: 1 },
    message(1, 'left', 'Where is my order?'),
    message(2, 'right', 'Where is my order?'),
    message(3, 'left', long),
    message(4, 'right', long),
    {
      op: 'animate',
      layer: 'text-message-2',
      property: 'opacity',
      keys: [
        { frame: 2, value: 0 },
        { frame: 9, value: 100 },
      ],
    },
  ];
  const { error, html, findings } = await author(
    page,
    'operations',
    JSON.stringify({ operations }),
  );
  expect(error).toBe('');
  expect(findings).toEqual([]);
  const boxes = await page.evaluate(async (html) => {
    const { mount, parseScene, holdFrame } = await import('/src/scene-stage.ts' as string);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:1920px;height:1080px';
    document.body.append(host);
    mount(host, parseScene(html), false);
    holdFrame(host, 29, 30);
    return [1, 2, 3, 4].map((n) => {
      const r = host.shadowRoot!.querySelector(`#text-message-${n}`)!.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width, height: r.height };
    });
  }, html);
  const [ask, askRight, reply, replyRight] = boxes as [Box, Box, Box, Box];
  expect(askRight.width).toBeCloseTo(ask.width, 2);
  expect(askRight.height).toBe(ask.height);
  expect([ask.left, askRight.right]).toEqual([200, expect.closeTo(1200, 2)]);
  expect(ask.width).toBeLessThan(750);
  expect([reply.width, replyRight.width]).toEqual([750, 750]);
  expect(reply.height).toBeGreaterThan(ask.height);
  expect(replyRight.height).toBe(reply.height);
});

test('a new layer is refused for a name that is wrong, and reported for one that is not listed', async ({
  page,
}) => {
  const names = (body: string, from = scene('')) =>
    page.evaluate(
      async ({ draft, from }) => {
        const [{ checkDraft }, { cleanScene, parseScene }] = await Promise.all([
          import('/src/authoring.ts' as string),
          import('/src/scene-stage.ts' as string),
        ]);
        const original = cleanScene(from, [], '30') as string;
        const next = cleanScene(draft, parseScene(original).layers, '30') as string;
        const { findings } = await checkDraft(next, original);
        return (findings as Finding[])
          .filter((f) => f.rule === 'layerName')
          .map((f) => `${f.severity} ${f.measured}`);
      },
      { draft: scene('', body), from },
    );
  const head = '<p id="text-heading">Headline</p>';
  for (const [body, measured] of [
    ['<p id="element-2">Hi</p>', ['error "element-2" on a layer with words']],
    ['<p id="text-2">Hi</p>', ['warning "text-2"']],
    ['<p id="text-banana-1">Hi</p>', ['warning "text-banana-1"']],
    ['<div id="shape-box-1">Hi</div>', ['error "shape-box-1" on a layer with words']],
    ['<p id="text-label-1"> &nbsp;</p>', ['error "text-label-1" on a layer without words']],
    ['<p>Hi</p>', ['error "Hi" outside any layer']],
    ['<p id="text-label-1" data-layer-name="Element 2">Hi</p>', ['error the label "Element 2"']],
    ['<p id="text-label-1" data-layer-name="Text label 1">Hi</p>', []],
    // A box around a text layer has no words of its own, however the tags nest.
    ['<div id="shape-box-1"><div></div><div id="text-step-1"><div></div>Hi</div></div>', []],
    ['<svg id="line-curve-1" viewBox="0 0 9 9"><path d="M0 0L9 9"/></svg>', []],
    // A gradient's id names a paint, not a layer.
    [
      '<svg id="line-icon-1" viewBox="0 0 9 9"><defs><linearGradient id="fade"><stop offset="0"/></linearGradient></defs><path d="M0 0L9 9" stroke="url(#fade)"/></svg>',
      [],
    ],
  ] as [string, string[]][])
    expect(await names(head + body), body).toEqual(measured);
  // An older slide's names are left alone; a new one beside them is not.
  const old = `${head}<p id="element-2">Hi</p>`;
  expect(await names(old, scene('', old))).toEqual([]);
  expect(await names(`${old}<p id="element-3">Hi</p>`, scene('', old))).toEqual([
    'error "element-3" on a layer with words',
  ]);
  // A label the user chose stays theirs; a prompt may rename a layer they had, and says so.
  const named = (label: string) => `<p id="text-heading" data-layer-name="${label}">Headline</p>`;
  expect(await names(named('Hook'), scene('', named('Hook')))).toEqual([]);
  expect(await names(named('Opener'), scene('', named('Hook')))).toEqual([
    'warning the label "Opener"',
  ]);
});

test('a refused operation names itself and keeps nothing', async ({ page }) => {
  const list = (...operations: object[]) => JSON.stringify({ operations });
  const good = { op: 'write', layer: 'text-caption', text: 'New' };
  for (const [bad, message] of [
    [{ op: 'fetch', url: 'https://example.com' }, 'No operation "fetch"'],
    [{ op: 'write', layer: 'text-gone', text: 'x' }, 'No layer "text-gone"'],
    [
      { op: 'style', layer: 'text-caption', style: { color: 'red; } body { color: blue' } },
      'not a supported color',
    ],
    [
      {
        op: 'style',
        layer: 'text-caption',
        style: { background: 'url(https://example.com/a.png)' },
      },
      'not a supported background',
    ],
    // Not only a picture.
    [
      {
        op: 'style',
        layer: 'text-caption',
        style: {
          background: `url(data:image/png;base64,${'A'.repeat(600)}); } body { color: red`,
        },
      },
      'not a supported background',
    ],
    [
      { op: 'style', layer: 'text-caption', style: { 'animation-name': 'x' } },
      'cannot set animation-name. Styles: left, top',
    ],
    [
      {
        op: 'animate',
        layer: 'text-caption',
        property: 'opacity',
        keys: [{ frame: 60, value: 0 }],
      },
      'past the last frame',
    ],
    [{ op: 'text', id: 'text-heading', text: 'x', left: 0, top: 0 }, 'already exists'],
  ] as const) {
    const { error, html } = await author(page, 'operations', list(good, bad));
    expect(error).toContain('Operation 2');
    expect(error).toContain(message);
    expect(error).toMatch(/\nHint: \S/);
    expect(html).toBe('');
  }
  const { error } = await author(page, 'operations', `${list(good)} Done!`);
  expect(error).toMatch(/^The reply is not valid JSON: .*\nHint: .*Reply with one JSON object/);
  // Shows the surplus bracket and what stands before it.
  const { error: extra } = await author(page, 'operations', `${list(good)}]`);
  expect(extra).toContain('"text":"New"}]}[HERE]]\n');
  expect(extra).toContain('Delete everything after it.');
});

test('a script has no way out but the operations, and cannot run on', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const names = ['fetch', 'document', 'window', 'self', 'globalThis', 'localStorage', 'indexedDB'];
  const probe = [
    ...names,
    'postMessage',
    'XMLHttpRequest',
    'WebSocket',
    'importScripts',
    'setTimeout',
  ];
  const seen = await author(
    page,
    'script',
    `write({ layer: "text-caption", text: JSON.stringify([${probe.map((n) => `typeof ${n}`).join(',')}]) });`,
  );
  expect(seen.error).toBe('');
  const caption = seen.layers.find((l: { id: string }) => l.id === 'text-caption')!;
  expect(JSON.parse(caption.text)).toEqual(probe.map(() => 'undefined'));
  for (const [code, message] of [
    ['fetch("https://example.com/leak")', 'fetch'],
    ['(() => {}).constructor("return self")()', ''],
    ['for (;;) { try { layers(); } catch {} }', 'may make 600 calls'],
    [
      'write({ layer: "text-gone", text: "x" }); write({ layer: "text-caption", text: "x" });',
      'No layer',
    ],
    ['write({ layer: "text-caption", text: "half" }); throw new Error("stop");', 'stop'],
  ] as const) {
    const started = Date.now();
    const { error, html } = await author(page, 'script', code);
    expect(error, code).not.toBe('');
    expect(error).toContain(message);
    expect(error).toMatch(/\nHint: \S/);
    expect(html).toBe('');
    expect(Date.now() - started).toBeLessThan(15_000);
  }
  expect(requests.filter((url) => url.includes('example.com'))).toEqual([]);
});

test('a script that runs on is ended from outside', async ({ page }) => {
  // One regular expression runs on the host engine, where the interpreter cannot stop it.
  for (const code of ['while (true) {}', '/^(a+)+$/.test("a".repeat(40) + "!")']) {
    const error = await page.evaluate(async (code) => {
      const { runScript, SCRIPT_LIMITS } = await import('/src/authoring.ts' as string);
      const limits = { ...SCRIPT_LIMITS, wallMs: 3000 };
      return runScript('', code, null, new AbortController().signal, limits).then(
        () => 'finished',
        (reason: Error) => reason.message,
      );
    }, code);
    expect(error, code).toMatch(/^The script ran out of time\.\nHint: \S/);
  }
});

test('a script can wait for a slow measurement and act on it', async ({ page }) => {
  const { html, right } = await page.evaluate(async (from) => {
    const [{ runScript, checkDraft }, { cleanScene }] = await Promise.all([
      import('/src/authoring.ts' as string),
      import('/src/scene-stage.ts' as string),
    ]);
    const start = cleanScene(from, [], '30');
    let right = 0;
    const measure = async (draft: string) => {
      await new Promise((done) => setTimeout(done, 2500));
      const read = await checkDraft(draft, start);
      right = read.layers.find(({ layer }: { layer: string }) => layer === 'text-caption').box
        .right;
      return read;
    };
    const code = `const { layers } = await measure();
      const { box } = layers.find(({ layer }) => layer === "text-caption");
      text({ id: "text-note-1", text: "YoY", left: Math.round(box.right) + 30, top: 300 });`;
    const { signal } = new AbortController();
    return { html: (await runScript(start, code, measure, signal)) as string, right };
  }, scene(''));
  expect(right).toBeGreaterThan(100);
  expect(html).toMatch(new RegExp(`#text-note-1 {[^}]*left: ${Math.round(right) + 30}px`));
});
