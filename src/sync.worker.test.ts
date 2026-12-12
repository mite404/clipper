import { afterEach, expect, it, vi } from 'vitest';
import { planAudioSync } from './audio-sync';
import type { SyncWorkerMessage } from './audio-sync';
import type { Clip } from './timeline-model';

const clip = (id: string, fields: Partial<Clip> = {}): Clip => ({
  id,
  assetId: id,
  track: id,
  start: 0,
  duration: 900,
  offset: 0,
  ...fields,
});
// Seeded bursts of sound at random moments, so only one lag fits; the recorder is 2 s in.
let seed = 3;
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
const clicks = Float32Array.from({ length: 60_000 }, () => (rnd() < 0.003 ? 1 : 0.01 * rnd()));
const input = {
  clips: [clip('cam', { start: 600 }), clip('rec')],
  selected: ['cam', 'rec'],
  reference: 'cam',
  peaks: { cam: clicks, rec: clicks.slice(2000) },
  locked: [],
};

// Loads the worker with a fake `self` and returns what it posts for one message.
async function reply(data: unknown): Promise<SyncWorkerMessage> {
  const posted = vi.fn<(message: SyncWorkerMessage) => void>();
  vi.stubGlobal('self', { postMessage: posted });
  vi.resetModules();
  await import('./sync.worker');
  await (self as unknown as { onmessage: (event: { data: unknown }) => unknown }).onmessage({
    data,
  });
  expect(posted).toHaveBeenCalledTimes(1);
  return posted.mock.calls[0][0];
}

afterEach(() => vi.unstubAllGlobals());

it('posts the same plan as planAudioSync, or the error it throws', async () => {
  expect(await reply(input)).toEqual({ type: 'done', plan: planAudioSync(input) });
  expect(planAudioSync(input).moves).toMatchObject([{ clipId: 'rec', start: 660 }]);
  expect(await reply({ ...input, reference: 'gone' })).toEqual({
    type: 'error',
    message: 'The reference clip gone is not on the timeline.',
  });
});
