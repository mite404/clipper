// Which CJK ideographs the share page's small `cjk-common` font pack can draw. The pack's faces
// are the `cjk` pack's, subset by scripts/build-xeet-fonts.mjs to drop every ideograph this file
// calls rare, so one test decides both what the pack keeps and when a post can use it.

const IDEOGRAPHS = [
  [0x3400, 0x9fff],
  [0xf900, 0xfaff],
  [0x20000, 0x3ffff],
];

let common: Set<string> | undefined;

const isIdeograph = (cp: number) => IDEOGRAPHS.some(([lo, hi]) => cp >= lo && cp <= hi);

// The JIS X 0208 kanji and GB2312 hanzi, read from the two encodings' double-byte rows: the ~9,800
// ideographs almost all Japanese and simplified Chinese text uses.
function commonIdeographs() {
  const found = new Set<string>();
  for (const [encoding, first, last] of [
    ['euc-jp', 0xb0, 0xf4],
    ['gb18030', 0xb0, 0xf7],
  ] as const) {
    const decoder = new TextDecoder(encoding);
    for (let row = first; row <= last; row++)
      for (let cell = 0xa1; cell <= 0xfe; cell++) {
        const ch = decoder.decode(new Uint8Array([row, cell]));
        if (isIdeograph(ch.codePointAt(0)!)) found.add(ch);
      }
  }
  return found;
}

/** True when `text` has an ideograph outside the common set, which only the full `cjk` pack draws. */
export function hasRareIdeograph(text: string): boolean {
  for (const ch of text)
    if (isIdeograph(ch.codePointAt(0)!) && !(common ??= commonIdeographs()).has(ch)) return true;
  return false;
}
