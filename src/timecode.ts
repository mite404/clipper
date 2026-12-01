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
       * variant we do not read (WebM, MP3, MXF, 64-bit or counter tracks, a track of several
       * samples, an edit list that is not one run of media). `unreadable`: damaged, truncated, or
       * too large to trust, or a sample that is not inside the file's own media.
       */
      reason: 'none' | 'unsupported' | 'unreadable';
    };

type NoTimecode = Extract<TimecodeResult, { found: false }>;

const DAY = 86_400; // seconds
const MAX_MOOV = 64 * 2 ** 20; // bytes of movie box read whole
const MAX_STEPS = 100_000; // boxes, chunks and edits visited in all, before a file is unreadable

class Refused extends Error {
  constructor(readonly reason: NoTimecode['reason']) {
    super(reason);
  }
}
const refuse = (reason: NoTimecode['reason']): never => {
  throw new Refused(reason);
};
const NONE: NoTimecode = { found: false, reason: 'none' };

// Every box, chunk and edit visited spends from one budget, whatever level it is at, so a file of
// millions of tiny entries is refused whole, not walked.
type Budget = { left: number };
function spend(budget: Budget): void {
  if (budget.left-- <= 0) refuse('unreadable');
}
// A movie box read whole, and the budget that walks it.
type Walk = { view: DataView; budget: Budget };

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

// The boxes inside `parent`, one at a time, each checked as it is reached.
function* boxes(walk: Walk, parent: Box, from = parent.body): Generator<Box> {
  for (let at = from; at < parent.end;) {
    spend(walk.budget);
    const box = boxAt(walk.view, at, parent.end);
    yield box;
    at = box.end;
  }
}

function child(walk: Walk, parent: Box | undefined, type: string): Box | undefined {
  if (parent) for (const box of boxes(walk, parent)) if (box.type === type) return box;
  return undefined;
}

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

type Edit = { length: number; start: number };

// The entries of an edit list, each checked as it is reached: media time -1 is an empty edit, and
// an entry with media must run at normal speed.
function editList(walk: Walk, elst: Box): Edit[] {
  const { view } = walk;
  const version = view.getUint8(room(elst, 8).body);
  if (version > 1) return refuse('unreadable');
  const [wide, count] = [version === 1, view.getUint32(elst.body + 4)];
  const step = wide ? 20 : 12;
  if (count * step > elst.end - elst.body - 8) return refuse('unreadable');
  return Array.from({ length: count }, (_, i) => {
    spend(walk.budget);
    const at = elst.body + 8 + i * step;
    const length = wide ? Number(view.getBigUint64(at)) : view.getUint32(at);
    const start = wide ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
    if (start < -1) return refuse('unreadable');
    if (start !== -1 && view.getUint32(at + step - 4) !== 0x10000) return refuse('unsupported');
    return { length, start };
  });
}

// The first media time the edits use, and the empty time before it, when they are one run of
// media: no skip, no repeat, no empty edit in or after it.
function onlyRun(edits: Edit[], scales: { media: number; movie: number }) {
  let empty = 0; // movie time units before the media
  let first: number | undefined;
  let next = 0; // media time the run has reached
  for (const { length, start } of edits) {
    if (start === -1 && first === undefined) empty += length;
    else if (start === -1) return refuse('unsupported');
    else if (first !== undefined && Math.abs(start - next) > 1) return refuse('unsupported');
    else first ??= start;
    next = start + (length * scales.media) / scales.movie;
  }
  return first === undefined ? refuse('unsupported') : { first, empty }; // → nothing is presented
}

// How far the track's edit list moves its media from the movie start: the first media time that
// is used, less any empty edit before it. Seconds; 0 without an edit list.
// A track of one sample can present only that sample, so a list is read only if it presents it:
// one run of media at normal speed, from a start inside the sample, after any empty edits. A
// list that presents nothing, skips, repeats or changes speed is refused, not read as if it were
// one run.
function editShift(
  walk: Walk,
  trak: Box,
  scales: { media: number; movie: number },
  sampleLength: number,
): number {
  const elst = child(walk, child(walk, trak, 'edts'), 'elst');
  const edits = elst ? editList(walk, elst) : [];
  if (!edits.length) return 0; // → no list, or one with no entries
  const { first, empty } = onlyRun(edits, scales);
  if (first >= sampleLength) return refuse('unreadable'); // → starts after its only sample ends
  return first / scales.media - empty / scales.movie;
}

type Track = {
  flags: number;
  timescale: number;
  frameDuration: number;
  sampleAt: number;
  shift: number;
};

// Refuses a sample table of anything but one sample of four bytes.
// ponytail: a timecode track of several samples, for a break in the code, is refused as
// unsupported; reading it means mapping the edit list over sample durations.
function checkSizes(walk: Walk, stbl: Box): void {
  const { view } = walk;
  const stsz = room(must(child(walk, stbl, 'stsz')), 12);
  const count = view.getUint32(stsz.body + 8);
  if (count > 1) return refuse('unsupported');
  const size = view.getUint32(stsz.body + 4) || view.getUint32(room(stsz, 16).body + 12);
  if (count !== 1 || size !== 4) return refuse('unreadable');
}

// How long the one sample lasts in media time units: time-to-sample with one entry of one sample.
function sampleLength(walk: Walk, stbl: Box): number {
  const stts = room(must(child(walk, stbl, 'stts')), 16);
  const [entries, samples, length] = [4, 8, 12].map((at) => walk.view.getUint32(stts.body + at));
  return entries === 1 && samples === 1 && length > 0 ? length : refuse('unreadable');
}

// Where the one chunk, so the one sample, sits in the file.
function chunkAt(walk: Walk, stbl: Box): number {
  const wide = child(walk, stbl, 'co64');
  const chunks = wide ?? must(child(walk, stbl, 'stco'));
  room(chunks, wide ? 16 : 12);
  if (walk.view.getUint32(chunks.body + 4) !== 1) return refuse('unreadable');
  return wide
    ? Number(walk.view.getBigUint64(chunks.body + 8))
    : walk.view.getUint32(chunks.body + 8);
}

// The sample entry of the track's sample table, which must be the only one: its size and type, 6
// reserved bytes, a data reference index, then these fields.
function tmcdEntry(walk: Walk, stbl: Box) {
  const { view } = walk;
  const stsd = room(must(child(walk, stbl, 'stsd')), 8);
  const count = view.getUint32(stsd.body + 4);
  if (count === 0) return refuse('unreadable');
  const entry = room(boxAt(view, stsd.body + 8, stsd.end), 26);
  if (entry.type !== 'tmcd') return refuse('unsupported'); // → `tc64`, 64-bit
  if (count > 1) return refuse('unsupported'); // → which entry the samples use is not read
  const flags = view.getUint32(entry.body + 12);
  if (flags & 0x8) return refuse('unsupported'); // → a tape counter, not a time of day
  return {
    flags,
    dataRef: view.getUint16(entry.body + 6),
    timescale: view.getUint32(entry.body + 16),
    frameDuration: view.getUint32(entry.body + 20),
  };
}

// Refuses a chunk map of anything but one chunk of one sample, which uses sample entry 1.
function checkChunkMap(walk: Walk, stbl: Box): void {
  const stsc = room(must(child(walk, stbl, 'stsc')), 8);
  const [count, first, per, entry] = [4, 8, 12, 16].map((at) =>
    walk.view.getUint32(room(stsc, at === 4 ? 8 : 20).body + at),
  );
  if (count !== 1 || first !== 1 || per !== 1 || entry !== 1) return refuse('unreadable');
}

// Refuses a data reference that is not an entry of the track's `dref`, or is not this file.
function checkLocal(walk: Walk, minf: Box, index: number): void {
  const dref = room(must(child(walk, child(walk, minf, 'dinf'), 'dref')), 8);
  const count = walk.view.getUint32(dref.body + 4);
  if (index > count) return refuse('unreadable');
  let n = 0;
  for (const entry of boxes(walk, dref, dref.body + 8))
    if (++n === index)
      return walk.view.getUint32(room(entry, 4).body) & 1 ? undefined : refuse('unsupported'); // → a file elsewhere
  return refuse('unreadable'); // → fewer entries than it counts
}

// The `tmcd` track of a movie box read whole, with where its one sample is.
function tmcdTrack(walk: Walk, moov: Box): Track | undefined {
  const { view } = walk;
  for (const trak of boxes(walk, moov)) {
    const mdia = trak.type === 'trak' ? child(walk, trak, 'mdia') : undefined;
    const hdlr = child(walk, mdia, 'hdlr');
    if (!mdia || !hdlr || ascii(view, room(hdlr, 12).body + 8) !== 'tmcd') continue;
    const minf = must(child(walk, mdia, 'minf'));
    const stbl = must(child(walk, minf, 'stbl'));
    const entry = tmcdEntry(walk, stbl);
    const media = timescale(view, must(child(walk, mdia, 'mdhd')));
    const movie = timescale(view, must(child(walk, moov, 'mvhd')));
    checkChunkMap(walk, stbl);
    checkLocal(walk, minf, entry.dataRef);
    checkSizes(walk, stbl);
    const length = sampleLength(walk, stbl);
    return {
      flags: entry.flags,
      timescale: entry.timescale,
      frameDuration: entry.frameDuration,
      sampleAt: chunkAt(walk, stbl),
      shift: editShift(walk, trak, { media, movie }, length),
    };
  }
  return undefined;
}

// Frames in a day of labels at `rate`: 24 hours of the nominal count, less what drop frame skips
// (2 frames a minute at 30, 4 at 60, except every tenth minute).
function labelsPerDay(rate: number, drop: boolean): number {
  const nominal = Math.round(rate);
  const skipped = drop && nominal % 30 === 0 ? (1296 * nominal) / 15 : 0;
  return DAY * nominal - skipped;
}

// The time of day a `tmcd` sample gives: a frame count at the track's frame duration.
// The label must lie inside the day, counted in nominal frames, so 23:59:59:29 at 29.97 is read
// though its elapsed time passes 24 hours; the elapsed time then wraps to the next day.
// ponytail: the sample is read as a signed big-endian frame number, as Apple's TN2310 specifies
// and ffmpeg writes and reads it; it is not packed hours, minutes, seconds and frames. Check one
// real camera file before trusting a timecode in production, and do not guess a packed form
// without a flag that tells the two apart.
function tmcdResult(track: Track, sample: number): TimecodeResult {
  const { timescale: scale, frameDuration } = track;
  if (scale <= 0 || frameDuration <= 0) return refuse('unreadable');
  const drop = (track.flags & 1) !== 0;
  if (!(sample >= 0 && sample < labelsPerDay(scale / frameDuration, drop)))
    return refuse('unreadable'); // → negative, or past the last label of the day
  const elapsed = (sample * frameDuration) / scale;
  return {
    found: true,
    seconds: (((elapsed + track.shift) % DAY) + DAY) % DAY,
    rate: scale / frameDuration,
    dropFrame: drop,
    source: 'tmcd',
  };
}

// Whether the sample's four bytes lie inside a media box.
const holds = (track: Track, [start, end]: [number, number]) =>
  track.sampleAt >= start && track.sampleAt + 4 <= end;

// The top-level boxes, by their headers alone, so a movie after gigabytes of media is found
// without reading them. Offsets are in the file.
async function* topLevel(at: ByteReader, size: number, budget: Budget): AsyncGenerator<Box> {
  for (let offset = 0; offset < size;) {
    spend(budget);
    const left = size - offset;
    const box = boxAt(viewOf(await at(offset, offset + Math.min(16, left))), 0, left);
    yield { type: box.type, body: offset + box.body, end: offset + box.end };
    offset += box.end;
  }
}

// The timecode track of a movie box, read whole; the file has none when it has no such track.
async function movieTrack(at: ByteReader, { body, end }: Box, budget: Budget): Promise<Track> {
  if (end - body > MAX_MOOV) return refuse('unreadable');
  const view = viewOf(await at(body, end));
  const track = tmcdTrack({ view, budget }, { type: 'moov', body: 0, end: view.byteLength });
  return track ?? refuse('none');
}

// The timecode of a QuickTime or MP4 file: its one `tmcd` sample, which must sit whole inside a
// media box of this file, however the movie and the media are ordered. The media boxes before the
// movie are checked once, when the movie is found; each one after it, as it is reached.
async function mp4Timecode(at: ByteReader, size: number, budget: Budget): Promise<TimecodeResult> {
  const media: [number, number][] = []; // → media boxes before the movie
  let track: Track | undefined;
  let held = false;
  for await (const box of topLevel(at, size, budget)) {
    if (box.type === 'moov' && !track) {
      track = await movieTrack(at, box, budget);
      held = media.some((range) => holds(track!, range));
    } else if (box.type === 'mdat') {
      if (track) held = holds(track, [box.body, box.end]);
      else media.push([box.body, box.end]);
    }
    if (held) break;
  }
  if (!track) return NONE;
  if (!held) return refuse('unreadable');
  const sample = viewOf(await at(track.sampleAt, track.sampleAt + 4));
  return tmcdResult(track, sample.getInt32(0));
}

// A Broadcast Wave file's start: its `bext` chunk's TimeReference, the samples since midnight,
// over the sample rate in its `fmt ` chunk, in whichever order they come. Chunks are skipped by
// their sizes, so audio before `bext` is not read.
// ponytail: a TimeReference of 0 is returned as midnight; recorders that leave it unset write 0,
// so a caller that finds two files at exactly 0 should not sync them by it.
async function wavTimecode(
  at: ByteReader,
  size: number,
  budget: Budget,
  rf64: boolean,
): Promise<TimecodeResult> {
  const end = await containerEnd(at, size, rf64);
  const known: { rate?: number; reference?: number } = {};
  let offset = 12;
  while (offset + 8 <= end && (known.rate === undefined || known.reference === undefined)) {
    spend(budget);
    const head = viewOf(await at(offset, offset + 8));
    const [id, length, body] = [ascii(head, 0), head.getUint32(4, true), offset + 8];
    if (length === 0xffffffff) break; // → an unsized data chunk, whose size `ds64` holds
    if (body + length > end) return refuse('unreadable');
    Object.assign(known, await wavChunk(at, id, body, length));
    offset = body + length + (length & 1); // → chunks are padded to an even size
  }
  const { rate, reference } = known;
  if (reference === undefined) return NONE;
  if (!rate) return refuse('unreadable');
  return { found: true, seconds: reference / rate, rate: null, dropFrame: false, source: 'bext' };
}

// Where the WAVE container ends: the size its header declares, or for RF64 the one in its `ds64`
// chunk, which must come first. A file shorter than that, copied in part, ends where it does.
async function containerEnd(at: ByteReader, size: number, rf64: boolean): Promise<number> {
  let declared = viewOf(await at(4, 8)).getUint32(0, true);
  if (rf64) {
    const ds64 = viewOf(await at(12, 20));
    if (ascii(ds64, 0) !== 'ds64' || ds64.getUint32(4, true) < 8) return refuse('unreadable');
    const wide = viewOf(await at(20, 28));
    declared = wide.getUint32(0, true) + wide.getUint32(4, true) * 2 ** 32;
  }
  // → a container too small for its WAVE tag, or too large to count
  if (declared < 4 || !Number.isSafeInteger(declared)) return refuse('unreadable');
  return Math.min(size, 8 + declared);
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
 * The `tmcd` sample must be four bytes, alone in its track, and inside one of the file's own media
 * boxes; a track's edit list is applied only when it presents that sample as one run. Drop-frame
 * is reported, and the time is real elapsed seconds, the frame count times the frame duration,
 * wrapped into one day. The label itself must lie inside the day. Every box, chunk and edit
 * visited spends from one budget, so a file made of millions of them is unreadable.
 *
 * @param read reads a byte range of the file
 * @param size the file's length in bytes
 */
export async function readTimecode(read: ByteReader, size: number): Promise<TimecodeResult> {
  try {
    if (!Number.isSafeInteger(size) || size < 12) return refuse('unreadable');
    const at = bounded(read, size);
    const budget: Budget = { left: MAX_STEPS };
    const head = viewOf(await at(0, 12));
    if (MP4_FIRST.includes(ascii(head, 4))) return await mp4Timecode(at, size, budget);
    if (['RIFF', 'RF64'].includes(ascii(head, 0)) && ascii(head, 8) === 'WAVE')
      return await wavTimecode(at, size, budget, ascii(head, 0) === 'RF64');
    return refuse('unsupported');
  } catch (error) {
    return { found: false, reason: error instanceof Refused ? error.reason : 'unreadable' };
  }
}
