import { useId, useRef, useState } from 'react';
import { Choice, InfoNote } from './components';
import type { Asset } from './media';
import { covers, FPS, type Clip } from './timeline-model';
import {
  DEFAULT_CURSOR_SETTINGS,
  parseCursor,
  validateCursorImages,
  type CursorSettings,
  type CursorTrack,
} from './cursor';

type ImportState = { kind: 'idle' } | { kind: 'reading' } | { kind: 'error'; message: string };

const ANIMATION_STYLES = ['smooth', 'medium', 'rapid', 'none'] as const;

const BEHAVIOR_FLAGS = [
  ['hideIdle', 'Hide when idle (1 s)'],
  ['removeShakes', 'Remove small shakes'],
  ['stabilizeShapes', 'Stabilize recorded shapes'],
  ['rotate', 'Rotate with movement'],
] as const;

function countLabel(count: number, singular: string): string {
  return `${count.toLocaleString()} ${singular}${count === 1 ? '' : 's'}`;
}

function CursorHiddenRanges({
  settings,
  onChange,
}: {
  settings: CursorSettings;
  onChange: (settings: CursorSettings) => void;
}) {
  const ranges = settings.hiddenRanges ?? [];
  const end = useRef<HTMLInputElement>(null);
  return (
    <section aria-label="Hidden cursor ranges">
      <p className="cursor-note">
        Hide sections by source video time, in seconds. Start is included; end is excluded. Applies
        to every use of this source, regardless of cursor offset.
      </p>
      {ranges.length === 0 && <p className="cursor-note">No hidden ranges.</p>}
      {ranges.map((range, index) => (
        <div className="cursor-appearance" key={`${range.startMs}-${range.endMs}-${index}`}>
          <span>
            {range.startMs / 1000} to {range.endMs / 1000} s
          </span>
          <button
            type="button"
            className="text-button"
            aria-label={`Remove hidden range ${index + 1}`}
            onClick={() =>
              onChange({ ...settings, hiddenRanges: ranges.filter((_, i) => i !== index) })
            }
          >
            Remove
          </button>
        </div>
      ))}
      <form
        className="cursor-appearance"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const startMs = Number(data.get('start')) * 1000;
          const endMs = Number(data.get('end')) * 1000;
          if (endMs <= startMs) {
            end.current?.setCustomValidity('End must be after start.');
            end.current?.reportValidity();
            return;
          }
          onChange({ ...settings, hiddenRanges: [...ranges, { startMs, endMs }] });
          event.currentTarget.reset();
        }}
        onInput={() => end.current?.setCustomValidity('')}
      >
        <label>
          From (s)
          <input
            type="number"
            name="start"
            aria-label="Hide cursor from (source seconds)"
            min="0"
            max={Number.MAX_SAFE_INTEGER / 1000}
            step="any"
            required
          />
        </label>
        <label>
          Until (s)
          <input
            ref={end}
            type="number"
            name="end"
            aria-label="Hide cursor until (source seconds)"
            min="0"
            max={Number.MAX_SAFE_INTEGER / 1000}
            step="any"
            required
          />
        </label>
        <button type="submit" className="text-button">
          Add hidden range
        </button>
      </form>
    </section>
  );
}

type Fields = { settings: CursorSettings; update: (next: CursorSettings) => void };

function CursorBasics({ settings, update }: Fields) {
  // An external label, so a caption press still opens the choice while the info button keeps its
  // own press.
  const animationId = useId();
  return (
    <>
      <div className="cursor-field">
        <label className="cursor-caption" htmlFor={animationId}>
          Animation
          <InfoNote label="About cursor animation">
            {settings.mode === 'raw'
              ? 'Raw interpolates recorded positions and bypasses animation styles.'
              : 'None steps at recorded sample times. Raw motion still interpolates between them.'}
          </InfoNote>
        </label>
        <Choice
          id={animationId}
          label="Cursor animation style"
          value={settings.animationStyle ?? 'smooth'}
          disabled={settings.mode === 'raw'}
          options={ANIMATION_STYLES.map((style) => ({
            value: style,
            label: style[0].toUpperCase() + style.slice(1),
          }))}
          onChange={(animationStyle) => update({ ...settings, animationStyle })}
        />
      </div>
      <label>
        Style
        <Choice
          label="Cursor style"
          value={settings.style ?? 'recorded'}
          options={[
            { value: 'recorded', label: 'Recorded shapes' },
            { value: 'default', label: 'First embedded shape' },
            { value: 'touch', label: 'Touch' },
          ]}
          onChange={(style) => update({ ...settings, style })}
        />
      </label>
      <label>
        Size
        <input
          type="number"
          aria-label="Cursor size"
          min="0.25"
          max="4"
          step="0.25"
          defaultValue={settings.size}
          onChange={(event) => {
            const size = event.currentTarget.valueAsNumber;
            if (Number.isFinite(size) && size >= 0.25 && size <= 4) update({ ...settings, size });
          }}
          onBlur={(event) => {
            event.currentTarget.value = String(settings.size);
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={settings.hidden}
          onChange={(event) => update({ ...settings, hidden: event.currentTarget.checked })}
        />
        Hide cursor
      </label>
    </>
  );
}

function CursorBehavior({ settings, update }: Fields) {
  const endingId = useId();
  return (
    <>
      <label>
        Movement
        <Choice
          label="Cursor motion"
          value={settings.mode}
          options={[
            { value: 'smooth', label: 'Smooth' },
            { value: 'raw', label: 'Raw' },
          ]}
          onChange={(mode) => update({ ...settings, mode })}
        />
      </label>
      {BEHAVIOR_FLAGS.map(([key, label]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={Boolean(settings[key])}
            onChange={(event) => update({ ...settings, [key]: event.currentTarget.checked })}
          />
          {label}
        </label>
      ))}
      <p className="cursor-note">
        Reduce small movements and brief shape changes. Clicks stay exact.
      </p>
      <div className="cursor-field">
        <label className="cursor-caption" htmlFor={endingId}>
          Per-clip ending
          <InfoNote label="About cursor ending">
            Ending effects use the last 0.5 s of each trimmed clip, or half of shorter clips.
          </InfoNote>
        </label>
        <Choice
          id={endingId}
          label="Cursor ending"
          value={settings.ending ?? 'none'}
          options={[
            { value: 'none', label: 'Recorded ending' },
            { value: 'stop', label: 'Stop early' },
            { value: 'loop', label: 'Return to start' },
          ]}
          onChange={(value) =>
            update({ ...settings, ending: value === 'none' ? undefined : value })
          }
        />
      </div>
    </>
  );
}

function CursorAppearance({
  cursor,
  onChange,
}: {
  cursor?: CursorTrack;
  onChange: (cursor: CursorTrack) => void;
}) {
  if (!cursor)
    return (
      <p className="cursor-note">
        Attach cursor data to edit this recording's cursor. Video pixels are unchanged.
      </p>
    );
  const settings = cursor.settings ?? DEFAULT_CURSOR_SETTINGS;
  const update = (next: CursorSettings) => onChange({ ...cursor, settings: next });
  return (
    <>
      <fieldset className="cursor-group" aria-label="Appearance & behavior">
        <CursorBasics settings={settings} update={update} />
        <CursorBehavior settings={settings} update={update} />
      </fieldset>
      <CursorHiddenRanges settings={settings} onChange={update} />
    </>
  );
}

function CursorDetails({
  cursor,
  onChange,
}: {
  cursor?: CursorTrack;
  onChange: (cursor: CursorTrack | undefined) => void;
}) {
  return (
    <>
      <span data-testid="cursor-status" aria-live="polite" aria-atomic="true">
        {cursor
          ? `${countLabel(cursor.recording.samples.length, 'sample')} · ${countLabel(cursor.recording.assets.length, 'cursor asset')}`
          : 'No cursor sidecar'}
      </span>
      {cursor && (
        <>
          <label className="cursor-offset">
            Offset (ms)
            <input
              type="number"
              aria-label="Cursor time offset (ms)"
              defaultValue={cursor.offsetMs}
              title="Positive delays the cursor. Negative advances it. Source time stays unchanged."
              onChange={(event) => {
                const offsetMs = event.currentTarget.valueAsNumber;
                if (Number.isFinite(offsetMs) && Math.abs(offsetMs) <= Number.MAX_SAFE_INTEGER)
                  onChange({ ...cursor, offsetMs });
              }}
              onBlur={(event) => {
                event.currentTarget.value = String(cursor.offsetMs);
              }}
            />
          </label>
          <button className="text-button" onClick={() => onChange(undefined)}>
            Remove cursor sidecar
          </button>
        </>
      )}
    </>
  );
}

/**
 * The one screen clip a composition drop lands on: the clips on the screen tracks under the
 * pointer that show at `frame`. Nothing when none or several show there.
 */
export function showingClip(clips: Clip[], tracks: (string | undefined)[], frame: number) {
  const showing = clips.filter((c) => tracks.includes(c.track) && covers(c, frame));
  return showing.length === 1 ? showing[0] : undefined;
}

/**
 * The one file a drop or picker offers as a sidecar.
 * @throws when there is not exactly one file, or it is not named or typed as JSON
 */
export function pickSidecar(files: File[]): File {
  const [file] = files;
  if (files.length !== 1) throw new Error('Drop one cursor sidecar at a time.');
  if (!/\.json$/i.test(file.name) && file.type !== 'application/json')
    throw new Error(`${file.name} is not a JSON cursor sidecar.`);
  return file;
}

/** How far a sidecar's length may differ from its recording's, in percent of the recording. */
export const CURSOR_LENGTH_TOLERANCE_PERCENT = 10;

// Seconds as m:ss, the way a person reads a recording's length.
const minutes = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/**
 * Refuses cursor data whose last sample lands too far from the recording's length. The sidecar has
 * no wall-clock start, so length is the only check it allows.
 * @throws when the last sample and the recording differ by more than CURSOR_LENGTH_TOLERANCE
 */
export function checkCursorLength(samples: { timeMs: number }[], recordingFrames: number) {
  const cursorMs = samples.at(-1)?.timeMs ?? 0;
  // Both lengths in ms × FPS, so frame counts stay whole and exactly 10% off is still accepted.
  const off = Math.abs(cursorMs * FPS - recordingFrames * 1000) * 100;
  if (off > recordingFrames * 1000 * CURSOR_LENGTH_TOLERANCE_PERCENT)
    throw new Error(
      `This cursor file is ${minutes(cursorMs / 1000)} long but the recording is ` +
        `${minutes(recordingFrames / FPS)}. ` +
        "It's probably from a different recording.",
    );
}

/**
 * Reads an OpenScreen sidecar for a recording `recordingFrames` long into a fresh track: offset 0,
 * default settings.
 * @throws when the file is too large, is not JSON, is not a supported recording, its length does
 * not match the recording's, or a cursor image does not decode
 */
export async function readSidecar(file: File, recordingFrames: number): Promise<CursorTrack> {
  if (file.size > 64 * 1024 * 1024) throw new Error('Sidecars must be smaller than 64 MB.');
  const recording = parseCursor(JSON.parse(await file.text()));
  checkCursorLength(recording.samples, recordingFrames);
  await validateCursorImages({ recording });
  return { recording, offsetMs: 0 };
}

/**
 * Recording-wide cursor settings for the inspected video source, shared with Storybook.
 * @param onAttach reads and attaches a picked sidecar, throwing why it could not
 */
export function CursorControls({
  asset,
  onChange,
  onAttach = async (file) => onChange(await readSidecar(file, asset?.duration ?? 0)),
}: {
  asset?: Asset;
  onChange: (cursor: CursorTrack | undefined) => void;
  onAttach?: (file: File) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<ImportState>({ kind: 'idle' });
  if (asset?.kind !== 'video') return null;
  const cursor = asset.cursor;
  const attach = async (file: File) => {
    setState({ kind: 'reading' });
    try {
      await onAttach(file);
      setState({ kind: 'idle' });
    } catch (error) {
      setState({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Invalid sidecar.',
      });
    }
  };
  return (
    <section className="cursor-controls" aria-label="Source cursor data">
      <div className="cursor-summary">
        <strong title={asset.name}>Cursor · {asset.name}</strong>
      </div>
      <CursorAppearance cursor={cursor} onChange={onChange} />
      <details className="cursor-behavior" open={!cursor}>
        <summary>Source data</summary>
        <CursorDetails key={state.kind} cursor={cursor} onChange={onChange} />
        <button
          className="text-button"
          disabled={state.kind === 'reading'}
          aria-busy={state.kind === 'reading'}
          onClick={() => input.current?.click()}
        >
          Attach sidecar
        </button>
        <input
          ref={input}
          type="file"
          hidden
          accept=".json,application/json"
          aria-label="Attach cursor sidecar"
          disabled={state.kind === 'reading'}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void attach(file);
          }}
        />
        <p className="cursor-note">
          OpenScreen v2 · Full-display capture · Local only. Attaching replaces this recording's
          cursor data, for all its uses, and resets its offset and settings.
        </p>
      </details>
      {state.kind === 'error' && (
        <p role="alert" className="cursor-error">
          Could not attach cursor. {state.message}
        </p>
      )}
    </section>
  );
}
