import type { RefObject } from 'react';
import { AudioToggles, type TrackToggles } from './Timeline';
import { useMeterLevel } from './audio-meter';
import { GAIN_LIMITS, PAN_LIMITS, gainDb, type Track, type TrackDef } from './timeline-model';

type AudioTrack = Extract<TrackDef, { kind: 'audio' }>;

// The strip's level column: the same twelve LEDs and five-second peak hold as the transport
// meter, vertical, on the track's own post-pan tap, so a strip shows what its lane contributes
// to what is heard (mute and solo already silence the tap's source).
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
      {Array.from({ length: 12 }, (_, i) => (
        <i
          key={i}
          style={{ opacity: i < level.lit || (level.peak > 0 && i === level.peak - 1) ? 1 : 0.18 }}
        />
      ))}
    </div>
  );
}

/** A pan reading as a sound engineer speaks it: centre, or L/R with the percentage off centre. */
function panText(pan: number): string {
  if (pan === 0) return 'C';
  const amount = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `L${amount}` : `R${amount}`;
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
  const locked = disabled === true;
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
        disabled={locked}
        onPointerDown={locked || !onScrubStart ? undefined : onScrubStart}
        onChange={locked ? undefined : (event) => onGain(Number(event.target.value))}
        onPointerUp={locked || !onScrubEnd ? undefined : () => onScrubEnd(false)}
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
 * a level column on the track's post-pan tap, and a gain fader on the 0.5 dB grid the clip gain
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
      {audio.map((track) => {
        const db = gainDb(track.gain); // → dB on the fader grid
        const pan = track.pan ?? 0; // → stereo position, centre when unset
        const isLocked = locked.includes(track.id);
        return (
          <div className="strip" key={track.id} data-testid={`mixer-${track.id}`}>
            <span className="strip-name">{track.label}</span>
            <label className="strip-pan">
              <input
                aria-label={`${track.label} pan`}
                type="range"
                min={PAN_LIMITS.min}
                max={PAN_LIMITS.max}
                step={PAN_LIMITS.step}
                value={pan}
                aria-valuetext={panText(pan)}
                disabled={isLocked}
                onPointerDown={isLocked ? undefined : onScrubStart}
                onChange={
                  isLocked ? undefined : (event) => onPan(track.id, Number(event.target.value))
                }
                onPointerUp={isLocked ? undefined : () => onScrubEnd(false)}
              />
              <output>{panText(pan)}</output>
            </label>
            <AudioToggles track={track} tracks={toggles} onToggleTrack={onToggleTrack} />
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
