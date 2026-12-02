#!/usr/bin/env bash
# Rebuild vendor/xeet/xeet_wasm_bg.wasm and xeet_wasm.js: @xeet/core 0.1.2's wasm with its embedded
# core fonts swapped for open-licence ones, Inter 4.1 for TwitterChirp and Arimo for Arial, under the
# file names the build knows. Needs rustup with wasm32-unknown-unknown, uv and network access.
# Not run in CI: the output is committed, and this records how it was made.
set -euo pipefail

XEET_COMMIT=095ba15 # rauchg/xeet, packages/xeet 0.1.2
BINDGEN=0.2.130     # must equal the wasm-bindgen crate in xeet's Cargo.lock
INTER=https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
ARIMO=https://github.com/googlefonts/Arimo/raw/22e482e2ce0ebb2e6f88ba49d029d60f558d5d67/fonts/ttf
OUT=$(cd "$(dirname "$0")/.." && pwd)/vendor/xeet
WORK=$(mktemp -d)

git clone -q https://github.com/rauchg/xeet "$WORK/xeet"
git -C "$WORK/xeet" checkout -q "$XEET_COMMIT"
uv venv -q "$WORK/py" && uv pip install -q --python "$WORK/py/bin/python" fonttools brotli
curl -sSLo "$WORK/inter.zip" "$INTER" && unzip -q "$WORK/inter.zip" -d "$WORK/inter"
curl -sSLo "$WORK/Arimo-Regular.ttf" "$ARIMO/Arimo-Regular.ttf"
curl -sSLo "$WORK/Arimo-Bold.ttf" "$ARIMO/Arimo-Bold.ttf"
curl -sSL "https://github.com/rustwasm/wasm-bindgen/releases/download/$BINDGEN/wasm-bindgen-$BINDGEN-x86_64-unknown-linux-musl.tar.gz" |
  tar xz -C "$WORK" --strip-components=1

# Each core face is subset from its substitute to the manifest's unicode range, so it covers what
# the original covered. Faces outside core are lazy and only need to exist by name.
VENDOR="$WORK/xeet/assets/vendor"
"$WORK/py/bin/python" -I - "$VENDOR/fonts/manifest.json" > "$WORK/core.tsv" <<'EOF'
import json, sys
for f in json.load(open(sys.argv[1])):
    if f['family'] in ('TwitterChirp', 'Arial'):
        print(f['file'], f['weight'], f['family'], f['unicodeRange'].replace('U+??', 'U+0-FF'), sep='\t')
EOF
while IFS=$'\t' read -r file weight family range; do
  if [ "$family" = TwitterChirp ]; then
    case $weight in 400) w=Regular ;; 500) w=Medium ;; 700) w=Bold ;; 800) w=ExtraBold ;; esac
    src="$WORK/inter/extras/ttf/Inter-$w.ttf"
  elif [ "$weight" = 700 ]; then src="$WORK/Arimo-Bold.ttf"; else src="$WORK/Arimo-Regular.ttf"; fi
  "$WORK/py/bin/pyftsubset" "$src" --unicodes="$range" --layout-features='*' --name-IDs='*' \
    --notdef-outline --output-file="$VENDOR/fonts/$file"
done < "$WORK/core.tsv"

# The flags tools/ship/build-wasm.mjs uses: thin LTO (fat miscompiles the rasterizer), SIMD, core
# fonts only.
(cd "$WORK/xeet" && XEET_FONT_PACKS=core CARGO_PROFILE_RELEASE_LTO=thin \
  CARGO_PROFILE_RELEASE_STRIP=false \
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS='-C target-feature=+simd128' \
  cargo build -q -p xeet-wasm --target wasm32-unknown-unknown --release)
"$WORK/wasm-bindgen" --target nodejs --out-dir "$WORK/out" --out-name xeet_wasm \
  "$WORK/xeet/target/wasm32-unknown-unknown/release/xeet_wasm.wasm"
cp "$WORK/out/xeet_wasm_bg.wasm" "$WORK/out/xeet_wasm.js" "$OUT/"
rm -rf "$WORK"
echo "vendor/xeet rebuilt from xeet $XEET_COMMIT"
