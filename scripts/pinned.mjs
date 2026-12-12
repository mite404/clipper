// Pinned downloads for the fetch scripts: bytes are used only when their SHA-256 is the expected one.
import { createHash } from 'node:crypto';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// `bytes` when their SHA-256 is `expected`; a mismatch stops the run.
export function pinned(bytes, expected, file) {
  const actual = sha256(bytes);
  if (actual !== expected) throw new Error(`${file}: SHA-256 ${actual}, expected ${expected}`);
  return bytes;
}

// The bytes at `url`, downloaded and checked against their pinned hash.
export async function download(url, expected, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return pinned(Buffer.from(await response.arrayBuffer()), expected, file);
}
