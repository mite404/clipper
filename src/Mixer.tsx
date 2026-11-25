import type { ChangeEvent, RefObject } from 'react';
import { AudioToggles, type TrackToggles } from './Timeline';
import { useMeterLevel } from './audio-meter';
import { MeterLeds } from './components';
import { GAIN_LIMITS, PAN_LIMITS, gainDb, type Track, type TrackDef } from './timeline-model';

type AudioTrack = Extract<TrackDef, { kind: 'audio' }>;

// A scrub-gesture wiring a slider shares: nothing on a locked lane, so the refusal is at the
// control and no undo step can start; live edits and one committed gesture otherwise.
function gesture<T extends HTMLInputElement>(
  locked: boolean,
  onValue: (value: number) => void,
  onScrubStart?: () => void,
  onScrubEnd?: (canceled: boolean) => void,
) {
  if (locked) return { disabled: true };
  return {
    disabled: false,
    onPointerDown: onScrubStart,
    onChange: (event: ChangeEvent<T>) => onValue(Number(event.target.value)),
    onPointerUp: () => onScrubEnd?.(false),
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
  onScrubStart,
  onScrubEnd,
}: {
  label: string;
  pan: number;
  disabled?: boolean;
  onPan: (pan: number) => void;
  onScrubStart: () => void;
  onScrubEnd: (canceled: boolean) => void;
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
        {...gesture(disabled === true, onPan, onScrubStart, onScrubEnd)}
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
  onScrubStart,
  onScrubEnd,
}: {
  label: string;
  db: number;
  /** The dB readout: registry factors land off the grid, so callers pick the precision. */
  text: string;
  disabled?: boolean;
  onGain: (db: number) => void;
  onScrubStart?: () => void;
  onScrubEnd?: (canceled: boolean) => void;
}) {
  return (
    <label className="strip-gain">
      <input
        aria-label={label}
        aria-orientation="vertical"
        type="range"
        min={GAIN_LIMITS.min}
        max={GAIN_LIMITS.max}
        step={GAIN_LIMITS.step}
        value={db}
        aria-valuetext={text}
        {...gesture(disabled === true, onGain, onScrubStart, onScrubEnd)}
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
// Scrolls a mixer control fully into the strips' viewport, moving it no further than needed.
const reveal = (control: Element) =>
  control.scrollIntoView({ block: 'nearest', inline: 'nearest' });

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
  onScrubStart,
  onScrubEnd,
}: {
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
  onScrubStart: () => void;
  onScrubEnd: (canceled: boolean) => void;
}) {
  const audio = tracks.filter((track): track is AudioTrack => track.kind === 'audio');
  return (
    <div className="mixer" role="region" aria-label="Audio mixer" data-testid="mixer">
      {/* Keyboard focus and keyboard adjustment scroll a partly clipped control fully into the
          strips' viewport; the browser's own focus scroll leaves one that already shows a sliver
          where it is. A pointer press never scrolls, so the control stays under the pointer that
          drags it. */}
      <div
        className="mixer-strips"
        onFocus={({ target }) => {
          if (target.matches(':focus-visible')) reveal(target);
        }}
        onKeyDown={({ target }) => reveal(target as Element)}
      >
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
                onScrubStart={onScrubStart}
                onScrubEnd={onScrubEnd}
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
                  text={`${db.toFixed(1)} dB`}
                  disabled={isLocked}
                  onGain={(value) => onGain(track.id, value)}
                  onScrubStart={onScrubStart}
                  onScrubEnd={onScrubEnd}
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
