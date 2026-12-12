import { afterEach, expect, it, vi } from 'vitest';
import { syncInWorker } from './sync';
import type { Clip } from './timeline-model';

const clip = (id: string, fields: Partial<Clip> = {}): Clip => ({
  id,
  assetId: id,
  track: id,
  start: 0,
  duration: 300,
  offset: 0,
  ...fields,
});

afterEach(() => vi.unstubAllGlobals());

it('sends only the sources it matches, as copies, and resolves with the plan', async () => {
  const sent: { data: { peaks: Record<string, Float32Array> }; transfer: Transferable[] }[] = [];
  const plan = { reference: 'cam', moves: [], unplaced: [] };
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: unknown }) => void;
      postMessage(data: { peaks: Record<string, Float32Array> }, transfer: Transferable[]) {
        sent.push({ data, transfer });
        queueMicrotask(() => this.onmessage?.({ data: { type: 'done', plan } }));
      }
      terminate() {}
    },
  );
  const cam = new Float32Array([0.1, 0.2]);
  const peaks = { cam, rec: [0.3, 0.4], other: new Float32Array(9) };
  const input = {
    clips: [clip('cam'), clip('rec'), clip('other')],
    selected: ['rec'],
    reference: 'cam',
    peaks,
    locked: [],
  };
  expect(await syncInWorker(input, new AbortController().signal)).toBe(plan);
  const [{ data, transfer }] = sent;
  expect(Object.keys(data.peaks).sort()).toEqual(['cam', 'rec']);
  expect([...data.peaks.rec]).toEqual([...new Float32Array([0.3, 0.4])]);
  expect(data.peaks.cam).not.toBe(cam);
  expect(transfer).toEqual([data.peaks.cam.buffer, data.peaks.rec.buffer]);
});

it('rejects with the worker’s error', async () => {
  vi.stubGlobal(
    'Worker',
    class {
      onmessage?: (event: { data: unknown }) => void;
      postMessage() {
        queueMicrotask(() => this.onmessage?.({ data: { type: 'error', message: 'nope' } }));
      }
      terminate() {}
    },
  );
  const input = { clips: [clip('cam')], selected: [], reference: 'cam', peaks: {}, locked: [] };
  await expect(syncInWorker(input, new AbortController().signal)).rejects.toThrow('nope');
});

it('rejects with the reason and stops the worker when cancelled', async () => {
  const stopped = vi.fn<() => void>();
  vi.stubGlobal(
    'Worker',
    class {
      postMessage() {}
      terminate = stopped;
    },
  );
  const cancel = new AbortController();
  const input = { clips: [clip('cam')], selected: [], reference: 'cam', peaks: {}, locked: [] };
  const sync = syncInWorker(input, cancel.signal);
  cancel.abort(new Error('closed'));
  await expect(sync).rejects.toThrow('closed');
  expect(stopped).toHaveBeenCalledOnce();
});

it('rejects an already cancelled call without starting a worker', async () => {
  const started = vi.fn<() => void>();
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        started();
      }
    },
  );
  const cancel = new AbortController();
  cancel.abort(new Error('gone'));
  const input = { clips: [clip('cam')], selected: [], reference: 'cam', peaks: {}, locked: [] };
  await expect(syncInWorker(input, cancel.signal)).rejects.toThrow('gone');
  expect(started).not.toHaveBeenCalled();
});

it('removes its cancel listener after a plan and after an error', async () => {
  for (const data of [
    { type: 'done', plan: { reference: 'cam', moves: [], unplaced: [] } },
    { type: 'error', message: 'nope' },
  ]) {
    vi.stubGlobal(
      'Worker',
      class {
        onmessage?: (event: { data: unknown }) => void;
        postMessage() {
          queueMicrotask(() => this.onmessage?.({ data }));
        }
        terminate() {}
      },
    );
    const { signal } = new AbortController();
    const added = vi.spyOn(signal, 'addEventListener');
    const removed = vi.spyOn(signal, 'removeEventListener');
    const input = { clips: [clip('cam')], selected: [], reference: 'cam', peaks: {}, locked: [] };
    await syncInWorker(input, signal).catch(() => {});
    expect(added).toHaveBeenCalledOnce();
    expect(removed).toHaveBeenCalledWith('abort', added.mock.calls[0][1]);
  }
});
