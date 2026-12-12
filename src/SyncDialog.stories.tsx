import type { Meta, StoryObj } from '@storybook/react-vite';
import type { Asset } from './media';
import { SyncDialog, type SyncView } from './SyncDialog';
import { DEFAULT_TRACKS, type Clip } from './timeline-model';
import './styles.css';

const NAMES = [
  'Interview camera A',
  'Lavalier recorder',
  'Ambient bed',
  'Q3_Board_Review_Platform_Infrastructure_Walkthrough_v12_approved_by_legal_final_FINAL.mp4',
];
const ASSETS = NAMES.map((name, i) => ({ id: `s${i}`, name, kind: 'video' }) as Asset);
const clip = (i: number, track: string, start: number, fields: Partial<Clip> = {}): Clip => ({
  id: `c${i}`,
  assetId: `s${i}`,
  track,
  start,
  duration: 300,
  offset: 0,
  ...fields,
});
const CLIPS = [
  clip(0, 'screen', 0),
  clip(1, 'voice', 150),
  clip(2, 'music', 120),
  clip(3, 'camera', 400),
];
const move = (clipId: string, start: number) => ({ clipId, start, residual: 0 });
const view = (plan: Partial<SyncView['plan']>, clips = CLIPS): SyncView => ({
  clips,
  urls: {},
  plan: { reference: 'c0', moves: [], unplaced: [], ...plan },
});

// The dialog open over the editor's surface, as it shows from the clip menu.
function Open(props: { view: SyncView; stale?: boolean }) {
  return (
    <SyncDialog
      view={props.view}
      stale={props.stale ?? false}
      assets={ASSETS}
      tracks={DEFAULT_TRACKS}
      onApply={() => {}}
      onClose={() => {}}
    />
  );
}

const meta = { title: 'UI/SyncDialog', component: Open } satisfies Meta<typeof Open>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Two clips move and one stays; Move 2 clips has focus. */
export const MovesAndStays: Story = {
  args: {
    view: view({
      moves: [move('c1', 60), move('c2', 270)],
      unplaced: [{ clipId: 'c3', reason: 'no-timecode' }],
    }),
  },
};

/** A move that takes an unselected linked clip along says so. */
export const LinkedRiders: Story = {
  args: {
    view: view({ moves: [move('c1', 60)] }, [
      CLIPS[0],
      { ...CLIPS[1], linkId: 'L' },
      { ...CLIPS[2], linkId: 'L', start: 150 },
      CLIPS[3],
    ]),
  },
};

/** The reference has no timecode: nothing can be placed against it, and there is only Close. */
export const ReferenceWithoutTimecode: Story = {
  args: {
    view: view({
      unplaced: [
        { clipId: 'c0', reason: 'no-timecode' },
        { clipId: 'c1', reason: 'no-timecode' },
      ],
    }),
  },
};

/** Every clip was refused, each for its own reason. */
export const AllRefused: Story = {
  args: {
    view: view({
      unplaced: [
        { clipId: 'c1', reason: 'occupied' },
        { clipId: 'c2', reason: 'locked' },
        { clipId: 'c3', reason: 'retimed' },
      ],
    }),
  },
};

/** The clips already line up. */
export const AlreadyInSync: Story = { args: { view: view({}) } };

/** The timeline changed since the plan: Move is off, and the dialog says why. */
export const StalePlan: Story = {
  args: { view: view({ moves: [move('c1', 60)] }), stale: true },
};

const MANY = Array.from({ length: 12 }, (_, i) =>
  clip(i % 4, 'voice', i * 20, { id: `m${i}`, duration: 10 }),
);

/** Long names truncate, and a long list scrolls inside the dialog; also inspect at 320 wide. */
export const ManyAndLong: Story = {
  args: {
    view: view(
      {
        moves: MANY.map((c, i) => move(c.id, 600 + i * 12)),
        unplaced: [{ clipId: 'c3', reason: 'before-start' }],
      },
      [...MANY, CLIPS[0], CLIPS[3]],
    ),
  },
};
