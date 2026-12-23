import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { characterCount, visibleCount, typingEnd, typingRate } from './typed-text';
import {
  fontsIn,
  getDecl,
  getRule,
  getText,
  getTiming,
  localCss,
  misnamed,
  offVocabulary,
  SCENE_PROMPT,
  sceneFromReply,
  setDecl,
  setText,
  setTiming,
  toNumber,
  withoutStills,
} from './scene';

const scene = readFileSync('public/scenes/agent-flow.html', 'utf8');

it('types whole graphemes, counts spaces, and retimes within the last available frame', () => {
  const count = characterCount('e\u0301 👩🏽‍💻\r\nZ');
  expect(count).toBe(4);
  expect([0, 24.99, 25, 100].map((p) => visibleCount(count, p))).toEqual([0, 0, 1, 4]);
  expect(typingRate(4, 12, 30)).toBe(10);
  expect(typingEnd(4, 20, 30, 5, 19)).toBe(11);
  expect(typingEnd(4, 2, 30, 5, 19)).toBe(19);
});

describe('scene text edits', () => {
  it('reads a layer rule, not a longer selector or a longer property', () => {
    expect(getDecl(scene, '#shape-box-1', 'animation-delay')).toBe('1.2s');
    expect(getDecl(scene, '#shape-box-1', 'left')).toBe('280px');
    expect(getDecl(scene, '#shape-box-1', 'color')).toBe('#b9e4c0');
    expect(getDecl(scene, '#shape-box-1', 'width')).toBeUndefined();
  });

  it('changes exactly one line when the rule declares the property', () => {
    const next = setDecl(scene, '#shape-box-2', 'animation-delay', '5.5s');
    const before = scene.split('\n');
    const changed = next.split('\n').filter((line, i) => line !== before[i]);
    expect(changed).toEqual(['        animation-delay: 5.5s;']);
    expect(getDecl(next, '#shape-box-2', 'animation-delay')).toBe('5.5s');
    expect(getDecl(next, '#shape-box-1', 'animation-delay')).toBe('1.2s');
  });

  it('adds a missing declaration, and a missing rule', () => {
    const added = setDecl(scene, '#shape-box-1', 'rotate', '4deg');
    expect(getDecl(added, '#shape-box-1', 'rotate')).toBe('4deg');
    expect(getDecl(added, '#shape-box-1', 'left')).toBe('280px');
    expect(added.split('\n').length).toBe(scene.split('\n').length + 1);
    expect(getDecl(setDecl(scene, '#new', 'opacity', '0.5'), '#new', 'opacity')).toBe('0.5');
  });
});

describe('scene css stays local', () => {
  it('keeps the layout, paint and texture CSS that models write', () => {
    const grain = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E")`;
    for (const css of [
      '.a{border-top:6px solid #006838;padding-left:4px;stroke-linecap:round;pointer-events:none}',
      '.a{background-image:repeating-linear-gradient(red,blue);mix-blend-mode:overlay}',
      '.a{filter:url(#soft);backdrop-filter:blur(2px) saturate(135%)}',
      `.scene::after{content:"";background-image:${grain}}`,
    ])
      expect(localCss(css)).toBe(css);
  });

  it('refuses addresses, scripts and words outside a text layer', () => {
    const svg = (inner: string) => `url("data:image/svg+xml,%3Csvg%3E${inner}%3C/svg%3E")`;
    for (const css of [
      '.a::before{content:"Words"}',
      '.a{filter:url("https://example.com/a.svg#x")}',
      '.a{background-image:url(#x)}',
      '.a:hover{color:red}',
      `.a{background-image:${svg('%3Ctext%3EWords%3C/text%3E')}}`,
      `.a{background-image:${svg('%3Csvg:text%3EWords%3C/svg:text%3E')}}`,
      `.a{filter:${svg('')}}`,
    ])
      expect(localCss(css)).toBe('');
  });

  it('accepts the drawing vocabulary but rejects resource tokens in any declaration', () => {
    const drawing = '@keyframes fade { from { opacity: 0 } } .box { color: rgb(1 2 3) }';
    expect(localCss(drawing)).toBe(drawing);
    for (const value of ['url(local.png)', 'url("local.png")', 'image-set("local.png" 1x)'])
      for (const property of ['background', 'fill', 'clip-path', '--return-head'])
        expect(localCss(`.box { ${property}: ${value} }`)).toBe('');
    expect(localCss('@import "local.css";')).toBe('');
  });

  it('keeps neighboring declarations and keyframes when filtering a mixed sheet', () => {
    const motion = '@keyframes fade{from{opacity:0}to{opacity:1}}';
    const valid = 'color:red;font-family:"A;B";opacity:1';
    const mixed = 'color:red;cursor:none;font-family:"A;B";color:unknown(1);opacity:1';
    expect(localCss(mixed)).toBe(valid);
    expect(localCss(`@media print{.other{width:1px}}${motion}.a{${mixed}}`)).toBe(
      `${motion}.a{${valid}}`,
    );
    expect(localCss(`.a{${mixed}} /* < */`)).toContain(`.a{${valid}}`);
  });

  it('keeps artwork on either side of a less-than token without serializing markup', () => {
    const sheet = '.a{font-size:64px;/* </style> */font-family:"</style>";opacity:1}';
    const result = localCss(sheet);
    expect(result).toContain('font-size:64px');
    expect(result).toContain('opacity:1');
    expect(result).not.toMatch(/<|font-family/);
    expect(localCss('left:5px;width:2 < 3;top:6px')).toBe('left:5px;top:6px');
  });

  it('keeps embedded stills, frosted blur and tint but no address or scriptable picture', () => {
    const jpeg = 'data:image/jpeg;base64,/9j/AA==';
    for (const css of [
      `.p { background: url("${jpeg}") center / cover; }`,
      '.p { background: url(data:image/png;base64,AAAA); }',
      '.g { backdrop-filter: blur(56px); }',
      '.p { filter: brightness(120%); }',
      '.g { background: color-mix(in srgb, currentColor 40%, transparent); }',
    ])
      expect(localCss(css)).toBe(css);
    for (const source of [
      '"https://example.com/a.jpg"',
      'https://example.com/a.jpg',
      '"data:image/svg+xml;base64,AAAA"',
      '"data:text/html;base64,AAAA"',
      '"cat.jpg"',
      `"${jpeg}#x"`,
    ])
      expect(localCss(`.p { background: url(${source}); }`)).toBe('');
    expect(localCss(`@import url("${jpeg}");`)).toBe('');
  });

  it('sends a short name for each still and puts the picture back in the reply', () => {
    const [a, b] = ['data:image/png;base64,AAAA', 'data:image/webp;base64,BBBB'];
    const { short, restore } = withoutStills(`url("${a}") url(${b}) url("${a}")`);
    expect(short).toBe('url("clipper-still-1") url(clipper-still-2) url("clipper-still-3")');
    expect(restore('url("clipper-still-3") url(clipper-still-2) clipper-still-9')).toBe(
      `url("${a}") url(${b}) clipper-still-9`,
    );
  });

  it('keeps every kind of embedded media out of a prompt, or refuses to send it', () => {
    const gif = `data:image/gif;base64,${'R0lGOD'.repeat(20)}`;
    const escaped = `d\\61ta:image/gif;base64,${'R0lGOD'.repeat(20)}`;
    expect(withoutStills(`<img src="${gif}">`).short).toBe('<img src="clipper-still-1">');
    expect(withoutStills('<p>Big data: 2024</p>').short).toBe('<p>Big data: 2024</p>');
    for (const text of [
      `.p { background: url("${escaped}"); }`,
      '.p { background: url("data:image/svg+xml,<svg onload=x>"); }',
      'url(data:image/gif;base64,R0lG)'.replace('data:', 'd\\61ta:'),
      `<img src="data:image/gif;base64,${'R0lGOD'.repeat(12)}\n  R0lG">`,
      `.p { background: url(\n  "data:image/png;base64,iVBORw0KGgo\n  AAAA"); }`,
    ])
      expect(() => withoutStills(text)).toThrow(/Nothing was sent/);
  });

  it('shows a layer rule as written', () => {
    expect(getRule(scene, '#shape-box-1')).toMatch(
      /^#shape-box-1 \{\n {2}left: 280px;\n[\s\S]*;\n\}$/,
    );
    expect(getRule(scene, '#nope')).toBeUndefined();
  });
});

describe('model replies', () => {
  it('takes the fenced file and refuses a reply without a scene', () => {
    expect(sceneFromReply(`Here you go:\n\`\`\`html\n${scene}\`\`\`\nDone.`)).toBe(scene.trim());
    expect(() => sceneFromReply('Sorry, I cannot help with that.')).toThrow(/scene file/);
  });
});

describe('scene text a model might write', () => {
  const wrap = (css: string) => `<style>${css}</style><main class="scene"></main>`;

  it('leaves a grouped rule alone and gives the layer a rule of its own', () => {
    const next = setDecl(wrap('#a, #b { opacity: 0.3; }'), '#b', 'opacity', '0.8');
    expect(next).toContain('#a, #b { opacity: 0.3; }');
    expect(getDecl(next, '#b', 'opacity')).toBe('0.8');
    expect(getDecl(next, '#a', 'opacity')).toBeUndefined();
  });

  it('skips a commented-out rule and a commented-out declaration', () => {
    const scene = wrap('/* #a { } #b { opacity: 0; } */\n#b { /* opacity: 0.1; */ opacity: 0.3; }');
    expect(getDecl(scene, '#b', 'opacity')).toBe('0.3');
    expect(setDecl(scene, '#b', 'opacity', '0.8')).toBe(
      wrap('/* #a { } #b { opacity: 0; } */\n#b { /* opacity: 0.1; */ opacity: 0.8; }'),
    );
  });

  it('edits a minified first rule, and the last rule when a layer has two', () => {
    expect(setDecl(wrap('#b{opacity:.3}'), '#b', 'opacity', '0.8')).toBe(wrap('#b{opacity:0.8}'));
    const twice = wrap('#b { left: 1px; }\n#b { left: 2px; }');
    expect(getDecl(twice, '#b', 'left')).toBe('2px');
    expect(setDecl(twice, '#b', 'left', '9px')).toBe(wrap('#b { left: 1px; }\n#b { left: 9px; }'));
    expect(setDecl(wrap('#b {}'), '#b', 'left', '9px')).toBe(wrap('#b { left: 9px; }'));
  });

  it('refuses a reply whose only scene is part of a longer class name', () => {
    expect(() => sceneFromReply(wrap('').replace('"scene"', '"scene-title"'))).toThrow(
      /scene file/,
    );
    expect(sceneFromReply('<style></style><main class="dark scene wide"></main>')).toContain(
      'dark',
    );
  });

  it('reads and writes a layer bar in frames, as a delay and duration that land on them', () => {
    expect(getTiming(scene, 'shape-box-1')).toEqual({ start: 36, end: 54 }); // 1.2s + 0.6s at 30 fps
    expect(toNumber('600ms', 0)).toBe(0.6);
    expect(getTiming(wrap('#b { left: 1px; }'), 'b')).toBeUndefined();
    const moved = setTiming(scene, 'shape-box-1', 10, 31);
    expect(getDecl(moved, '#shape-box-1', 'animation-delay')).toBe('0.3333s');
    expect(getDecl(moved, '#shape-box-1', 'animation-duration')).toBe('0.7s');
    expect(getTiming(moved, 'shape-box-1')).toEqual({ start: 10, end: 31 });
    expect(getTiming(moved, 'shape-box-2')).toEqual(getTiming(scene, 'shape-box-2'));
  });

  it('edits the text of a text layer only, and writes markup as text', () => {
    expect(getText(scene, 'text-step-1')).toBe('Understand');
    expect(getText(scene, 'line-arrow-1')).toBeUndefined();
    const next = setText(scene, 'text-step-1', 'Read & <b>plan</b> ');
    expect(next).toContain(
      '<p id="text-step-1" class="step">Read &amp; &lt;b&gt;plan&lt;/b&gt; </p>',
    );
    expect(getText(next, 'text-step-1')).toBe('Read & <b>plan</b> ');
    expect(getText(next, 'text-step-2')).toBe('Act');
    expect(setText(scene, 'line-arrow-1', 'x')).toBe(scene);
  });

  it('names every layer by its kind, and finds the names the vocabulary does not list', () => {
    expect(misnamed(scene)).toEqual([]);
    expect(offVocabulary(scene)).toEqual([]);
    // A layer that holds words is text, whatever it is called; an empty one is a shape.
    const boxed = scene
      .replaceAll('text-step-2', 'shape-box-9')
      .replaceAll('shape-box-3', 'text-box-3')
      .replaceAll('line-arrow-1', 'shape-arrow-1');
    expect(misnamed(boxed)).toEqual(['shape-arrow-1', 'shape-box-9', 'text-box-3']);
    const odd = scene
      .replaceAll('text-label-2', 'text-label-two') // a numbered entry needs a number
      .replaceAll('text-kicker', 'text-kicker-1') // a single entry takes none
      .replaceAll('text-badge-3', 'text-price-3') // a new word is right by kind, and not listed
      .replace('@keyframes pop', '@keyframes zoom');
    expect(misnamed(odd)).toEqual([]);
    expect(offVocabulary(odd)).toEqual(['text-kicker-1', 'text-label-two', 'text-price-3', 'zoom']);
    expect(SCENE_PROMPT).toContain('"id":"text-badge-N"'); // the session opener carries the file
  });

  it('finds the Clipper fonts a scene names, and no family that only starts like one', () => {
    expect(fontsIn(scene).map((font) => font.family)).toEqual(['Inter', 'Source Serif 4']);
    const set = setDecl(scene, '#shape-box-1', 'font-family', "'Lora', serif");
    expect(fontsIn(set).map((font) => font.family)).toContain('Lora');
    expect(fontsIn(wrap('#b { font-family: "Inter Tight-ish", Interstate; }'))).toEqual([]);
  });
});
