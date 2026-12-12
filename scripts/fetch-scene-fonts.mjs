#!/usr/bin/env node
// Fetch the Infographics scene fonts into public/fonts/scene (git-ignored), so Clipper serves them
// itself and never asks Google for a font at runtime. src/scene-fonts.ts lists every face with its
// pinned Fontsource URL and SHA-256. A face already on disk with the right hash is kept.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SCENE_FONTS } from '../src/scene-fonts.ts';
import { download, sha256 } from './pinned.mjs';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const OUT = join(ROOT, 'public', 'fonts', 'scene');

let fetched = 0;
let bytes = 0;
const faces = SCENE_FONTS.flatMap((font) => font.faces);
mkdirSync(OUT, { recursive: true });
for (const face of faces) {
  const path = join(OUT, face.file);
  if (existsSync(path) && sha256(readFileSync(path)) === face.sha256) continue;
  const font = await download(face.url, face.sha256, face.file);
  writeFileSync(`${path}.part`, font);
  renameSync(`${path}.part`, path);
  fetched += 1;
  bytes += font.length;
}
console.log(
  `scene fonts ready in public/fonts/scene: ${SCENE_FONTS.length} families, ${faces.length} faces, ${fetched} downloaded (${bytes} bytes)`,
);
