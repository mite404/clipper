// The main-thread side of sync.worker.ts, as transcribe.ts is for transcribe.worker.ts.
import type { AudioSyncPlan, planAudioSync, SyncWorkerMessage } from './audio-sync';

/**
 * `planAudioSync` in a worker. Only the reference's and the selected clips' sources are sent, each
 * as a copy whose buffer is transferred, so the assets keep their own peaks.
 * @throws the signal's reason when cancelled, or an Error when the worker or the plan fails
 */
export async function syncInWorker(
  input: Parameters<typeof planAudioSync>[0],
  signal: AbortSignal,
): Promise<AudioSyncPlan> {
  signal.throwIfAborted();
  const wanted = new Set(
    input.clips
      .filter((c) => c.id === input.reference || input.selected.includes(c.id))
      .map((c) => c.assetId),
  );
  const peaks: Record<string, Float32Array> = {};
  for (const asset of wanted)
    if (input.peaks[asset]) peaks[asset] = Float32Array.from(input.peaks[asset]);
  const worker = new Worker(new URL('./sync.worker.ts', import.meta.url), { type: 'module' });
  // The worker answers once, so the reply is awaited whole and an error reply thrown after.
  let cancel = () => {};
  const reply = new Promise<SyncWorkerMessage>((resolve, reject) => {
    cancel = () => reject(signal.reason);
    worker.onmessage = ({ data }: MessageEvent<SyncWorkerMessage>) => resolve(data);
    worker.onerror = (event) => reject(new Error(event.message || 'Sync failed to start.'));
    signal.addEventListener('abort', cancel, { once: true });
    worker.postMessage(
      { ...input, peaks },
      Object.values(peaks).map((p) => p.buffer),
    );
  });
  const answer = await reply.finally(() => {
    signal.removeEventListener('abort', cancel);
    worker.terminate();
  });
  if (answer.type === 'error') throw new Error(answer.message);
  return answer.plan;
}
