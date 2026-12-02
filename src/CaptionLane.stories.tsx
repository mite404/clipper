import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { splitCaptionAt } from './captions';
import type { Caption } from './subtitle-style';
import { Timeline } from './Timeline';
import { DEFAULT_TRACKS } from './timeline-model';
import './styles.css';

const CAPTIONS: Caption[] = [
  { id: 'k1', start: 30, duration: 90, text: 'Welcome to the walkthrough' },
  { id: 'k2', start: 150, duration: 90, text: 'Press S to cut a caption at the playhead' },
];

// The caption lane with a playhead inside the first caption. Every split request is counted, even
// one that changes nothing, so a test can tell a key that was heard from one that was ignored.
function CaptionLaneRecord() {
  const [items, setItems] = useState(CAPTIONS);
  const [splits, setSplits] = useState(0);
  const [selected, setSelected] = useState('');
  return (
    <>
      <section className="sequence-area" style={{ height: 300 }}>
        <Timeline
          headers={{
            registry: DEFAULT_TRACKS,
            tracks: { muted: [], solo: [], locked: [], selected: [] },
            onToggleTrack: () => {},
            onMoveTrack: () => {},
          }}
          clips={[]}
          assets={[]}
          zooms={[]}
          duration={360}
          frame={60}
          selected={selected}
          onSelect={setSelected}
          onSeek={() => {}}
          captions={{
            items,
            edits: {
              move: () => {},
              resize: () => {},
              split: (id, frame) => {
                setSplits((count) => count + 1);
                setItems((list) => splitCaptionAt(list, id, frame));
              },
            },
          }}
        />
      </section>
      <output data-testid="splits">{splits}</output>
      <output data-testid="captions">{items.length}</output>
    </>
  );
}

const meta = {
  title: 'Editor/Caption lane',
  component: CaptionLaneRecord,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof CaptionLaneRecord>;
export default meta;
/** The caption lane under a playhead at frame 60, inside the first caption; S cuts there. */
export const Normal: StoryObj<typeof meta> = {};
