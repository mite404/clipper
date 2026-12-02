#!/usr/bin/env bash
# Rebuild vendor/xeet/xeet_wasm_bg.wasm, xeet_wasm.js and THIRD-PARTY.txt: @xeet/core 0.1.2's wasm
# with its embedded core fonts swapped for open-licence ones, Inter 4.1 for TwitterChirp and Arimo
# for Arial, under the file names the build knows. Needs rustup, uv and network access. Every input
# is pinned by commit, version or SHA-256, Cargo runs in a fresh CARGO_HOME with its paths remapped,
# and the script fails unless the wasm and glue match the committed hashes below.
# Not run in CI: the output is committed, and this records how it was made.
set -euo pipefail

XEET_COMMIT=095ba15047fe5111bd93c64a726c027eb9794960 # rauchg/xeet, packages/xeet 0.1.2
RUST=1.100.1
BINDGEN=0.2.130 # must equal the wasm-bindgen crate in xeet's Cargo.lock
FONTTOOLS=4.69.1
BROTLI=1.2.1
INTER=https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
ARIMO=https://github.com/googlefonts/Arimo/raw/22e482e2ce0ebb2e6f88ba49d029d60f558d5d67/fonts/ttf
WASM_SHA256=0c7b71bace00380df1ac4fe0b0fadee8a634b264eb5fd67730aa0ea715ca577b
GLUE_SHA256=ebcc756b5cdc4da5f98060afa796af4e17a3c3e96063b2b158a681191eb689ff
OUT=$(cd "$(dirname "$0")/.." && pwd)/vendor/xeet
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

# Downloads `url` to `file` and stops unless its SHA-256 is `sha`.
fetch() {
  curl -fsSLo "$2" "$1"
  echo "$3  $2" | sha256sum --check --quiet
}

rustup toolchain install "$RUST" --profile minimal --target wasm32-unknown-unknown >/dev/null
[[ "$(rustup run "$RUST" rustc --version)" == "rustc $RUST "* ]] || { echo "need rustc $RUST" >&2; exit 1; }
git clone -q https://github.com/rauchg/xeet "$WORK/xeet"
git -C "$WORK/xeet" checkout -q "$XEET_COMMIT"
uv venv -q "$WORK/py"
uv pip install -q --python "$WORK/py/bin/python" "fonttools==$FONTTOOLS" "brotli==$BROTLI"
fetch "$INTER" "$WORK/inter.zip" 9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e
unzip -q "$WORK/inter.zip" -d "$WORK/inter"
fetch "$ARIMO/Arimo-Regular.ttf" "$WORK/Arimo-Regular.ttf" \
  41b22bc8f0b51f932825d37bc55b5eb6ba67dfe599a626e4aff2b43b624f9f8c
fetch "$ARIMO/Arimo-Bold.ttf" "$WORK/Arimo-Bold.ttf" \
  d7a8b187cf8444d4cfee102e8eae9e3043682fd5106d5d33ed677fe268a0e2ba
fetch "https://github.com/rustwasm/wasm-bindgen/releases/download/$BINDGEN/wasm-bindgen-$BINDGEN-x86_64-unknown-linux-musl.tar.gz" \
  "$WORK/bindgen.tgz" 9687f3bb551b9f66f37ed32a40d7913a00f7962db653054e56857bc306c3227f
tar xzf "$WORK/bindgen.tgz" -C "$WORK" --strip-components=1

# X's icon sprite and default avatar are not ours to ship: vendor/xeet/assets holds Material
# Symbols icons (Apache-2.0) under the sprite's names and a generated avatar of the same size.
VENDOR="$WORK/xeet/assets/vendor"
cp "$OUT/assets/icons.json" "$OUT/assets/default-avatar.png" "$VENDOR/"

# Each core face is subset from its substitute to the manifest's unicode range, so it covers what
# the original covered. Faces outside core are lazy and only need to exist by name.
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
# fonts only. A fresh CARGO_HOME and remapped paths keep the machine's paths out of the binary.
export CARGO_HOME="$WORK/cargo"
(cd "$WORK/xeet" && XEET_FONT_PACKS=core CARGO_PROFILE_RELEASE_LTO=thin \
  CARGO_PROFILE_RELEASE_STRIP=false \
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$CARGO_HOME=/cargo --remap-path-prefix=$WORK=/build" \
  rustup run "$RUST" cargo build -q --locked -p xeet-wasm --target wasm32-unknown-unknown --release)
"$WORK/wasm-bindgen" --target nodejs --out-dir "$WORK/out" --out-name xeet_wasm \
  "$WORK/xeet/target/wasm32-unknown-unknown/release/xeet_wasm.wasm"

# Licence notices for every crate linked into the wasm: xeet-wasm's normal dependencies for
# wasm32, without proc-macros and build scripts, each with the licence files its package ships.
(cd "$WORK/xeet" && rustup run "$RUST" cargo metadata -q --locked --format-version 1 \
  --filter-platform wasm32-unknown-unknown) > "$WORK/metadata.json"
"$WORK/py/bin/python" -I - "$WORK/metadata.json" "$WORK/xeet" > "$WORK/out/THIRD-PARTY.txt" <<'EOF'
import json, os, re, sys
meta = json.load(open(sys.argv[1]))
packages = {p['id']: p for p in meta['packages']}
nodes = {n['id']: n for n in meta['resolve']['nodes']}
root = next(i for i, p in packages.items() if p['name'] == 'xeet-wasm')
macro = lambda p: any('proc-macro' in t['kind'] for t in p['targets'])
linked, todo = set(), [root]
while todo:
    i = todo.pop()
    if i in linked or macro(packages[i]):
        continue
    linked.add(i)
    todo += [d['pkg'] for d in nodes[i]['deps'] if any(k['kind'] is None for k in d['dep_kinds'])]
print('Code in xeet_wasm_bg.wasm, the post preview renderer')
print('=' * 52)
print()
print('Generated by scripts/build-xeet-wasm.sh from `cargo metadata` for xeet-wasm on')
print('wasm32-unknown-unknown: every normal dependency linked into the module, with the licence')
print('files each package ships. Rust\'s core and alloc are MIT OR Apache-2.0 (The Rust Project')
print('Developers, https://github.com/rust-lang/rust).')
missing = []
for p in sorted((packages[i] for i in linked), key=lambda p: (p['name'], p['version'])):
    home = os.path.dirname(p['manifest_path'])
    if p['source'] is None:  # an xeet workspace crate: the repository's own licence
        home = sys.argv[2]
    files = sorted(f for f in os.listdir(home) if re.match(r'(LICEN[CS]E|COPYING|NOTICE|UNLICENSE)', f, re.I))
    files = [f for f in files if os.path.isfile(os.path.join(home, f))]
    print(f"\n\n{p['name']} {p['version']} ({p['license'] or p['license_file']})")
    print(p.get('repository') or '')
    print('-' * 72)
    if not files:
        missing.append(p['name'])
    for f in files:
        print(f'\n[{f}]\n')
        print(open(os.path.join(home, f), encoding='utf-8', errors='replace').read().strip())
if missing:
    sys.exit(f'no licence file shipped by: {", ".join(missing)}')
EOF

for pair in "xeet_wasm_bg.wasm $WASM_SHA256" "xeet_wasm.js $GLUE_SHA256"; do
  set -- $pair
  actual=$(sha256sum "$WORK/out/$1" | cut -d' ' -f1)
  [ "$actual" = "$2" ] || { echo "$1: SHA-256 $actual, expected $2" >&2; exit 1; }
done
cp "$WORK/out/xeet_wasm_bg.wasm" "$WORK/out/xeet_wasm.js" "$WORK/out/THIRD-PARTY.txt" "$OUT/"
echo "vendor/xeet rebuilt from xeet $XEET_COMMIT"
