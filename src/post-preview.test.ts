import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  LINK_CAP,
  buildLink,
  decodeLink,
  posterBudget,
  estimateCost,
  formatUsd,
  intentUrl,
  replyUrl,
  toBase64Url,
  toXeetPost,
  type SharedPost,
} from './post-preview';

const author = { name: 'Mite404', handle: 'mite404' };
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xfe]);
const video = (extra: Partial<NonNullable<SharedPost['media']>> = {}) => ({
  kind: 'video' as const,
  width: 1920,
  height: 1080,
  duration: 42,
  poster: JPEG,
  ...extra,
});
const PAGE = 'https://clipper.example/post.html';
// The link for `post`, failing the test when there is none.
const encodeLink = (page: string, post: SharedPost) => {
  const built = buildLink(page, post);
  if (!('link' in built)) throw new Error(built.problem);
  return built.link;
};
// A link with its JSON head swapped for `head`, as a forged or damaged link would carry it.
const forged = (head: unknown, poster = '') =>
  `#1.${toBase64Url(new TextEncoder().encode(JSON.stringify(head)))}${poster}`;

describe('toXeetPost', () => {
  it('attaches the poster as the video, at its size and duration, and no link card', () => {
    const post = toXeetPost({ text: 'hi https://a.co/x', author, media: video() });
    expect(post.media).toEqual([
      {
        kind: 'video',
        width: 1920,
        height: 1080,
        data: '/9j/4AECA/4=',
        alt: undefined,
        duration: 42,
      },
    ]);
    expect(post.links).toBeUndefined();
  });

  it('draws a still as an image without a duration and carries trimmed alt text', () => {
    const post = toXeetPost({ text: 'hi', author, media: video({ kind: 'image', alt: ' a ' }) });
    expect(post.media?.[0]).toMatchObject({ kind: 'image', alt: 'a', duration: undefined });
  });

  it('gives only the last URL a card when nothing is attached', () => {
    const post = toXeetPost({ text: 'a https://one.co/x and https://www.two.co/y?z=1.', author });
    expect(Object.keys(post.links ?? {})).toEqual(['https://www.two.co/y?z=1']);
    expect(post.links?.['https://www.two.co/y?z=1']?.domain).toBe('two.co');
  });
});

describe('preview link', () => {
  it('round-trips a post with its poster, and the page draws the same post', () => {
    const post: SharedPost = { text: 'Ship it 🎬 https://clipper.dev', author, media: video() };
    const link = encodeLink(`${PAGE}#old`, post);
    expect(link.startsWith(`${PAGE}#1.`)).toBe(true);
    const back = decodeLink(new URL(link).hash);
    expect(back).toEqual(post);
    expect(toXeetPost(back)).toEqual(toXeetPost(post));
  });

  it('keeps a text-only link with emoji, CJK and a URL well under 2,000 characters', () => {
    const text = `${'Cut a walkthrough 🎬👩🏽‍💻 日本語 '.repeat(8)}https://clipper.dev/demo?x=1`;
    const link = encodeLink(PAGE, { text, author });
    expect(link.length).toBeLessThan(2_000);
    expect(decodeLink(new URL(link).hash)).toEqual({ text, author });
  });

  it('pins the cap an email client must carry', () => {
    expect(LINK_CAP).toBe(60_000);
    expect(() => decodeLink(`#1.${'A'.repeat(LINK_CAP)}`)).toThrow('too long');
  });

  it('refuses an empty, newer, damaged or forged link with a reason', () => {
    expect(() => decodeLink('')).toThrow('no post');
    expect(() => decodeLink('#2.e30')).toThrow('newer version');
    expect(() => decodeLink('#1.not*base64')).toThrow('damaged');
    expect(() => decodeLink('#1.e30.x.y')).toThrow('damaged');
    expect(() => decodeLink(forged({ t: 'hi', n: 'A', h: 'bad handle!' }))).toThrow('damaged');
    const media = { k: 'v', w: 16, h: 9 };
    const png = `.${toBase64Url(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))}`;
    expect(() => decodeLink(forged({ t: 'hi', n: 'A', h: 'a', m: media }, png))).toThrow('damaged');
    expect(() => decodeLink(forged({ t: 'hi', n: 'A', h: 'a', m: { ...media, w: 0.5 } }))).toThrow(
      'damaged',
    );
    expect(() => decodeLink(forged({ t: 'hi', n: 'A', h: 'a' }, '.AAAA'))).toThrow('damaged');
    expect(() => decodeLink(forged({ t: 'hi', n: 'A', h: 'a', m: media }, '.A'))).toThrow(
      'The link is damaged.',
    );
  });
});

describe('buildLink', () => {
  // Code points a textarea can hold: ASCII, JSON escapes, emoji sequences, CJK and controls.
  const POOL = [
    'a',
    'Z',
    '0',
    ' ',
    '_',
    '#',
    '@',
    '&',
    '.',
    '"',
    '\\',
    '\n',
    '\t',
    '\u0001',
    '🎬',
    '👩🏽‍💻',
    '🇯🇵',
    '日本語',
    'é',
    '\u{1F600}',
  ];
  let seed = 11;
  const random = (below: number) => (seed = (seed * 1_103_515_245 + 12_345) >>> 0) % below;
  // A string of about `length` UTF-16 units drawn from the pool.
  const words = (length: number) => {
    let out = '';
    while (out.length < length) out += POOL[random(POOL.length)];
    return out;
  };
  const around = (limit: number) => [0, 1, limit - 2, limit, limit + 1][random(5)];

  // A random draft near the limits, half of them with a poster and alt text.
  const randomDraft = (i: number): SharedPost => {
    const text = words(around(LIMITS.text));
    const name = words(Math.max(1, around(LIMITS.name)));
    const poster = Uint8Array.from([0xff, 0xd8, 0xff, i & 255]);
    const media = random(2) ? video({ alt: words(around(LIMITS.alt)), poster }) : undefined;
    return { text, author: { name, handle: 'mite404' }, media };
  };
  // Whether the draft breaks a limit, counted independently of the rules table.
  const over = ({ text, author: { name }, media }: SharedPost) =>
    text.length > LIMITS.text ||
    name.length > LIMITS.name ||
    (media?.alt ?? '').trim().length > LIMITS.alt;

  it('copies only links that decode, and refuses exactly the over-limit fields', () => {
    for (let i = 0; i < 300; i++) {
      const post = randomDraft(i);
      const built = buildLink(PAGE, post);
      expect('problem' in built, `case ${i}`).toBe(over(post));
      if (!('link' in built)) continue;
      expect(built.link.length).toBeLessThanOrEqual(LINK_CAP);
      const media = post.media && { ...post.media, alt: post.media.alt?.trim() || undefined };
      expect(decodeLink(new URL(built.link).hash)).toEqual({ ...post, media });
    }
  });

  it('names the field a draft breaks', () => {
    const alt = 'a'.repeat(LIMITS.alt + 1);
    expect(buildLink(PAGE, { text: 'hi', author, media: video({ alt }) })).toEqual({
      problem: 'Alt text is over 1,000 characters.',
    });
    expect(buildLink(PAGE, { text: 'hi', author: { name: 'A', handle: 'no spaces' } })).toEqual({
      problem: 'The handle must be 1 to 15 letters, digits or underscores.',
    });
  });

  it('budgets the poster against the real head, so a poster of that size just fits', () => {
    const text = '日本語 🎬 "quoted" '.repeat(150);
    const budget = posterBudget(PAGE, { text, author, alt: 'alt' });
    const bytes = new Uint8Array((budget / 4) * 3).fill(7);
    bytes.set([0xff, 0xd8, 0xff]);
    const big = { alt: 'alt', width: LIMITS.side, height: LIMITS.side, duration: LIMITS.seconds };
    const fits = buildLink(PAGE, { text, author, media: video({ ...big, poster: bytes }) });
    const length = 'link' in fits ? fits.link.length : 0;
    expect(length).toBeLessThanOrEqual(LINK_CAP);
    expect(length).toBeGreaterThan(LINK_CAP - 4); // → a whole base64 quantum short at most
    const over = new Uint8Array(bytes.length + 3).fill(7);
    over.set([0xff, 0xd8, 0xff]);
    expect(buildLink(PAGE, { text, author, media: video({ ...big, poster: over }) })).toEqual({
      problem: expect.stringContaining('over 60,000'),
    });
  });
});

describe('approval email', () => {
  const post: SharedPost = { text: 'Auto zoom is live\nmore', author, replyTo: 'mite@clipper.dev' };

  it('rides in the link, and only a plain address of at most 254 characters does', () => {
    expect(decodeLink(new URL(encodeLink(PAGE, post)).hash).replyTo).toBe('mite@clipper.dev');
    for (const replyTo of ['mite', 'a b@c.dev', 'a@b', 'x@y.dev?cc=evil@z.dev'])
      expect(buildLink(PAGE, { ...post, replyTo })).toEqual({
        problem: 'The approval email must be an address like name@example.com.',
      });
    const longest = `${'a'.repeat(LIMITS.email - 9)}@clip.dev`;
    expect('link' in buildLink(PAGE, { ...post, replyTo: longest })).toBe(true);
    expect('problem' in buildLink(PAGE, { ...post, replyTo: `a${longest}` })).toBe(true);
    expect(() => decodeLink(forged({ t: 'hi', n: 'A', h: 'a', e: 'not-mail' }))).toThrow('damaged');
  });

  it('replies to the sender with the verdict, the exact text and the link', () => {
    const link = encodeLink(PAGE, post);
    const mail = new URL(replyUrl('approve', post, link));
    expect(mail.protocol + mail.pathname).toBe('mailto:mite@clipper.dev');
    expect(mail.searchParams.get('subject')).toBe('Approved: Auto zoom is live');
    expect(mail.searchParams.get('body')).toBe(
      `Approved as written.\n\n---\nAuto zoom is live\nmore\n---\nMedia: none\nPreview: ${link}`,
    );
    const changes = new URL(replyUrl('changes', { text: 'hi & bye', author }, link));
    expect(changes.pathname).toBe(''); // → empty To: when the link names no sender
    expect(changes.searchParams.get('subject')).toBe('Changes requested: hi & bye');
    const crlf = new URL(replyUrl('approve', { text: 'One\r\nTwo', author }, link));
    expect(crlf.searchParams.get('subject')).toBe('Approved: One');
  });

  it('leaves a link too long for a mail client out, and still names the post and its media', () => {
    const long = `${PAGE}#${'A'.repeat(5_000)}`;
    const mail = new URL(replyUrl('approve', { ...post, media: video({ duration: 75.4 }) }, long));
    expect(mail.searchParams.get('body')).toBe(
      'Approved as written.\n\n---\nAuto zoom is live\nmore\n---\n' +
        'Media: video, 1:15, 1920×1080\nThe preview link is too long for email.',
    );
    const still = new URL(replyUrl('changes', { ...post, media: video({ kind: 'image' }) }, long));
    expect(still.searchParams.get('body')).toContain('---\nMedia: still frame, 1920×1080\n');
    expect(mail.href.length).toBeLessThan(2_000);
  });
});

describe('intentUrl', () => {
  it('prefills the composer with the exact text, newlines and emoji included', () => {
    const url = new URL(intentUrl('a & b\n🎬 #tag'));
    expect(url.origin + url.pathname).toBe('https://x.com/intent/post');
    expect(url.searchParams.get('text')).toBe('a & b\n🎬 #tag');
  });
});

describe('estimateCost', () => {
  it('prices a link post at 13 times a plain post', () => {
    expect(estimateCost({ link: false, altText: false }).total).toBeCloseTo(0.015);
    expect(estimateCost({ link: true, altText: false }).total).toBeCloseTo(0.2);
  });

  it('adds alt text as its own line and formats to three decimals', () => {
    const cost = estimateCost({ link: true, altText: true });
    expect(cost.lines.map((l) => l.label)).toEqual(['Post with link', 'Alt text']);
    expect(formatUsd(cost.total)).toBe('$0.205');
  });
});
