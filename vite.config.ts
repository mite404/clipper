import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const XEET = join(import.meta.dirname, 'node_modules/@xeet/core');
// The wasm rebuilt with open-licence core fonts (scripts/build-xeet-wasm.sh), and the font packs
// npm run fetch:xeet-fonts builds with open-licence emoji and Japanese faces.
const VENDOR = join(import.meta.dirname, 'vendor/xeet');
const VIRTUAL = 'virtual:xeet';

/**
 * @xeet/core 0.1.2 ships only a Node build: CommonJS glue that reads its .wasm from disk, and a font
 * loader its export map hides. This module rebuilds the browser entry at build time from the
 * package's JS and the vendored wasm and packs, whose fonts may be redistributed. Pinned to 0.1.2.
 */
function xeetBrowser(): Plugin {
  return {
    name: 'xeet-browser',
    resolveId: (id) => (id === VIRTUAL ? `\0${VIRTUAL}` : undefined),
    load(id) {
      if (id !== `\0${VIRTUAL}`) return undefined;
      const glue = readFileSync(join(VENDOR, 'xeet_wasm.js'), 'utf8')
        .replace(/^exports\.(\w+) = \1;$/gm, 'export { $1 };')
        .replace(
          /const wasmPath = [\s\S]*$/,
          `let wasm;
export async function init() {
  const bytes = await (await fetch(wasmUrl)).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, __wbg_get_imports());
  wasm = instance.exports;
  wasm.__wbindgen_start();
}`,
        );
      const packs = readdirSync(join(VENDOR, 'fonts')).filter((f) => f.endsWith('.bin'));
      const url = (file: string) => JSON.stringify(join(VENDOR, `${file}?url`));
      return `import wasmUrl from ${url('xeet_wasm_bg.wasm')};
import manifestUrl from ${url('fonts/packs.json')};
${packs.map((f, i) => `import pack${i} from ${url(`fonts/${f}`)};`).join('\n')}
export { bind } from ${JSON.stringify(join(XEET, 'src/abi.js'))};
export { createFontPacks, sha256Hex } from ${JSON.stringify(join(XEET, 'src/fonts.js'))};
export { manifestUrl };
export const packUrls = { ${packs.map((f, i) => `${JSON.stringify(f.replace('.bin', ''))}: pack${i}`).join(', ')} };
${glue}`;
    },
  };
}

// `--mode share` builds only the PUB-2 post page into dist-share: share/index.html, its own
// script and the xeet assets, with relative paths, so the folder deploys to Netlify as it is.
const share = {
  root: 'share',
  base: './',
  plugins: [xeetBrowser()],
  build: { outDir: '../dist-share', emptyOutDir: true },
  preview: { headers: { 'Referrer-Policy': 'no-referrer' } },
};

export default defineConfig(({ mode }) =>
  mode === 'share'
    ? share
    : {
        plugins: [react(), xeetBrowser()],
        // Transcription runs on the CPU (ADR-31), so the WebGPU build and its 28 MB WASM never ship.
        resolve: { alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' } },
        server: { allowedHosts: ['.onamp.dev'] },
        // Pre-bundled, or Vite's dev server finds them on first use and reloads the page.
        optimizeDeps: { include: ['prores-wasm-encoder/mediabunny', 'psychoscript'] },
      },
);
