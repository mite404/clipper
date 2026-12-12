import { describe, expect, it } from 'vitest';
import { streamFileName, streamLabel } from './stream-extract';

describe('stream names', () => {
  it('labels a stream by kind and number, adding the file’s own track name made safe', () => {
    expect(streamLabel('video', 1, 1, null)).toBe('Video');
    expect(streamLabel('video', 2, 2, '')).toBe('Video 2');
    expect(streamLabel('audio', 1, 1, null)).toBe('Audio 1');
    expect(streamLabel('audio', 2, 2, ' Mic/Room:L ')).toBe('Audio 2 · Mic-Room-L');
  });

  it('names the file after the source and the stream, in the source’s container family', () => {
    expect(streamFileName('Talk.M4A', 'audio', 'Audio 1 · Mic', 'video/mp4')).toBe(
      'Talk (audio 1 · Mic).m4a',
    );
    expect(streamFileName('Talk.M4A', 'video', 'Video', 'video/mp4')).toBe('Talk (video).mp4');
    expect(streamFileName('take.v2.mov', 'audio', 'Audio 2', 'video/quicktime')).toBe(
      'take.v2 (audio 2).mov',
    );
    expect(streamFileName('Screen', 'video', 'Video', 'video/webm')).toBe('Screen (video).webm');
    expect(streamFileName('a.mkv', 'audio', 'Audio 1', 'video/x-matroska')).toBe('a (audio 1).mkv');
  });
});
