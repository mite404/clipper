# PUB-1

Publish dialog with a live X preview. Scope, state and grants live in the
[master](../master-tickets.md); this brief records what is built and what is still open.

## Why

Before posting an export, the owner wants to see the whole post, text and media together, as X draws
it, and to send that preview to someone who approves it (PUB-2).

## Built

- **Renderer.** `@xeet/core` pinned at exactly `0.1.2`. It ships only a Node build, so
  `vite.config.ts` builds a `virtual:xeet` browser entry from the installed package; no xeet code or
  font is copied into the repo. `src/xeet.ts` loads the wasm on first use, and each font pack only
  when the text needs it (Latin renders from the wasm; the 20.9 MB emoji pack loads for a post with
  an emoji). A failed load retries. 0.1.2 over 0.1.1: same ruleset (`89824c04`), same counts and
  byte-identical PNGs on the pixel-check posts, plus upstream fixes for a quadratic URL scan on long
  non-ASCII text and unbounded label sizes, which matter for untrusted PUB-2 links.
- **Counting.** X's weighted length comes from `xeet.explain()` (`measurePost`), so the counter and
  the render cannot disagree: bare domains such as `clipper.dev` count 23 and price as links,
  `e.g. file.txt` does not. There is no hand-written counter.
- **Poster.** The dialog defaults to the playhead frame and lets the owner pick another. The frame
  comes through the caller's `renderFrame`, which the editor wires to Copy frame's
  `renderFrameImage`. `encodePoster` makes a JPEG 700 px wide (the 350 px card at 2x) in the frame's
  aspect ratio, and steps quality and then size down until it fits the link. xeet draws it with X's
  play button and duration badge, or as a still.
- **Preview link.** `encodeLink` puts the post in the URL fragment, `#1.<post JSON>.<poster JPEG>`,
  each base64url. The fragment never reaches a server. `LINK_CAP` is 60,000 characters, for email; a
  text-only link stays under 2,000. `decodeLink` refuses a long, newer, damaged or forged link with
  a reason, and draws only a JPEG poster.
- **Actions.** `Open in X` opens `x.com/intent/post` with the text; X's composer carries text only,
  so the dialog says to attach the exported video in X. `Copy preview link` copies the PUB-2 link.
  Nothing is uploaded.
- **Cost.** Labelled as the API-route price only (rates read from docs.x.com 2026-11-17: post 0.015,
  post with a link 0.200, alt text 0.005 USD). Opening X's composer costs nothing; media upload
  calls are not priced by X. Re-read the rates before release.

- **Post page (PUB-2).** `npm run build:share` (`vite build --mode share`) builds `share/index.html`
  into `dist-share/`: one HTML file, `_headers` and hashed assets (the xeet wasm and font packs),
  all on relative paths, with nothing from the editor bundle. That folder is what Netlify serves as
  `clipper-share`, deployed by the owner from accepted main. `src/post-page.ts` decodes the fragment
  and draws the card with the dialog's renderer, so the PNGs are byte-identical. Light or dark
  follows the reader's system. A skeleton in the poster's shape holds the place while the wasm
  loads, and its shimmer stops under `prefers-reduced-motion`. A broken link shows why instead of a
  card. Below the card: **Approve** and **Request changes** open a prefilled email (`replyUrl`, the
  one place to swap the channel) to the optional approval address the dialog puts in the link, or
  with an empty To:; **Copy and open X** copies the text and opens X's composer, where the reviewer
  posts or saves a draft. Every reply carries the full text and a media line (kind, length, size),
  so the sender can match it to the draft; a mail client may drop a long `mailto:`, so a link with a
  poster leaves itself out of the body. `_headers` sends a CSP of `'self'` only (plus
  `wasm-unsafe-eval` for xeet and `blob:` images for the drawn card) and
  `Referrer-Policy: no-referrer`.

- **Editor.** A Publish button beside Copy frame pauses playback and opens the dialog, loaded on
  first use, with the playhead frame as the poster through Copy frame's `renderFrameImage`. Its
  preview links open `https://clipper-share.netlify.app/`. The name and handle drawn on the card are
  editable in the dialog and remembered on this machine.

## Open

- **Fonts before any public deploy.** xeet's code is Apache-2.0, but its README keeps the vendored
  fonts under their upstream terms. The wasm embeds Chirp (X's typeface) and Arial; the lazy packs
  include Apple Color Emoji and Hiragino Sans, plus Noto and STIX. Serving the PUB-2 page publicly
  redistributes them to every visitor. Personal, local use is approved; a public deploy needs the
  owner's go-ahead and a per-face licence check.
- **Dark theme.** xeet draws Lights out as `#000000`; the owner's X capture shows `#141515`.
- **Share video.** The owner's `navigator.share({ files })` addition is not built yet.

## Out of scope (separate decision)

Posting through the X API, and any server relay for it. Gate: the owner decides whether opt-in
posting justifies a relay. Until then `Post via API` stays disabled. Bluesky and YouTube
destinations stay disabled.

Browser CORS is **not settled**, so do not assume a relay is required or not required. Evidence as
of 2026-11-17:

- Primary, old: X staff on devcommunity.x.com said CORS was "being considered" in Dec 2021 to Oct
  2022; users reported no `access-control-allow-origin` header. No later statement found.
- Primary, current: docs.x.com lists a public "Single Page App" OAuth 2.0 client type (PKCE, no
  secret) for "browser-based JavaScript apps", and says nothing about CORS in the pages read.
- Probe, current, not a browser: `curl` with an `Origin` header to `api.x.com` returned no
  `access-control-*` headers on 401/400 error responses. A preflight `OPTIONS /2/tweets` returned
  405 with `allow: GET, POST` and no CORS headers. Error responses may differ from authenticated
  ones, so this suggests but does not prove that browser calls fail.
- Secondary blog posts say the API sends no CORS headers; they are not primary.

Qualification needed before PUB-2: a real browser `fetch` with a real PKCE token against
`/2/oauth2/token`, `/2/media/upload/initialize` and `/2/tweets`. Even if CORS works, the video bytes
and tokens would then live in the page, and a confidential-client flow still needs a server.

## Acceptance

- `src/post-preview.test.ts`: poster mapping, link round trip, the 60,000 cap, a text-only link with
  emoji, CJK and a URL under 2,000, refused links, the intent URL and cost.
- `tests/publish.spec.ts` against the `Dialogs/Publish` stories: live redraw on edit and theme,
  over-limit state, intent URL, link round trip with its JPEG poster, and a poster too detailed for
  the link that shrinks to fit.
- `tests/publish.spec.ts` against `dist-share` (`SHARE_URL`, port 4319): the page draws the dialog's
  PNG in light and dark, requests only its own origin, copies the exact text and opens the intent
  URL, builds both reply emails, holds a reduced-motion-safe skeleton, and explains four broken
  links.
- Full gates pass, including the shrink-only Fallow baseline.
- Source media stays in the browser; nothing is sent to X except by the user in X's composer.
