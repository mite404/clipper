import type { Asset } from './media';
import { readTimecode, type TimecodeResult } from './timecode';

/** Per asset ID, the read of the URL it had then: a changed URL is a different file. */
export type TimecodeCache = Map<string, { url: string; result: Promise<TimecodeResult> }>;
type Fetcher = (url: string) => Promise<{ blob: () => Promise<Blob> }>;

// ponytail: a failed fetch is cached like any result; a blob URL does not recover, and a
// relink or reopen brings a new URL, which reads again.
async function read(url: string, fetcher: Fetcher): Promise<TimecodeResult> {
  try {
    const blob = await (await fetcher(url)).blob();
    const bytes = async (start: number, end: number) =>
      new Uint8Array(await blob.slice(start, end).arrayBuffer());
    return await readTimecode(bytes, blob.size);
  } catch {
    return { found: false, reason: 'unreadable' };
  }
}

/**
 * What `readTimecode` says about each of `assets`, by asset ID, reading a file only when `cache`
 * has not read that URL already. A still has no timecode. Only headers and one sample of a file
 * are read, and the answer is always a value, never a throw.
 */
export async function readTimecodes(
  assets: Asset[],
  cache: TimecodeCache,
  fetcher: Fetcher = fetch,
): Promise<Record<string, TimecodeResult>> {
  const entries = assets.map(async (asset) => {
    if (asset.kind === 'image') return [asset.id, { found: false, reason: 'none' }] as const;
    let hit = cache.get(asset.id);
    if (hit?.url !== asset.url) {
      hit = { url: asset.url, result: read(asset.url, fetcher) };
      cache.set(asset.id, hit);
    }
    return [asset.id, await hit.result] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}
