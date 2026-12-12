import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What the fake video track's metadata reads do, set per test.
const metadata = vi.hoisted(() => ({
  frameRate: () => Promise.resolve({ bestGuessFrameRate: 30 }),
}));

vi.mock('mediabunny', () => {
  const video = {
    canDecode: () => Promise.resolve(true),
    getDisplayWidth: () => Promise.resolve(640),
    getDisplayHeight: () => Promise.resolve(360),
    computeFrameRateMetrics: () => metadata.frameRate(),
  };
  return {
    ALL_FORMATS: [],
    BlobSource: class {},
    AudioBufferSink: class {},
    CanvasSink: class {
      getCanvas = () => Promise.resolve(null);
    },
    Input: class {
      computeDuration = () => Promise.resolve(2);
      getPrimaryVideoTrack = () => Promise.resolve(video);
      getPrimaryAudioTrack = () => Promise.resolve(null);
      dispose = () => {};
    },
  };
});

const { readMedia } = await import('./media');

// Object URLs made and not yet revoked.
const live = new Set<string>();

beforeEach(() => {
  let n = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:test/${++n}`;
    live.add(url);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void live.delete(url));
});

afterEach(() => {
  live.clear();
  vi.restoreAllMocks();
});

const read = (signal?: AbortSignal) =>
  readMedia(new Blob(['x'], { type: 'video/mp4' }), 'clip.mp4', 'id', undefined, { signal });

describe('reading a video that does not finish', () => {
  it('leaves no object URL when a metadata read rejects', async () => {
    metadata.frameRate = () => Promise.reject(new Error('no frame rate'));
    await expect(read()).rejects.toThrow('no frame rate');
    expect(live.size).toBe(0);
  });

  it('leaves no object URL when Cancel lands in a metadata read that then fails', async () => {
    const cancel = new AbortController();
    let fail!: () => void;
    metadata.frameRate = () => new Promise((_, reject) => (fail = () => reject(new Error('late'))));
    const held = read(cancel.signal);
    await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
    cancel.abort();
    fail();
    await expect(held).rejects.toThrow('late');
    expect(live.size).toBe(0);
  });

  it('releases the URL of a result Cancel reaches only after the read has finished', async () => {
    const cancel = new AbortController();
    let finish!: () => void;
    metadata.frameRate = () =>
      new Promise((resolve) => (finish = () => resolve({ bestGuessFrameRate: 30 })));
    const held = read(cancel.signal);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    cancel.abort();
    finish();
    await expect(held).rejects.toThrow('aborted');
    expect(live.size).toBe(0);
  });
});
