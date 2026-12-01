/** Reads bytes `start` up to, not including, `end` of a file. */
export type ByteReader = (start: number, end: number) => Promise<Uint8Array>;

/** What `readTimecode` says about a file; never thrown, so any file is a safe input. */
export type TimecodeResult =
  | {
      found: true;
      /** Seconds after midnight that the file's first frame or sample was recorded at. */
      seconds: number;
      /** Frames per second for `tmcd`; null for `bext`, which counts samples. */
      rate: number | null;
      dropFrame: boolean;
      source: 'tmcd' | 'bext';
    }
  | {
      found: false;
      /**
       * `none`: a format we read, with no timecode in it. `unsupported`: a format or timecode
       * variant we do not read (WebM, MP3, MXF, 64-bit or counter tracks). `unreadable`: damaged,
       * truncated, or too large to trust.
       */
      reason: 'none' | 'unsupported' | 'unreadable';
    };

type NoTimecode = Extract<TimecodeResult, { found: false }>;

const DAY = 86_400; // seconds
const MAX_MOOV = 64 * 2 ** 20; // bytes of movie box read whole
const MAX_STEPS = 100_000; // boxes or chunks walked before a file is called unreadable

class Refused extends Error {
  constructor(readonly reason: NoTimecode['reason']) {
    super(reason);
  }
}
const refuse = (reason: NoTimecode['reason']): never => {
  throw new Refused(reason);
};
const NONE: NoTimecode = { found: false, reason: 'none' };

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const ascii = (view: DataView, at: number, length = 4) =>
  String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(at + i)));

// A reader that refuses a range outside the file and bytes that come back short.
function bounded(read: ByteReader, size: number): ByteReader {
  return async (start, end) => {
    if (![start, end].every(Number.isSafeInteger) || start < 0 || end < start || end > size)
      return refuse('unreadable');
    const bytes = await read(start, end);
    return bytes.length === end - start ? bytes : refuse('unreadable');
  };
}

type Box = { type: string; body: number; end: number };

// The box whose header starts at `at` in `view`, which may end no later than `limit`.
function boxAt(view: DataView, at: number, limit: number): Box {
  if (limit - at < 8) return refuse('unreadable');
  let size = view.getUint32(at);
  let head = 8;
  if (size === 1) {
    if (limit - at < 16) return refuse('unreadable');
    const big = view.getBigUint64(at + 8);
    if (big > BigInt(Number.MAX_SAFE_INTEGER)) return refuse('unreadable');
    [size, head] = [Number(big), 16];
  } else if (size === 0) size = limit - at; // → runs to the end of the file or its parent
  if (size < head || at + size > limit) return refuse('unreadable');
  return { type: ascii(view, at + 4), body: at + head, end: at + size };
}

function children(view: DataView, parent: Box): Box[] {
  const boxes: Box[] = [];
  for (let at = parent.body; at < parent.end; at = boxes[boxes.length - 1].end)
    boxes.push(boxAt(view, at, parent.end));
  return boxes;
}

const child = (view: DataView, parent: Box | undefined, type: string): Box | undefined =>
  parent && children(view, parent).find((box) => box.type === type);

const must = (box: Box | undefined): Box => box ?? refuse('unreadable');

// Refuses a box that is shorter than the `bytes` its fields need.
function room(box: Box, bytes: number): Box {
  return box.end - box.body >= bytes ? box : refuse('unreadable');
}

// A media or movie header's time scale, which both versions of the header keep.
function timescale(view: DataView, header: Box): number {
  const version = view.getUint8(room(header, 4).body);
  const at = header.body + (version === 1 ? 20 : 12);
  room(header, at + 4 - header.body);
  const scale = view.getUint32(at);
  return scale > 0 ? scale : refuse('unreadable');
}

// How far the track's edit list moves its media from the movie start: the first media time that
// is used, less any empty edit before it. Seconds; 0 without an edit list.
// ponytail: only the first non-empty edit is read; a track edited into several pieces reads as if
// it were one.
function editShift(view: DataView, trak: Box, mediaScale: number, movieScale: number): number {
  const elst = child(view, child(view, trak, 'edts'), 'elst');
  if (!elst) return 0;
  const wide = view.getUint8(room(elst, 8).body) === 1;
  const [step, count] = [wide ? 20 : 12, view.getUint32(elst.body + 4)];
  let empty = 0;
  for (let i = 0, at = elst.body + 8; i < count && at + step <= elst.end; i++, at += step) {
    const duration = wide ? Number(view.getBigUint64(at)) : view.getUint32(at);
    const start = wide ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
    if (start !== -1) return start / mediaScale - empty / movieScale;
    empty += duration;
  }
  return 0;
}

type Track = {
  flags: number;
  timescale: number;
  frameDuration: number;
  sampleAt: number;
  shift: number;
};

// The `tmcd` track of a movie box read whole, with where its first sample is.
function tmcdTrack(view: DataView, moov: Box): Track | undefined {
  for (const trak of children(view, moov)) {
    const mdia = trak.type === 'trak' ? child(view, trak, 'mdia') : undefined;
    const hdlr = child(view, mdia, 'hdlr');
    if (!mdia || !hdlr || ascii(view, room(hdlr, 12).body + 8) !== 'tmcd') continue;
    const stbl = must(child(view, must(child(view, mdia, 'minf')), 'stbl'));
    const stsd = room(must(child(view, stbl, 'stsd')), 42);
    // Sample entry: its size and type, 6 reserved bytes, a data reference, then these fields.
    if (ascii(view, stsd.body + 12) !== 'tmcd') return refuse('unsupported'); // → `tc64`, 64-bit
    const flags = view.getUint32(stsd.body + 28);
    if (flags & 0x8) return refuse('unsupported'); // → a tape counter, not a time of day
    const mediaScale = timescale(view, must(child(view, mdia, 'mdhd')));
    const movieScale = timescale(view, must(child(view, moov, 'mvhd')));
    return {
      flags,
      timescale: view.getUint32(stsd.body + 32),
      frameDuration: view.getUint32(stsd.body + 36),
      sampleAt: firstChunk(view, stbl),
      shift: editShift(view, trak, mediaScale, movieScale),
    };
  }
  return undefined;
}

// Where the first chunk, so the first sample, of a sample table sits in the file.
function firstChunk(view: DataView, stbl: Box): number {
  const wide = child(view, stbl, 'co64');
  const chunks = wide ?? must(child(view, stbl, 'stco'));
  room(chunks, wide ? 16 : 12);
  if (view.getUint32(chunks.body + 4) < 1) return refuse('unreadable');
  return wide ? Number(view.getBigUint64(chunks.body + 8)) : view.getUint32(chunks.body + 8);
}

// The time of day a `tmcd` sample gives: a frame count at the track's frame duration.
// ponytail: the sample is read as a plain frame number, as ffmpeg writes and reads it, but Apple's
// TN2310 describes the 32-bit sample as packed hours, minutes, seconds and frames. Both agree on
// files ffmpeg made; check one real camera file before trusting a timecode in production.
function tmcdResult(track: Track, sample: number): TimecodeResult {
  const { timescale: scale, frameDuration } = track;
  if (scale <= 0 || frameDuration <= 0) return refuse('unreadable');
  const raw = (sample * frameDuration) / scale;
  if (!(raw >= 0 && raw < DAY)) return refuse('unreadable'); // → negative or past 24 hours
  return {
    found: true,
    seconds: (((raw + track.shift) % DAY) + DAY) % DAY,
    rate: scale / frameDuration,
    dropFrame: (track.flags & 1) !== 0,
    source: 'tmcd',
  };
}

// The top-level movie box's body, walked to by headers alone so a movie after gigabytes of media
// is found without reading them.
async function findMoov(at: ByteReader, size: number): Promise<[number, number] | undefined> {
  let offset = 0;
  for (let step = 0; offset < size; step++) {
    if (step >= MAX_STEPS) return refuse('unreadable');
    const left = size - offset;
    const box = boxAt(viewOf(await at(offset, offset + Math.min(16, left))), 0, left);
    if (box.type === 'moov') return [offset + box.body, offset + box.end];
    offset += box.end;
  }
  return undefined;
}

async function mp4Timecode(at: ByteReader, size: number): Promise<TimecodeResult> {
  const found = await findMoov(at, size);
  if (!found) return NONE;
  const [start, end] = found;
  if (end - start > MAX_MOOV) return refuse('unreadable');
  const view = viewOf(await at(start, end));
  const track = tmcdTrack(view, { type: 'moov', body: 0, end: view.byteLength });
  if (!track) return NONE;
  const sample = viewOf(await at(track.sampleAt, track.sampleAt + 4));
  return tmcdResult(track, sample.getInt32(0));
}

// A Broadcast Wave file's start: its `bext` chunk's TimeReference, the samples since midnight,
// over the sample rate in its `fmt ` chunk, in whichever order they come. Chunks are skipped by
// their sizes, so audio before `bext` is not read.
// ponytail: a TimeReference of 0 is returned as midnight; recorders that leave it unset write 0,
// so a caller that finds two files at exactly 0 should not sync them by it.
async function wavTimecode(at: ByteReader, size: number): Promise<TimecodeResult> {
  const known: { rate?: number; reference?: number } = {};
  let offset = 12;
  for (
    let step = 0;
    offset + 8 <= size && (known.rate === undefined || known.reference === undefined);
    step++
  ) {
    if (step >= MAX_STEPS) return refuse('unreadable');
    const head = viewOf(await at(offset, offset + 8));
    const [id, length, body] = [ascii(head, 0), head.getUint32(4, true), offset + 8];
    if (length === 0xffffffff) break; // → RF64 sizes live in `ds64`, which is not read
    if (body + length > size) return refuse('unreadable');
    Object.assign(known, await wavChunk(at, id, body, length));
    offset = body + length + (length & 1); // → chunks are padded to an even size
  }
  const { rate, reference } = known;
  if (reference === undefined) return NONE;
  if (!rate) return refuse('unreadable');
  return { found: true, seconds: reference / rate, rate: null, dropFrame: false, source: 'bext' };
}

// What one chunk of a WAVE file tells: the sample rate from `fmt `, the TimeReference from `bext`.
async function wavChunk(at: ByteReader, id: string, body: number, length: number) {
  if (id === 'fmt ' && length >= 8)
    return { rate: viewOf(await at(body + 4, body + 8)).getUint32(0, true) };
  if (id === 'bext' && length >= 346) return { reference: await timeReference(at, body) };
  return {};
}

// The 64-bit TimeReference of a `bext` chunk: after 256 + 32 + 32 + 10 + 8 bytes of text.
async function timeReference(at: ByteReader, body: number): Promise<number> {
  const view = viewOf(await at(body + 338, body + 346));
  const value = view.getUint32(0, true) + view.getUint32(4, true) * 2 ** 32;
  return Number.isSafeInteger(value) ? value : refuse('unreadable');
}

const MP4_FIRST = ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'];

/**
 * The timecode embedded in a file: a QuickTime or MP4 `tmcd` track, or a Broadcast Wave `bext`
 * TimeReference. Whatever the file is, damaged, truncated, a format we do not read or a reader
 * that fails, the answer is a value, never a throw, so any imported file may be passed in.
 *
 * Only the headers and one sample are read through `read`, so a large file costs a few small reads.
 * A track's edit list is applied. Drop-frame is reported, and the time is real elapsed seconds:
 * the frame count times the frame duration.
 *
 * @param read reads a byte range of the file
 * @param size the file's length in bytes
 */
export async function readTimecode(read: ByteReader, size: number): Promise<TimecodeResult> {
  try {
    if (!Number.isSafeInteger(size) || size < 12) return refuse('unreadable');
    const at = bounded(read, size);
    const head = viewOf(await at(0, 12));
    if (MP4_FIRST.includes(ascii(head, 4))) return await mp4Timecode(at, size);
    if (['RIFF', 'RF64'].includes(ascii(head, 0)) && ascii(head, 8) === 'WAVE')
      return await wavTimecode(at, size);
    return refuse('unsupported');
  } catch (error) {
    return { found: false, reason: error instanceof Refused ? error.reason : 'unreadable' };
  }
}
