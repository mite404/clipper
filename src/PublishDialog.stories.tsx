import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { PublishDialog } from './PublishDialog';
import './styles.css';

const FPS = 30;
const FRAMES = 42 * FPS;

// A stand-in for Copy frame's render: a dark editor window whose highlight moves with the frame,
// so a different poster frame draws a different poster.
async function editorFrame(frame: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(1920, 1080);
  const paint = canvas.getContext('2d')!;
  paint.fillStyle = '#141711';
  paint.fillRect(0, 0, 1920, 1080);
  paint.fillStyle = '#26292d';
  paint.fillRect(135, 105, 1650, 870);
  paint.fillStyle = '#b2a0ed';
  paint.fillRect(210, 300, 780, 21);
  paint.fillStyle = '#d8ec4b';
  paint.fillRect(1080 + (frame % 300), 225, 600, 450);
  return canvas.convertToBlob({ type: 'image/png' });
}

// Full-size noise: no JPEG of it fits the link at full quality, so the poster must shrink.
async function noiseFrame(): Promise<Blob> {
  const canvas = new OffscreenCanvas(3840, 2160);
  const paint = canvas.getContext('2d')!;
  const image = paint.createImageData(3840, 2160);
  const words = new Uint32Array(image.data.buffer);
  let seed = 7;
  for (let i = 0; i < words.length; i++) {
    seed = (seed * 1_103_515_245 + 12_345) >>> 0;
    words[i] = seed | 0xff000000;
  }
  paint.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/png' });
}

const DRAFT =
  'Cut a 4-minute screen recording down to 42 seconds with @clipperapp - cursor follow, auto zoom, all local in the browser 🎬\n#buildinpublic';

function PublishRecord({ text = DRAFT, noise = false }: { text?: string; noise?: boolean }) {
  const [open, setOpen] = useState(true);
  const [done, setDone] = useState('Nothing opened.');
  return (
    <main style={{ padding: 24 }}>
      <button className="secondary-button" onClick={() => setOpen(true)}>
        Publish
      </button>
      <p role="status" data-testid="record" style={{ marginTop: 16, wordBreak: 'break-all' }}>
        {done}
      </p>
      <PublishDialog
        open={open}
        onOpenChange={setOpen}
        author={{ name: 'Mite404', handle: 'mite404' }}
        frames={FRAMES}
        fps={FPS}
        playhead={150}
        renderFrame={noise ? noiseFrame : editorFrame}
        pageUrl="https://clipper.example/post.html"
        initialText={text}
        onOpenComposer={(url) => setDone(`Opened ${url}`)}
        onCopyLink={async (link) => setDone(`Copied ${link}`)}
      />
    </main>
  );
}

const meta = { title: 'Dialogs/Publish', component: PublishRecord } satisfies Meta<
  typeof PublishRecord
>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A post with an emoji and a mention, and the playhead frame as the video's poster. */
export const Default: Story = {};

/** Over X's limit: red counter and note, Open in X and Copy preview link disabled. */
export const OverLimit: Story = {
  args: { text: `${[DRAFT, DRAFT, DRAFT].join(' ')} https://clipper.dev/a-very-long-path` },
};

/** A bare domain is a link to X: it counts 23 and prices as a link post. */
export const WithLink: Story = { args: { text: 'Auto zoom is live: clipper.dev/demo #clipper' } };

/** A poster too detailed for the link at full quality: it shrinks to fit. */
export const NoisyPoster: Story = { args: { noise: true } };
