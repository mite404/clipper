// PUB-2: the post page a preview link opens. It reads the post from the `#` fragment, draws it
// with the same xeet renderer as the Publish dialog, and gives the reviewer three actions. Plain
// DOM; nothing leaves the page except the reply email and X's composer the reviewer opens.

import { decodeLink, intentUrl, replyUrl, toXeetPost, type SharedPost } from './post-preview';
import { renderPost } from './xeet';
import fontNotice from '../vendor/xeet/FONTS.txt?url';
import codeNotice from '../vendor/xeet/THIRD-PARTY.txt?url';

const SCHEME = matchMedia('(prefers-color-scheme: dark)');

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function showProblem(why: string) {
  byId('card').hidden = true;
  byId('actions').hidden = true;
  byId('problem').hidden = false;
  byId('problem-why').textContent = why;
}

// The skeleton's media box takes the poster's shape, or goes when there is none.
function shapeSkeleton({ media }: SharedPost) {
  const box = byId('skeleton-media');
  if (media) box.style.aspectRatio = `${media.width} / ${media.height}`;
  else box.remove();
}

async function draw(post: SharedPost) {
  // One post per page load (a new link reloads), so the small CJK pack is safe here.
  const shot = await renderPost(toXeetPost(post), SCHEME.matches ? 'dark' : 'light', {
    commonCjk: true,
  });
  const img = new Image(shot.width, shot.height);
  img.src = URL.createObjectURL(new Blob([shot.png], { type: 'image/png' }));
  img.alt = 'The post as X will draw it';
  const card = byId('card');
  for (const old of card.querySelectorAll('img')) URL.revokeObjectURL(old.src);
  card.replaceChildren(img);
  card.removeAttribute('aria-busy');
  card.removeAttribute('aria-label');
}

// Copy runs first, while the page still has focus; X opens in the same click so it is not blocked.
function copyAndCompose(text: string) {
  // Without a clipboard (an insecure origin, an old browser) X still opens, prefilled.
  const copied = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('No clipboard'));
  window.open(intentUrl(text), '_blank', 'noopener');
  const status = byId('status');
  copied.then(
    () => {
      status.textContent =
        'Post text copied. X opened it in a new tab: attach the video, then post or save a draft.';
    },
    () => {
      status.textContent = 'Could not copy the text, but X opened it prefilled in a new tab.';
    },
  );
}

function wire(post: SharedPost) {
  const link = location.href;
  byId<HTMLAnchorElement>('approve').href = replyUrl('approve', post, link);
  byId<HTMLAnchorElement>('changes').href = replyUrl('changes', post, link);
  byId('compose').addEventListener('click', () => copyAndCompose(post.text));
  byId('from').textContent =
    `From ${post.author.name} (@${post.author.handle}). The whole post is inside this link; nothing is stored or uploaded.`;
}

function main() {
  byId<HTMLAnchorElement>('credits').href = fontNotice;
  byId<HTMLAnchorElement>('licences').href = codeNotice;
  let post: SharedPost;
  try {
    post = decodeLink(location.hash);
  } catch (error) {
    showProblem(message(error));
    return;
  }
  shapeSkeleton(post);
  wire(post);
  const redraw = () =>
    draw(post).catch((error: unknown) => showProblem(`The card failed: ${message(error)}`));
  void redraw();
  SCHEME.addEventListener('change', () => void redraw());
}

addEventListener('hashchange', () => location.reload());
main();
