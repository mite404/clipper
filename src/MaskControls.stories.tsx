import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { MaskControls } from './MaskControls';
import { newMask, type Mask } from './masks';
import './styles.css';

// A mask in the middle of the panel, three seconds from `start`.
const at = (id: string, start: number) =>
  ({ id, start, duration: 90, x: 0.35, y: 0.4, width: 0.3, height: 0.2 }) as const;
const solid: Mask = { ...newMask(30, 360, 'solid') };
const blur: Mask = { ...at('blur', 120), kind: 'blur', strength: 0.03 };
const later: Mask = { ...at('later', 240), kind: 'solid', opacity: 1, x: 0.6 };
const many: Mask[] = [
  solid,
  blur,
  later,
  { ...at('p', 10), kind: 'pixelate', strength: 0.1 },
  { ...at('s', 270), kind: 'spotlight', opacity: 0.6, x: 0, y: 0, width: 1, height: 1 },
];

// The section with its own list, as the Inspector holds it, at an Inspector width.
function Section({
  start,
  frame = 40,
  width = 300,
}: {
  start: Mask[];
  frame?: number;
  width?: number;
}) {
  const [masks, setMasks] = useState(start);
  return (
    <aside className="inspector" style={{ width }}>
      <MaskControls
        masks={masks}
        frame={frame}
        timelineFrames={360}
        onMasks={(next) => setMasks(next ?? [])}
      />
    </aside>
  );
}

const meta = { title: 'Inspector/Masks', component: Section } satisfies Meta<typeof Section>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NoMasks: Story = { args: { start: [] } };
export const CoverSelected: Story = { args: { start: [solid] } };
export const BlurSelected: Story = { args: { start: [blur], frame: 130 } };
export const NotAtPlayhead: Story = { args: { start: [later], frame: 40 } };
export const ManyMasks: Story = { args: { start: many } };
export const NarrowInspector: Story = { args: { start: [blur], frame: 130, width: 240 } };
