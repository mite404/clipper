import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  MkvOutputFormat,
  MovOutputFormat,
  Mp4OutputFormat,
  MpegTsOutputFormat,
  OggOutputFormat,
  Output,
  WebMOutputFormat,
  type InputTrack,
} from 'mediabunny';

// One stream of a muxed source saved as its own file: its encoded packets copied, never re-encoded,
// into the source's own container family, with its start time kept. Clipper does not know which
// stream is a microphone or a screen, so a stream is named by kind and number, plus the name the
// file itself gives the track.

/** A stream of a source file, as the media pool lists it. */
export type SourceStream = { kind: 'video' | 'audio'; number: number; label: string };

// Container families that hold any one stream of their own sources, by input MIME type.
const FAMILIES: Record<string, { video: string; audio: string; output: () => Output['format'] }> = {
  'video/mp4': { video: 'mp4', audio: 'm4a', output: () => new Mp4OutputFormat() },
  'video/quicktime': { video: 'mov', audio: 'mov', output: () => new MovOutputFormat() },
  'video/webm': { video: 'webm', audio: 'webm', output: () => new WebMOutputFormat() },
  'video/x-matroska': { video: 'mkv', audio: 'mkv', output: () => new MkvOutputFormat() },
  'video/MP2T': { video: 'ts', audio: 'ts', output: () => new MpegTsOutputFormat() },
  'application/ogg': { video: 'ogg', audio: 'ogg', output: () => new OggOutputFormat() },
};

const capitalized = (kind: string) => kind[0].toUpperCase() + kind.slice(1);
// A track name as part of a file name: no path separators or characters file systems refuse.
// oxlint-disable-next-line no-control-regex -- control characters are exactly what is removed
const safe = (name: string) => name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-');

/** A stream's label: its kind, its number when the file has more than one of that kind or it is
 * audio, and the file's own name for the track when it has one. */
export function streamLabel(
  kind: SourceStream['kind'],
  number: number,
  count: number,
  name: string | null,
): string {
  const base = kind === 'audio' || count > 1 ? `${capitalized(kind)} ${number}` : capitalized(kind);
  const own = name ? safe(name) : '';
  return own ? `${base} · ${own}` : base;
}

/** The download name of one stream of `source`, in the container family `mime` names. */
export function streamFileName(
  source: string,
  kind: SourceStream['kind'],
  label: string,
  mime: string,
): string {
  const base = source.replace(/\.[^.]*$/, '');
  return `${base} (${label[0].toLowerCase()}${label.slice(1)}).${FAMILIES[mime][kind]}`;
}

const open = (file: Blob) => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

/** The streams `file` holds when it holds more than one; empty otherwise, as a one-stream file
 * already is its own stream. */
export async function listStreams(file: Blob): Promise<SourceStream[]> {
  const input = open(file);
  try {
    const tracks = (await input.getTracks()).filter(
      (track): track is InputTrack & { type: SourceStream['kind'] } =>
        track.type === 'video' || track.type === 'audio',
    );
    if (tracks.length < 2) return [];
    const count = (kind: string) => tracks.filter((track) => track.type === kind).length;
    return tracks.map((track) => ({
      kind: track.type,
      number: track.number,
      label: streamLabel(track.type, track.number, count(track.type), track.name),
    }));
  } finally {
    input.dispose();
  }
}

/**
 * One stream of `file` as its own file, named for `sourceName`.
 * @throws when the stream cannot be copied into the source's container family; it is never
 * re-encoded instead.
 */
export async function extractStream(
  file: Blob,
  sourceName: string,
  stream: SourceStream,
): Promise<File> {
  const input = open(file);
  try {
    const format = await input.getFormat();
    const mime = format.mimeType;
    if (!FAMILIES[mime])
      throw new Error(
        `${stream.label} cannot be saved on its own: Clipper cannot write ${format.name} files.`,
      );
    const target = new BufferTarget();
    const keep = (track: InputTrack) =>
      track.type === stream.kind && track.number === stream.number ? {} : { discard: true };
    const conversion = await Conversion.init({
      input,
      output: new Output({ format: FAMILIES[mime].output(), target }),
      video: keep,
      audio: keep,
      // Keep the source's timeline: by default the output starts at the kept stream's first
      // packet, which would move a stream that starts late out of sync with the others.
      trim: { start: 0 },
      // Copy or nothing: without this, a browser that can decode the codec quietly re-encodes a
      // stream that starts before 0 (Opus pre-skip). Packets just before 0 are kept, unshifted.
      copy: { mode: 'forced' },
      showWarnings: false,
    });
    const lost = conversion.discardedTracks.find(({ reason }) => reason !== 'discarded_by_user');
    if (!conversion.isValid || lost)
      throw new Error(
        `${stream.label} cannot be saved on its own without re-encoding (${lost?.reason ?? 'no copyable stream'}).`,
      );
    await conversion.execute();
    return new File([target.buffer!], streamFileName(sourceName, stream.kind, stream.label, mime));
  } finally {
    input.dispose();
  }
}
