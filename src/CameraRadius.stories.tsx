import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { scrub } from './scrub';
import { CameraRadius } from './CameraRadius';
import type { Layout } from './stage';
import './styles.css';

const BASE: Layout = { radius: 22, screenX: 50, screenY: 50, cameraX: 50, cameraY: 15 };

// The control in the Inspector column it sits in, over a layout it edits.
function Row({ start }: { start: Layout }) {
  const [layout, setLayout] = useState(start);
  return (
    <aside className="inspector" style={{ width: 260 }}>
      <CameraRadius
        layout={layout}
        onLayout={setLayout}
        drag={(value, range, onScrub) => scrub({ ...range, value, onScrub })}
      />
      <p data-testid="saved">{JSON.stringify(layout.cameraRadius ?? null)}</p>
    </aside>
  );
}

const meta = { title: 'UI/CameraRadius', component: Row } satisfies Meta<typeof Row>;
export default meta;
type Story = StoryObj<typeof meta>;

/** No radius of its own: it shows the shared 22 px it follows. */
export const Following: Story = { args: { start: BASE } };

/** A square camera: its own 0 px, apart from the screen's 22. */
export const Own: Story = { args: { start: { ...BASE, cameraRadius: 0 } } };

/** The most it takes, half the stage height, which makes a square mask a circle. */
export const Circle: Story = { args: { start: { ...BASE, cameraRadius: 360 } } };
