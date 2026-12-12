import { expect, it } from 'vitest';
import { hasRareIdeograph } from './cjk';

it('takes the small CJK pack only when every ideograph is in JIS X 0208 or GB2312', () => {
  // 吉 is in both sets, 們 only in JIS X 0208 and 们 only in GB2312; kana, Hangul and emoji are
  // not ideographs.
  expect(hasRareIdeograph('吉野家で會う 們 们 한국어 🍜 Latin')).toBe(false);
  // 髙 (U+9AD9) is in neither set, 𠮷 (U+20BB7) sits above the BMP, and U+F900 is a compatibility
  // ideograph.
  expect(hasRareIdeograph('髙橋')).toBe(true);
  expect(hasRareIdeograph('𠮷野家')).toBe(true);
  expect(hasRareIdeograph('\uf900')).toBe(true);
});
