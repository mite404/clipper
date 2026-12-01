import type { ChangeEvent, KeyboardEvent, PointerEvent, RefObject } from 'react';
import { AudioToggles, type TrackToggles } from './Timeline';
import { useMeterLevel } from './audio-meter';
import { MeterLeds } from './components';
import {
  GAIN_LIMITS,
  PAN_LIMITS,
  SILENT_DB,
  gainDb,
  type Track,
  type TrackDef,
} from './timeline-model';

type AudioTrack = Extract<TrackDef, { kind: 'audio' }>;

// A pointer's pan this close to centre lands on it: 5% of the range either side.
const PAN_SNAP = 0.1;

// The app's scrub-gesture callbacks a slider shares.
type Scrub = {
  /**
   * A press starts a drag; the app ends it on that pointer's release, even after this unmounts.
   * With `reset` (Alt), the press is one discrete edit instead, refused on a control another
   * pointer holds; either way the pointer's later moves change nothing.
   */
  onScrubStart: (owner: Element, pointerId: number, reset?: () => void) => void;
  /** Runs a slider's change, so the app can tell the drag's own moves from other edits. */
  onScrubMove: (apply: () => void, owner: Element, pointerId: number) => void;
};

// The master fader's wiring, outside undo: no drag to own, so every change and reset applies.
const UNOWNED: Scrub = {
  onScrubStart: (_owner, _pointer, reset) => reset?.(),
  onScrubMove: (apply) => apply(),
};

// A scrub-gesture wiring a slider shares: nothing on a locked lane, so the refusal is at the
// control and no undo step can start; live edits and one committed gesture otherwise. Only a
// pointer's changes are the drag's own: a key marks its slider (`data-keyed`) until the next
// pointer event there, so a keyed change, on the held slider too, is an edit of its own, as is a
// value set by script (untrusted). Each change carries its slider and the pointer that last acted
// on it (`data-pointer`), so the app tells the held pointer's moves from another slider's or
// another pointer's. A pointer's value passes through `snap` first.
function gesture<T extends HTMLInputElement>(
  locked: boolean,
  onValue: (value: number) => void,
  scrub = UNOWNED,
  snap = (value: number) => value,
) {
  if (locked) return { disabled: true };
  return {
    disabled: false,
    onPointerDown: (event: PointerEvent<T>) => {
      delete event.currentTarget.dataset.keyed;
      event.currentTarget.dataset.pointer = String(event.pointerId);
      // Alt+click puts the control back at 0: one edit of its own and no drag.
      const reset = event.altKey ? () => onValue(0) : undefined;
      if (reset) event.preventDefault();
      scrub.onScrubStart(event.currentTarget, event.pointerId, reset);
    },
    onPointerMove: (event: PointerEvent<T>) => {
      delete event.currentTarget.dataset.keyed;
      event.currentTarget.dataset.pointer = String(event.pointerId);
    },
    onKeyDown: (event: KeyboardEvent<T>) => (event.currentTarget.dataset.keyed = ''),
    onChange: (event: ChangeEvent<T>) => {
      const value = Number(event.target.value);
      const { dataset } = event.currentTarget;
      if (!('keyed' in dataset) && event.nativeEvent.isTrusted)
        scrub.onScrubMove(() => onValue(snap(value)), event.currentTarget, Number(dataset.pointer));
      else onValue(value);
    },
  };
}

// The strip's level column: the same twelve LEDs and five-second peak hold as the transport
// meter, vertical, on the track's own tap, so a strip shows what its lane contributes to what is
// heard (mute and solo already silence the tap's source).
function StripMeter({
  analyser,
  live,
  label,
}: {
  analyser: () => AnalyserNode | null | undefined;
  live: boolean;
  label: string;
}) {
  const level = useMeterLevel(analyser, live);
  return (
    <div className="strip-meter" aria-label={`${label} level ${level.db} dB`}>
      <MeterLeds level={level} />
    </div>
  );
}

/** A pan reading as a sound engineer speaks it: centre, or L/R with the percentage off centre. */
function panText(pan: number): string {
  if (pan === 0) return 'C';
  const amount = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `L${amount}` : `R${amount}`;
}

/** A strip's pan slider: centre in the middle, the L/R readout beside it. */
function PanControl({
  label,
  pan,
  disabled,
  onPan,
  scrub,
}: {
  label: string;
  pan: number;
  disabled?: boolean;
  onPan: (pan: number) => void;
  scrub: Scrub;
}) {
  return (
    <label className="strip-pan">
      <input
        aria-label={label}
        type="range"
        min={PAN_LIMITS.min}
        max={PAN_LIMITS.max}
        step={PAN_LIMITS.step}
        value={pan}
        aria-valuetext={panText(pan)}
        {...gesture(disabled === true, onPan, scrub, (value) =>
          Math.abs(value) <= PAN_SNAP ? 0 : value,
        )}
      />
      <output>{panText(pan)}</output>
    </label>
  );
}

/** One fader column: vertical range input with its dB readout, max at the top. */
function Fader({
  label,
  db,
  text,
  disabled,
  onGain,
  scrub,
  min = GAIN_LIMITS.min,
}: {
  label: string;
  db: number;
  /** The dB readout: registry factors land off the grid, so callers pick the precision. */
  text: string;
  disabled?: boolean;
  onGain: (db: number) => void;
  /** Absent on the master fader, which is outside undo. */
  scrub?: Scrub;
  /** The bottom stop: a track fader's sits at -inf, below the master's finite floor. */
  min?: number;
}) {
  return (
    <label className="strip-gain">
      <input
        aria-label={label}
        aria-orientation="vertical"
        type="range"
        min={min}
        max={GAIN_LIMITS.max}
        step={GAIN_LIMITS.step}
        value={db}
        aria-valuetext={text}
        {...gesture(disabled === true, onGain, scrub)}
      />
      <output>{text}</output>
    </label>
  );
}

/**
 * The audio mixer the transport's rightmost button swaps in for the timeline: DAW-style vertical
 * channel strips, left to right in the tracks' top-to-bottom order, with the sequence's master
 * strip pinned at the far right. A track strip carries the layer's name, a pan control, the
 * lane's mute and solo toggles (saving with the project, outside undo, like the lane headers),
 * a level column on the track's pre-pan tap, and a gain fader on the 0.5 dB grid the clip gain
 * uses. Fader and pan drags edit live and commit one undo step on release, through the scrub
 * gesture callbacks. A locked lane's fader and pan are disabled, like the clip gain's drag: the
 * drag rides the scrub gesture, which bypasses the lock change() enforces, so the guard belongs
 * at the control. The master strip's fader is the project recording gain's surface, outside
 * undo like the transport's slider: one value across transport, toolbar and strip.
 * @param onGain Takes each fader position in dB during a drag, and through history otherwise.
 * @param onPan Takes each pan position within PAN_LIMITS during a drag, like onGain.
 */
export function Mixer({
  tracks,
  toggles,
  locked,
  playing,
  meters,
  masterMeter,
  masterGain,
  onToggleTrack,
  onGain,
  onPan,
  onMasterGain,
  ...scrub
}: Scrub & {
  tracks: TrackDef[];
  toggles: TrackToggles;
  locked: Track[];
  playing: boolean;
  meters: RefObject<Map<Track, AnalyserNode>>;
  masterMeter: RefObject<AnalyserNode | null>;
  masterGain: number;
  onToggleTrack: (list: keyof TrackToggles, track: Track) => void;
  onGain: (track: Track, db: number) => void;
  onPan: (track: Track, pan: number) => void;
  onMasterGain: (db: number) => void;
}) {
  const audio = tracks.filter((track): track is AudioTrack => track.kind === 'audio');
  return (
    <div className="mixer" role="region" aria-label="Audio mixer" data-testid="mixer">
      <div className="mixer-strips">
        {audio.map((track) => {
          const db = gainDb(track.gain); // → dB on the fader grid
          const pan = track.pan ?? 0; // → stereo position, centre when unset
          const isLocked = locked.includes(track.id);
          return (
            <div className="strip" key={track.id} data-testid={`mixer-${track.id}`}>
              <span className="strip-name">{track.label}</span>
              <PanControl
                label={`${track.label} pan`}
                pan={pan}
                disabled={isLocked}
                onPan={(value) => onPan(track.id, value)}
                scrub={scrub}
              />
              <div className="strip-toggles">
                <AudioToggles track={track} tracks={toggles} onToggleTrack={onToggleTrack} />
              </div>
              <div className="strip-body">
                <StripMeter
                  label={track.label}
                  live={playing}
                  analyser={() => meters.current.get(track.id)}
                />
                <Fader
                  label={`${track.label} gain`}
                  db={db}
                  text={track.gain === 0 ? '-inf' : `${db.toFixed(1)} dB`}
                  min={SILENT_DB}
                  disabled={isLocked}
                  onGain={(value) => onGain(track.id, value)}
                  scrub={scrub}
                />
              </div>
            </div>
          );
        })}
      </div>
      <div className="strip master" data-testid="mixer-master">
        <span className="strip-name">Master</span>
        <div className="strip-body">
          <StripMeter label="Master" live={playing} analyser={() => masterMeter.current} />
          <Fader
            label="Master fader"
            db={masterGain}
            text={`${masterGain} dB`}
            onGain={onMasterGain}
          />
        </div>
      </div>
    </div>
  );
}
