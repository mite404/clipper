import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Asset } from './media';
import { readTimecodes, type TimecodeCache } from './sync-read';

const bytes = (name: string) => readFileSync(`tests/fixtures/${name}`);
const asset = (id: string, url: string, kind: 'video' | 'image' = 'video'): Asset =>
  ({ id, url, kind, name: id }) as Asset;

// A fetch over a table of file bytes that counts how often each URL is asked for.
function files(table: Record<string, Buffer | 'fail'>) {
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    const file = table[url];
    if (file === undefined || file === 'fail') throw new Error('network');
    return { blob: async () => new Blob([new Uint8Array(file)]) };
  };
  return { asked, fetcher };
}

describe('readTimecodes', () => {
  it('reads the timecode of a real file, and says none for a still', async () => {
    const { fetcher } = files({ 'blob:wav': bytes('bext-timereference.wav') });
    const out = await readTimecodes(
      [asset('rec', 'blob:wav'), asset('pic', 'blob:png', 'image')],
      new Map(),
      fetcher,
    );
    expect(out.rec).toMatchObject({ found: true, source: 'bext' });
    expect(out.pic).toEqual({ found: false, reason: 'none' });
  });

  it('reads each asset once however often it is asked, and again when its URL changes', async () => {
    const { asked, fetcher } = files({
      'blob:a': bytes('bext-timereference.wav'),
      'blob:b': bytes('timecode-30fps.mov'),
    });
    const cache: TimecodeCache = new Map();
    const first = await readTimecodes([asset('a', 'blob:a')], cache, fetcher);
    const [again, other] = await Promise.all([
      readTimecodes([asset('a', 'blob:a')], cache, fetcher),
      readTimecodes([asset('a', 'blob:a'), asset('m', 'blob:b')], cache, fetcher),
    ]);
    expect(again.a).toEqual(first.a);
    expect(other.a).toEqual(first.a);
    expect(other.m).toMatchObject({ found: true, source: 'tmcd' });
    expect(asked.sort()).toEqual(['blob:a', 'blob:b']);
    // Relinked or reopened media has a new URL, so it is read again.
    const relinked = files({ 'blob:a2': bytes('timecode-30fps.mov') });
    const next = await readTimecodes([asset('a', 'blob:a2')], cache, relinked.fetcher);
    expect(relinked.asked).toEqual(['blob:a2']);
    expect(next.a).toMatchObject({ found: true, source: 'tmcd' });
  });

  it('never throws: a failed fetch or a file in no known format is a result', async () => {
    const { fetcher } = files({ 'blob:x': Buffer.from('not media at all'), 'blob:down': 'fail' });
    const out = await readTimecodes(
      [asset('x', 'blob:x'), asset('down', 'blob:down')],
      new Map(),
      fetcher,
    );
    expect(out.x.found).toBe(false);
    expect(out.down).toEqual({ found: false, reason: 'unreadable' });
  });
});
