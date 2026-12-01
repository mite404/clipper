import { useRef, useState } from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Mixer } from './Mixer';
import type { TrackToggles } from './Timeline';
import { DEFAULT_TRACKS, trackGain, type Track, type TrackDef } from './timeline-model';
import './styles.css';

const NAMES = [
  'Voiceover',
  'Music',
  'Đặng Thị Ngọc Hân - 录音_👩🏽‍💻_review_final.wav',
  'Ambient bed',
  'SFX',
  'J',
  'Interview_Left_Channel_Isolation_Take_04_backup',
  'Room tone',
];

function StripDeck({ stress = false, soloed = false }: { stress?: boolean; soloed?: boolean }) {
  const [tracks, setTracks] = useState<TrackDef[]>(() =>
    stress
      ? NAMES.map((label, index) => ({
          id: `a${index}`,
          label,
          kind: 'audio' as const,
          gain: trackGain(((index % 7) - 3) * 4),
          ...(index % 3 === 1 ? { pan: ((index % 5) - 2) / 2 } : {}),
        }))
      : soloed
        ? DEFAULT_TRACKS.map((t) => (t.id === 'music' ? { ...t, gain: 0 } : t))
        : DEFAULT_TRACKS,
  );
  const [toggles, setToggles] = useState<TrackToggles>({
    muted: [],
    solo: soloed ? ['voice'] : [],
    locked: [],
    selected: [],
  });
  const [masterGain, setMasterGain] = useState(0);
  const meters = useRef(new Map<Track, AnalyserNode>());
  const masterMeter = useRef<AnalyserNode | null>(null);
  const audio = tracks.filter((t) => t.kind === 'audio');
  const locked = stress ? audio.slice(0, 2).map((t) => t.id) : [];
  return (
    <main style={{ display: 'flex', flexDirection: 'column', height: 420 }}>
      <p style={{ padding: '8px 23px 0' }}>
        No playback in this story: every meter reads silence (the absent-data state). Drag a fader
        or pan, or toggle mute/solo; locked lanes in the stress deck refuse both.
      </p>
      <Mixer
        tracks={tracks}
        toggles={toggles}
        locked={locked}
        playing={false}
        meters={meters}
        masterMeter={masterMeter}
        masterGain={masterGain}
        onToggleTrack={(list, track) =>
          setToggles((was) => ({
            ...was,
            [list]: was[list].includes(track)
              ? was[list].filter((id) => id !== track)
              : [...was[list], track],
          }))
        }
        onGain={(track, db) =>
          setTracks((was) =>
            was.map((t) =>
              t.id === track && t.kind === 'audio' ? { ...t, gain: trackGain(db) } : t,
            ),
          )
        }
        onPan={(track, pan) =>
          setTracks((was) =>
            was.map((t) => {
              if (t.id !== track || t.kind !== 'audio') return t;
              const { pan: _previous, ...rest } = t;
              return pan === 0 ? rest : { ...rest, pan };
            }),
          )
        }
        onMasterGain={setMasterGain}
        onScrubStart={(_owner, _pointer, reset) => reset?.()}
        onScrubMove={(apply) => apply()}
      />
    </main>
  );
}

const meta = { title: 'UI/Mixer', component: StripDeck } satisfies Meta<typeof StripDeck>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Two tracks in timeline order with the master strip pinned at the far right. */
export const Demo: Story = {};

/** Eight strips with long multilingual names, off-centre pans and two locked lanes. */
export const Stress: Story = { args: { stress: true } };

/** Voiceover soloed: its solo blinks yellow (steady under reduced motion); Music at -inf. */
export const Soloed: Story = { args: { soloed: true } };
