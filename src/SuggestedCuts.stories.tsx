import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CutsState, VoiceCut } from './edit-suggestions';
import { SuggestedCuts } from './SuggestedCuts';
import './styles.css';

const SAMPLE: VoiceCut[] = [
  { start: 60, end: 147, reasons: ['filler', 'silence'] },
  { start: 420, end: 465, reasons: ['silence'] },
  { start: 900, end: 915, reasons: ['filler'] },
];

// The section in the Inspector it sits in, with working Apply and Apply all over `cuts`.
function Panel({ cuts = [], state = 'ready' }: { cuts?: VoiceCut[]; state?: CutsState }) {
  const [list, setList] = useState(cuts);
  return (
    <aside className="inspector">
      <SuggestedCuts
        cuts={list}
        state={state}
        onSeek={() => {}}
        onApply={(index) => setList(list.filter((_, i) => i !== index))}
        onApplyAll={() => setList([])}
      />
    </aside>
  );
}

const meta = { title: 'UI/SuggestedCuts', component: Panel } satisfies Meta<typeof Panel>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Three cuts: a filler beside a silence is one with both reasons. Apply removes one, Apply all every one. */
export const Filled: Story = { args: { cuts: SAMPLE } };

/** Transcribed, and nothing to cut. */
export const NothingFound: Story = {};

/** No audible voice track has a transcript yet. */
export const NotTranscribed: Story = { args: { state: 'untranscribed' } };

/** A transcript that could not be read: the section says so and offers nothing. */
export const Unreadable: Story = { args: { state: 'unreadable' } };

/** Many cuts scroll inside the Inspector; also inspect at a narrow viewport. */
export const Many: Story = {
  args: {
    cuts: Array.from({ length: 24 }, (_, i): VoiceCut => ({
      start: i * 120,
      end: i * 120 + 45,
      reasons: i % 3 ? ['silence'] : ['filler', 'silence'],
    })),
  },
};
