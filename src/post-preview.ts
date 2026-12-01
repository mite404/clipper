// Pure rules shared by the Publish dialog and the post page: the post xeet draws, the preview
// link that carries it, and the API price. X's weighted length comes from xeet itself
// (measurePost in xeet.ts). Prices are X's pay-per-use list for the developer app,
// https://docs.x.com/x-api/getting-started/pricing (read 2026-11-17).

import type { Post } from '@xeet/core';

/** Developer-app prices in USD per request. Media upload calls are not itemised by X. */
const COST = { post: 0.015, postWithUrl: 0.2, altText: 0.005 } as const;

const URL_PATTERN = /https?:\/\/[^\s]*[^\s.,;:!?)\]'"]/g;

/**
 * The longest preview link, in characters, so it survives being pasted into an email. A text-only
 * link stays near 2,000; the poster takes the rest.
 */
export const LINK_CAP = 60_000;

/** Field caps of a preview link. The encoder and the decoder both check them, so every link the
 * dialog copies decodes. Lengths are UTF-16 units, as `String.length` counts. */
export const LIMITS = {
  text: 4_000,
  name: 50,
  alt: 1_000,
  side: 8_192,
  seconds: 86_400,
  email: 254,
} as const;

/** What the dialog shows and the link carries: the post and a still poster of its video. */
export type SharedPost = {
  text: string;
  author: { name: string; handle: string };
  /** Where the reviewer's Approve and Request changes replies go. */
  replyTo?: string;
  media?: {
    kind: 'video' | 'image';
    width: number;
    height: number;
    /** Seconds, for a video's time badge. */
    duration?: number;
    alt?: string;
    /** The poster as JPEG bytes, sized for the card. */
    poster: Uint8Array;
  };
};

// Base64url without padding, the fragment-safe spelling of base64.
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[\w-]*$/.test(text)) throw new Error('The link is damaged.');
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

// Padded standard base64, as xeet requires.
const toBase64 = (bytes: Uint8Array) => {
  const url = toBase64Url(bytes).replaceAll('-', '+').replaceAll('_', '/');
  return url.padEnd(Math.ceil(url.length / 4) * 4, '=');
};

/**
 * The post as an xeet `Post`. Media wins over a link card, as on X, so only a post with no media
 * gets card metadata, and only for its last URL. The card text is a placeholder: X fetches the
 * real page when the post is published.
 */
export function toXeetPost({ text, author, media }: SharedPost): Post {
  const post: Post = { text, author };
  if (media) {
    post.media = [
      {
        kind: media.kind,
        width: media.width,
        height: media.height,
        data: toBase64(media.poster),
        alt: media.alt?.trim() || undefined,
        duration: media.kind === 'video' ? media.duration : undefined,
      },
    ];
    return post;
  }
  const url = text.match(URL_PATTERN)?.at(-1);
  if (url) {
    const domain = url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0];
    post.links = {
      [url]: {
        card: 'summary_large_image',
        title: 'Link preview title',
        description: 'X fetches the real card when the post is published',
        domain,
      },
    };
  }
  return post;
}

// The link's fragment: `1.<post JSON>` and, with media, `.<poster JPEG>`, each base64url. The
// fragment never reaches a server, so the page stores and sends nothing.
type Head = {
  t: string;
  n: string;
  h: string;
  e?: string;
  m?: { k: 'v' | 'i'; w: number; h: number; d?: number; a?: string };
};

// One rule per field, with the reason the dialog shows when a draft breaks it.
type Rule = { ok: (value: unknown) => boolean; why: string };
const text =
  (max: number, min = 0) =>
  (value: unknown) =>
    typeof value === 'string' && value.length >= min && value.length <= max;
// ponytail: plain ASCII addresses only; widen if someone needs an internationalised one.
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/;
const whole = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= LIMITS.side;
const n = (value: number) => value.toLocaleString('en');
const HEAD: Record<string, Rule> = {
  t: { ok: text(LIMITS.text), why: `The post is over ${n(LIMITS.text)} characters.` },
  n: { ok: text(LIMITS.name, 1), why: `The name must be 1 to ${LIMITS.name} characters.` },
  h: {
    ok: (value) => typeof value === 'string' && /^\w{1,15}$/.test(value),
    why: 'The handle must be 1 to 15 letters, digits or underscores.',
  },
  e: {
    ok: (value) =>
      value === undefined || (text(LIMITS.email)(value) && EMAIL.test(value as string)),
    why: 'The approval email must be an address like name@example.com.',
  },
};
const MEDIA: Record<string, Rule> = {
  k: { ok: (value) => value === 'v' || value === 'i', why: 'Unknown media kind.' },
  w: { ok: whole, why: `The frame is wider than ${n(LIMITS.side)} pixels.` },
  h: { ok: whole, why: `The frame is taller than ${n(LIMITS.side)} pixels.` },
  d: {
    ok: (value) =>
      value === undefined || (typeof value === 'number' && value >= 0 && value <= LIMITS.seconds),
    why: 'The video is longer than 24 hours.',
  },
  a: {
    ok: (value) => value === undefined || text(LIMITS.alt)(value),
    why: `Alt text is over ${n(LIMITS.alt)} characters.`,
  },
};

// The first broken rule's reason, if any.
const broken = (rules: Record<string, Rule>, value: unknown) =>
  typeof value === 'object' && value !== null
    ? Object.entries(rules).find(
        ([key, rule]) => !rule.ok((value as Record<string, unknown>)[key]),
      )?.[1].why
    : 'The link is damaged.';

// A JPEG starts FF D8 FF: nothing else is drawn from a link.
const isJpeg = (bytes: Uint8Array | undefined) =>
  bytes?.[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

function headProblem(head: Head, poster: Uint8Array | undefined): string | undefined {
  const problem = broken(HEAD, head);
  if (problem || !head.m) return problem ?? (poster ? 'A poster needs its media.' : undefined);
  return broken(MEDIA, head.m) ?? (isJpeg(poster) ? undefined : 'The poster must be a JPEG.');
}

function toHead({ text, author, replyTo, media }: SharedPost): Head {
  const head: Head = { t: text, n: author.name, h: author.handle };
  if (replyTo?.trim()) head.e = replyTo.trim();
  if (media)
    head.m = {
      k: media.kind === 'video' ? 'v' : 'i',
      w: media.width,
      h: media.height,
      d: media.duration,
      a: media.alt?.trim() || undefined,
    };
  return head;
}

const fragmentHead = (head: Head) =>
  `1.${toBase64Url(new TextEncoder().encode(JSON.stringify(head)))}`;

/**
 * Base64 characters left for the poster of `post` on the page at `page`: the cap less the link's
 * real head, measured with the largest frame size the head can carry.
 */
export function posterBudget(page: string, post: Omit<SharedPost, 'media'> & { alt?: string }) {
  const head = toHead({
    ...post,
    media: {
      kind: 'video',
      width: LIMITS.side,
      height: LIMITS.side,
      duration: LIMITS.seconds,
      alt: post.alt,
      poster: new Uint8Array(),
    },
  });
  return LINK_CAP - `${page.split('#')[0]}#${fragmentHead(head)}.`.length;
}

/**
 * The preview link for `post` on the page at `page`, or the reason there is none. It checks the
 * same rules `decodeLink` does, and the whole link against `LINK_CAP`, so a link it returns decodes.
 */
export function buildLink(page: string, post: SharedPost): { link: string } | { problem: string } {
  const head = toHead(post);
  const problem = headProblem(head, post.media?.poster);
  if (problem) return { problem };
  const poster = post.media ? `.${toBase64Url(post.media.poster)}` : '';
  const link = `${page.split('#')[0]}#${fragmentHead(head)}${poster}`;
  if (link.length > LINK_CAP)
    return { problem: `The link would be ${n(link.length)} characters, over ${n(LINK_CAP)}.` };
  return { link };
}

/**
 * The post a preview link carries, from its `#` fragment.
 * @throws {Error} With a message for the reader when the link is too long, from an unknown
 * version, or damaged in any field.
 */
export function decodeLink(hash: string): SharedPost {
  const fragment = hash.replace(/^#/, '');
  if (!fragment) throw new Error('This link has no post in it.');
  if (fragment.length > LINK_CAP) throw new Error('This link is too long to be a post preview.');
  const [version, json, poster, ...rest] = fragment.split('.');
  if (version !== '1') throw new Error('This link is from a newer version of Clipper.');
  if (!json || rest.length) throw new Error('The link is damaged.');
  let head: Head;
  let bytes: Uint8Array | undefined;
  try {
    head = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(json)));
    bytes = poster === undefined ? undefined : fromBase64Url(poster);
  } catch {
    throw new Error('The link is damaged.');
  }
  if (headProblem(head, bytes)) throw new Error('The link is damaged.');
  const post: SharedPost = { text: head.t, author: { name: head.n, handle: head.h } };
  if (head.e) post.replyTo = head.e;
  if (head.m && bytes)
    post.media = {
      kind: head.m.k === 'v' ? 'video' : 'image',
      width: head.m.w,
      height: head.m.h,
      duration: head.m.d,
      alt: head.m.a,
      poster: bytes,
    };
  return post;
}

/** The X composer, opened in a new tab with `text` prefilled. It carries text only. */
export const intentUrl = (text: string) =>
  `https://x.com/intent/post?text=${encodeURIComponent(text)}`;

// The longest reply link handed to a mail client; longer ones leave the preview link out.
const MAILTO_CAP = 2_000;

// What the post attaches, so a reply names the draft even without its link.
function mediaLine({ media }: SharedPost) {
  if (!media) return 'Media: none';
  const size = `${media.width}×${media.height}`;
  if (media.kind === 'image') return `Media: still frame, ${size}`;
  const s = Math.round(media.duration ?? 0);
  return `Media: video, ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}, ${size}`;
}

/**
 * The reviewer's reply to the sender of a preview link: a prefilled email to `replyTo`, or with an
 * empty To: when the link names no one. Another channel replaces only this function.
 */
export function replyUrl(verdict: 'approve' | 'changes', post: SharedPost, link: string): string {
  const line = post.text.trim().split(/\r?\n/)[0];
  const topic = line.length > 60 ? `${line.slice(0, 59)}…` : line;
  const subject = `${verdict === 'approve' ? 'Approved' : 'Changes requested'}: ${topic}`;
  const lead = verdict === 'approve' ? 'Approved as written.' : 'Changes requested:\n\n\n';
  const mail = (preview: string) =>
    `mailto:${post.replyTo ?? ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(
      `${lead}\n\n---\n${post.text}\n---\n${mediaLine(post)}\n${preview}`,
    )}`;
  const full = mail(`Preview: ${link}`);
  // ponytail: mail clients drop long mailto links, so a poster-sized link stays out of the body.
  return full.length <= MAILTO_CAP ? full : mail('The preview link is too long for email.');
}

export type CostLine = { label: string; usd: number };

/**
 * Developer-app cost of one post, if it went through the API: link posts are priced far above
 * plain ones, alt text is extra. `link` is whether X sees a link, bare domains included.
 */
export function estimateCost({ link, altText }: { link: boolean; altText: boolean }): {
  lines: CostLine[];
  total: number;
} {
  const lines: CostLine[] = [
    link ? { label: 'Post with link', usd: COST.postWithUrl } : { label: 'Post', usd: COST.post },
  ];
  if (altText) lines.push({ label: 'Alt text', usd: COST.altText });
  return { lines, total: lines.reduce((sum, line) => sum + line.usd, 0) };
}

/** `0.205` as `$0.205`. */
export function formatUsd(usd: number): string {
  return `$${usd.toFixed(3)}`;
}
