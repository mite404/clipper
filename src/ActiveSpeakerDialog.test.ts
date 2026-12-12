import { describe, expect, it } from 'vitest';
import { reviewSpeakers, speakerEdit } from './ActiveSpeakerDialog';
import type { TrackDef } from './timeline-model';

describe('speakerEdit', () => {
  it('leaves an angle that is already hidden hidden, and adds the result track on top shown', () => {
    const tracks: TrackDef[] = [
      { id: 'screen', label: 'Screen recording', kind: 'visual', role: 'screen', hidden: true },
      { id: 'camera', label: 'Talking head', kind: 'visual', role: 'camera' },
      { id: 'voice', label: 'Voiceover', kind: 'audio', gain: 1 },
    ];
    const track: TrackDef = { id: 'cut', label: 'Active speaker', kind: 'visual', role: 'screen' };
    const next = speakerEdit(
      { tracks, clips: [] },
      { track, clips: [], hide: ['screen', 'camera'], pairs: {} },
    );
    expect(next.tracks.map((t) => [t.id, t.kind === 'visual' && Boolean(t.hidden)])).toEqual([
      ['screen', true],
      ['camera', true],
      ['cut', false],
      ['voice', false],
    ]);
  });
});

describe('reviewSpeakers', () => {
  it('marks an angle whose chosen speaker track no longer exists', () => {
    const planned = { screen: 'voice', camera: 'music' };
    // Screen recording was set to a third audio track whose creation was then undone.
    const view = {
      pairs: { screen: 'audio-3', camera: 'music' },
      planned,
      audio: ['voice', 'music', 'audio-3'],
    };
    const now = { pairs: planned, planned, audio: ['voice', 'music'] };
    expect(reviewSpeakers(view, now)).toEqual({ ...now, changed: ['screen'] });
  });
});
