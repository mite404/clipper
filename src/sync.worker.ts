// Runs planAudioSync off the main thread, so matching hour-long sources never freezes the editor.
import { planAudioSync, type SyncWorkerMessage } from './audio-sync';

const post = (message: SyncWorkerMessage) => self.postMessage(message);

self.onmessage = ({ data }: MessageEvent<Parameters<typeof planAudioSync>[0]>) => {
  try {
    post({ type: 'done', plan: planAudioSync(data) });
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
