import { describe, expect, it } from 'vitest';
import {
  LINK_CAP,
  decodeLink,
  encodeLink,
  estimateCost,
  formatUsd,
  intentUrl,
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
