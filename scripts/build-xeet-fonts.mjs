#!/usr/bin/env node
// Build the post preview's lazy font packs into vendor/xeet/fonts (git-ignored). @xeet/core 0.1.2
// ships Apple Color Emoji and Hiragino Sans, which may not be redistributed, so the emoji pack becomes
// Twemoji and the Japanese faces Noto Sans JP, from the committed vendor/xeet/font-sources, under
// the file names the wasm build knows. Every other pack and face is the package's own open-licence
// font, checked against its packs.json. An extra `cjk-common` pack holds the `cjk` faces with only
// common ideographs, for the share page.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { hasRareIdeograph } from '../src/cjk.ts';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const PACKAGE = join(ROOT, 'node_modules', '@xeet', 'core', 'wasm', 'fonts');
const SOURCES = join(ROOT, 'vendor', 'xeet', 'font-sources');
const OUT = join(ROOT, 'vendor', 'xeet', 'fonts');
// file name the wasm registers → its substitute in vendor/xeet/font-sources. Upstream: Twemoji
// Mozilla v0.7.0 (mozilla/twemoji-colr) and Noto Sans JP SubsetOTF (notofonts/noto-cjk f8d1575).
const SUBSTITUTES = {
  'AppleColorEmoji.ttf': 'Twemoji.Mozilla.ttf',
  'HiraginoSans-Regular.otf': 'NotoSansJP-Regular.otf',
  'HiraginoSans-Bold.otf': 'NotoSansJP-Bold.otf',
};

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// `bytes` when their SHA-256 is `expected`; a mismatch stops the run.
function pinned(bytes, expected, file) {
  const actual = sha256(bytes);
  if (actual !== expected) throw new Error(`${file}: SHA-256 ${actual}, expected ${expected}`);
  return bytes;
}

// `font` without the ideographs src/cjk.ts calls rare, with HarfBuzz's subsetter told to keep every
// table, feature and name, so every character it keeps draws exactly as in the full face.
function withoutRareIdeographs(hb, font) {
  const heap = () => new Uint8Array(hb.memory.buffer);
  const data = hb.malloc(font.length);
  heap().set(font, data);
  const blob = hb.hb_blob_create(data, font.length, 2, 0, 0); // 2: HB_MEMORY_MODE_WRITABLE
  const face = hb.hb_face_create(blob, 0);
  const input = hb.hb_subset_input_create_or_fail();
  hb.hb_subset_input_keep_everything(input);
  hb.hb_set_clear(hb.hb_subset_input_glyph_set(input)); // glyphs follow the kept characters
  const unicodes = hb.hb_subset_input_unicode_set(input);
  for (let cp = 0x3400; cp <= 0x3ffff; cp++)
    if (hasRareIdeograph(String.fromCodePoint(cp))) hb.hb_set_del(unicodes, cp);
  const subset = hb.hb_subset_or_fail(face, input);
  if (!subset) throw new Error('xeet: HarfBuzz could not subset a CJK face');
  const out = hb.hb_face_reference_blob(subset);
  const start = hb.hb_blob_get_data(out, 0);
  const bytes = Buffer.from(heap().slice(start, start + hb.hb_blob_get_length(out)));
  hb.hb_blob_destroy(out);
  hb.hb_face_destroy(subset);
  hb.hb_subset_input_destroy(input);
  hb.hb_face_destroy(face);
  hb.hb_blob_destroy(blob);
  hb.free(data);
  return bytes;
}

// A face from the installed package's pack, checked against the package's own hash.
function packaged(pack, entry, blobs) {
  blobs[pack] ??= readFileSync(join(PACKAGE, `${pack}.bin`));
  const bytes = blobs[pack].subarray(entry.offset, entry.offset + entry.length);
  return pinned(bytes, entry.sha256, entry.file);
}

// Writes `faces` ([file, bytes] in order) as pack `name` and records it in `packs`.
function writePack(packs, name, faces) {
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

const manifest = JSON.parse(readFileSync(join(PACKAGE, 'packs.json'), 'utf8')); // → { packs }
const hb = (
  await WebAssembly.instantiate(
    readFileSync(new URL(import.meta.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))),
  )
).instance.exports;
const blobs = {};
const packs = {};
mkdirSync(OUT, { recursive: true });
for (const [name, { files }] of Object.entries(manifest.packs)) {
  const faces = [];
  for (const entry of files)
    faces.push([
      entry.file,
      entry.file in SUBSTITUTES
        ? readFileSync(join(SOURCES, SUBSTITUTES[entry.file]))
        : packaged(name, entry, blobs),
    ]);
  writePack(packs, name, faces);
  // The share page's quick CJK pack: the same faces under the same names, common ideographs only.
  if (name === 'cjk')
    writePack(
      packs,
      'cjk-common',
      faces.map(([file, bytes]) => [file, withoutRareIdeographs(hb, bytes)]),
    );
}
const document = { version: 1, generatedBy: 'scripts/build-xeet-fonts.mjs', packs };
writeFileSync(join(OUT, 'packs.json'), `${JSON.stringify(document, null, 2)}\n`);
console.log(`xeet font packs ready in vendor/xeet/fonts: ${Object.keys(packs).join(', ')}`);
