#!/usr/bin/env node
// Build the post preview's lazy font packs into vendor/xeet/fonts (git-ignored). @xeet/core 0.1.2
// ships Apple Color Emoji and Hiragino Sans, which may not be redistributed, so the emoji pack becomes
// Twemoji and the Japanese faces Noto Sans JP, under the file names the wasm build knows. Every
// other pack and face is the package's own open-licence font, checked against its packs.json.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const PACKAGE = join(ROOT, 'node_modules', '@xeet', 'core', 'wasm', 'fonts');
const OUT = join(ROOT, 'vendor', 'xeet', 'fonts');
const NOTO_JP =
  'https://github.com/notofonts/noto-cjk/raw/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF/JP';
// file name the wasm registers → the substitute's URL and SHA-256
const SUBSTITUTES = {
  'AppleColorEmoji.ttf': [
    'https://github.com/mozilla/twemoji-colr/releases/download/v0.7.0/Twemoji.Mozilla.ttf',
    '6d90152ee0d29e82fe2a87793af5aa4b7ad13e6538360889e141e81ed299ee8e',
  ],
  'HiraginoSans-Regular.otf': [
    `${NOTO_JP}/NotoSansJP-Regular.otf`,
    'dff723ba59d57d136764a04b9b2d03205544f7cd785a711442d6d2d085ac5073',
  ],
  'HiraginoSans-Bold.otf': [
    `${NOTO_JP}/NotoSansJP-Bold.otf`,
    '1b0edfb500b73a4fa8a4fcaae1bbbd403994e08e73e3e0da37e70d3853f42c5f',
  ],
};

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// `bytes` when their SHA-256 is `expected`; a mismatch stops the build.
function pinned(bytes, expected, file) {
  const actual = sha256(bytes);
  if (actual !== expected) throw new Error(`${file}: SHA-256 ${actual}, expected ${expected}`);
  return bytes;
}

// A substitute's bytes, downloaded and checked against its pinned hash.
async function download(file) {
  const [url, expected] = SUBSTITUTES[file];
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return pinned(Buffer.from(await response.arrayBuffer()), expected, file);
}

// A face from the installed package's pack, checked against the package's own hash.
function packaged(pack, entry, blobs) {
  blobs[pack] ??= readFileSync(join(PACKAGE, `${pack}.bin`));
  const bytes = blobs[pack].subarray(entry.offset, entry.offset + entry.length);
  return pinned(bytes, entry.sha256, entry.file);
}

const manifest = JSON.parse(readFileSync(join(PACKAGE, 'packs.json'), 'utf8')); // → { packs }
const blobs = {};
const packs = {};
mkdirSync(OUT, { recursive: true });
for (const [name, { files }] of Object.entries(manifest.packs)) {
  const faces = [];
  for (const entry of files)
    faces.push([
      entry.file,
      entry.file in SUBSTITUTES ? await download(entry.file) : packaged(name, entry, blobs),
    ]);
  let offset = 0;
  const blob = Buffer.concat(faces.map(([, bytes]) => bytes)); // → the pack, faces in order
  packs[name] = {
    bytes: blob.length,
    sha256: sha256(blob),
    files: faces.map(([file, bytes]) => {
      const entry = { file, offset, length: bytes.length, sha256: sha256(bytes) };
      offset += bytes.length;
      return entry;
    }),
  };
  writeFileSync(join(OUT, `${name}.bin.part`), blob);
  renameSync(join(OUT, `${name}.bin.part`), join(OUT, `${name}.bin`));
}
const document = { version: 1, generatedBy: 'scripts/fetch-xeet-fonts.mjs', packs };
writeFileSync(join(OUT, 'packs.json'), `${JSON.stringify(document, null, 2)}\n`);
console.log(`xeet font packs ready in vendor/xeet/fonts: ${Object.keys(packs).join(', ')}`);
