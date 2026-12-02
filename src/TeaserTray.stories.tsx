import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { FrameRange } from './derive';
import { TeaserTray } from './TeaserTray';
import './styles.css';

const SAMPLE: FrameRange[] = [
  { start: 90, end: 240 },
  { start: 0, end: 60 },
];

// The tray in the workspace bar it sits in, with working Add and Remove over `ranges`.
function TrayRecord({ ranges = [], canAdd = true }: { ranges?: FrameRange[]; canAdd?: boolean }) {
  const [list, setList] = useState(ranges);
  return (
    <div className="workspace-bar">
      <TeaserTray
        ranges={list}
        canAdd={canAdd}
        busy={false}
        onAdd={() => setList([...list, { start: 300, end: 330 + list.length * 30 }])}
        onRemove={(index) => setList(list.filter((_, i) => i !== index))}
        onSave={() => {}}
      />
    </div>
  );
}

const meta = { title: 'UI/TeaserTray', component: TrayRecord } satisfies Meta<typeof TrayRecord>;
export default meta;
type Story = StoryObj<typeof meta>;

/** No ranges yet: Add range is off until In and Out are set, and there is nothing to save. */
export const Empty: Story = { args: { canAdd: false } };

/** Two ranges in the order added, each removable; Add range appends another. */
export const Filled: Story = { args: { ranges: SAMPLE } };

/** Many ranges overflow sideways inside the bar; also inspect at a narrow viewport. */
export const Many: Story = {
  args: { ranges: Array.from({ length: 12 }, (_, i) => ({ start: i * 100, end: i * 100 + 45 })) },
};
