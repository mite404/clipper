import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readTimecode, type ByteReader, type TimecodeResult } from './timecode';

type Part = Uint8Array | number[] | string;
const cat = (...parts: Part[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'string' ? Array.from(part, (c) => c.charCodeAt(0)) : Array.from(part),
    ),
  );
const num = (value: number | bigint, bytes: number, little = false) => {
  const out = Array.from({ length: bytes }, (_, i) =>
    Number((BigInt(value) >> BigInt(8 * (little ? i : bytes - 1 - i))) & 0xffn),
  );
  return out;
};
const [u16, u32, u64] = [
  (v: number) => num(v, 2),
  (v: number) => num(v, 4),
  (v: number | bigint) => num(v, 8),
];
const u32le = (v: number) => num(v, 4, true);
const zeros = (n: number) => new Array<number>(n).fill(0);
const box = (type: string, ...payload: Part[]) => {
  const body = cat(...payload);
  return cat(u32(8 + body.length), type, body);
};
const box64 = (type: string, ...payload: Part[]) => {
  const body = cat(...payload);
  return cat(u32(1), type, u64(16 + body.length), body);
};

const ascii4 = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

const readerOf =
  (data: Uint8Array): ByteReader =>
  async (start, end) =>
    data.slice(start, end);
const timecodeOf = (data: Uint8Array) => readTimecode(readerOf(data), data.length);
const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));

type TrackOptions = {
  sampleAt: number;
  timescale?: number;
  frameDuration?: number;
  flags?: number;
  entry?: string;
  handler?: string;
  mediaScale?: number;
  edits?: [duration: number, mediaTime: number][];
  wideEdits?: boolean;
  co64?: boolean;
  wideHeaders?: boolean; // → version 1 media and movie headers, with 64-bit times
  sampleCount?: number; // → samples in the track, 1 unless said otherwise
  sampleSize?: number; // → bytes in each, 4
  sampleDuration?: number; // → media time units one lasts, 3000
  chunks?: number; // → chunk offsets listed, 1
  editRate?: number; // → every edit's media rate, 16.16 fixed point: 1.0
  emptyRate?: number; // → the rate an empty edit carries, which nothing reads: editRate
  padding?: number; // → empty boxes in the movie box, before the track
  trailing?: number; // → empty boxes in the movie box, after the track
  innerPadding?: number; // → empty boxes in the media information box, before its sample table
  tableSize?: number; // → the one size a sizes table lists, when the sample size is 0: 4
  elstCount?: number; // → the entry count the edit list declares, however many it holds
  elstTail?: number; // → bytes the edit list holds after its entries
  stsc?: [first: number, perChunk: number, entry: number][]; // → chunk map, one chunk of one: [[1, 1, 1]]
  entries?: number; // → sample entries in the table, 1
  dataRef?: number; // → the data reference the sample entry names, 1
  refs?: number[] | null; // → the flags of each data reference, 1 for in this file: [1]; null for no dinf
};

// `count` empty 8-byte boxes, built without spreading them into a call.
const frees = (count: number) => {
  const out = new Uint8Array(8 * count);
  for (let i = 0; i < count; i++) out.set(box('free'), 8 * i);
  return out;
};

// The sample table of the track: its entry, durations, sizes and where the chunks are.
function sampleTable(track: TrackOptions) {
  const { timescale = 30, frameDuration = 1, flags = 0, entry = 'tmcd' } = track;
  const { entries = 1, dataRef = 1 } = track;
  const entryFields = [
    zeros(6),
    u16(dataRef),
    u32(0),
    u32(flags),
    u32(timescale),
    u32(frameDuration),
  ];
  const sampleEntry = box(entry, ...entryFields, [30, 0]);
  const stsd = box(
    'stsd',
    u32(0),
    u32(entries),
    ...Array.from({ length: entries }, () => sampleEntry),
  );
  const chunkMap = track.stsc ?? [[1, 1, 1]];
  const stsc = box(
    'stsc',
    u32(0),
    u32(chunkMap.length),
    ...chunkMap.map((m) => cat(...m.map(u32))),
  );
  const { sampleCount = 1, sampleSize = 4, sampleDuration = 3000, chunks = 1 } = track;
  const offsets = Array.from({ length: chunks }, () => track.sampleAt);
  const stco = track.co64
    ? box('co64', u32(0), u32(chunks), ...offsets.map((o) => u64(o)))
    : box('stco', u32(0), u32(chunks), ...offsets.map((o) => u32(o)));
  const stts = box('stts', u32(0), u32(1), u32(sampleCount), u32(sampleDuration));
  const table = sampleSize === 0 && sampleCount > 0 ? [u32(track.tableSize ?? 4)] : [];
  const stsz = box('stsz', u32(0), u32(sampleSize), u32(sampleCount), ...table);
  return box('stbl', stsd, stts, stsc, stsz, stco);
}

// The track's edit list box, or nothing when it has none.
function editBox(track: TrackOptions) {
  if (!track.edits) return [];
  const [wide, rate] = [track.wideEdits === true, track.editRate ?? 0x10000];
  const entries = track.edits.map(([d, m]) => {
    const r = m === -1 ? (track.emptyRate ?? rate) : rate;
    return wide ? cat(u64(d), u64(BigInt(m)), u32(r)) : cat(u32(d), u32(m >>> 0), u32(r));
  });
  const count = u32(track.elstCount ?? entries.length);
  return box(
    'edts',
    box('elst', [wide ? 1 : 0, 0, 0, 0], count, ...entries, zeros(track.elstTail ?? 0)),
  );
}

// The track's data information: one reference per flag, 1 for media in this file; none for null.
function dataInfo(track: TrackOptions) {
  const refs = track.refs === undefined ? [1] : track.refs;
  if (!refs) return [];
  return box(
    'dinf',
    box('dref', u32(0), u32(refs.length), ...refs.map((f) => box('url ', u32(f)))),
  );
}

// A movie box with one track, `tmcd` unless said otherwise: 30 frames a second by default.
function movie(movieScale: number, track: TrackOptions) {
  const scale = track.mediaScale ?? 30;
  const mdhd = track.wideHeaders
    ? box('mdhd', [1, 0, 0, 0], u64(0), u64(0), u32(scale), u64(0), u32(0))
    : box('mdhd', u32(0), u32(0), u32(0), u32(scale), u32(0), u32(0));
  const hdlr = box('hdlr', u32(0), u32(0), track.handler ?? 'tmcd', zeros(12));
  const minf = box('minf', frees(track.innerPadding ?? 0), dataInfo(track), sampleTable(track));
  const trak = box('trak', editBox(track), box('mdia', mdhd, hdlr, minf));
  const mvhd = track.wideHeaders
    ? box('mvhd', [1, 0, 0, 0], u64(0), u64(0), u32(movieScale), u64(0), zeros(80))
    : box('mvhd', u32(0), u32(0), u32(0), u32(movieScale), u32(0), zeros(80));
  return box('moov', mvhd, frees(track.padding ?? 0), trak, frees(track.trailing ?? 0));
}

// A file with the movie last, after the media: the layout ffmpeg writes.
function file(sample: number, track: Partial<TrackOptions> = {}, movieScale = 1000) {
  const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
  return cat(
    ftyp,
    box('mdat', u32(sample)),
    movie(movieScale, { sampleAt: ftyp.length + 8, ...track }),
  );
}

const found = (seconds: number, rate: number | null, extra: object = {}) =>
  expect.objectContaining({ found: true, seconds: expect.closeTo(seconds, 6), rate, ...extra });
const refused = (reason: string): TimecodeResult => ({ found: false, reason }) as TimecodeResult;

describe('readTimecode: tmcd', () => {
  it('reads the fixture ffmpeg made, 01:02:03:04 at 30 fps, as seconds after midnight', async () => {
    // (1 * 3600 + 2 * 60 + 3) * 30 + 4 = 111694 frames.
    expect(await timecodeOf(fixture('timecode-30fps.mov'))).toEqual(
      found(111694 / 30, 30, { dropFrame: false, source: 'tmcd' }),
    );
  });

  it('reports drop frame and the real rate: 10:00:00;02 at 29.97 is elapsed time, not the label', async () => {
    const read = await timecodeOf(
      file(1078922, { timescale: 30000, frameDuration: 1001, flags: 1 }),
    );
    expect(read).toEqual(found((1078922 * 1001) / 30000, 30000 / 1001, { dropFrame: true }));
    // The same count not marked drop frame differs only in the flag.
    expect(await timecodeOf(file(1078922, { timescale: 30000, frameDuration: 1001 }))).toEqual(
      found((1078922 * 1001) / 30000, 30000 / 1001, { dropFrame: false }),
    );
  });

  it('finds the movie wherever it is: first, last, in 64-bit boxes, with 64-bit chunk offsets', async () => {
    const want = found(3, 30);
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const sample = u32(90);
    expect(await timecodeOf(file(90))).toEqual(want); // → movie last
    const first = (mdat: Uint8Array, headSize: number, co64 = false, wide = false) => {
      const build = (at: number) => movie(1000, { sampleAt: at, co64 });
      const moov = build(0);
      const at = ftyp.length + moov.length + headSize;
      const real = build(at);
      return cat(ftyp, wide ? box64(real.length ? 'moov' : '', real.subarray(8)) : real, mdat);
    };
    expect(await timecodeOf(first(box('mdat', sample), 8))).toEqual(want);
    expect(await timecodeOf(first(box('mdat', sample), 8, true))).toEqual(want);
    expect(await timecodeOf(first(box64('mdat', sample), 16))).toEqual(want);
    // A 64-bit movie box is four... eight bytes longer, so the media after it moves by 8.
    const built = (at: number) => box64('moov', movie(1000, { sampleAt: at }).subarray(8));
    const wide = cat(ftyp, built(ftyp.length + built(0).length + 8), box('mdat', sample));
    expect(await timecodeOf(wide)).toEqual(want);
  });

  it('applies the edit list: an empty edit before the media, then a start inside it', async () => {
    // 90 frames is 3 s; the movie starts 500 ms before the track does (-0.5 s), and the track
    // starts 1 s into its media (+1 s): 3.5 s. Media scale 30, movie scale 1000.
    const edits: [number, number][] = [
      [500, -1],
      [1000, 30],
    ];
    for (const wideEdits of [false, true])
      expect(await timecodeOf(file(90, { edits, wideEdits }))).toEqual(found(3.5, 30));
    // With no entries the timecode is the sample; with only empty edits nothing is presented.
    expect(await timecodeOf(file(90, { edits: [] }))).toEqual(found(3, 30));
    expect(await timecodeOf(file(90, { edits: [[500, -1]] }))).toEqual(refused('unsupported'));
  });

  it('reads version 1 media and movie headers, whose 64-bit times put the time scale later', async () => {
    const edits: [number, number][] = [
      [500, -1],
      [1000, 30],
    ];
    expect(await timecodeOf(file(90, { edits, wideHeaders: true }))).toEqual(found(3.5, 30));
  });

  it('reads a movie box whose size is 0, which runs to the end of the file', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const moov = movie(1000, { sampleAt: ftyp.length + 8 });
    const open = cat(ftyp, box('mdat', u32(90)), u32(0), moov.subarray(4));
    expect(await timecodeOf(open)).toEqual(found(3, 30));
  });

  it('will not read a movie box over 64 MiB whole: refused from its header, with no read of the body', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const head = cat(ftyp, u32(100 * 2 ** 20), 'moov', zeros(8));
    const size = ftyp.length + 100 * 2 ** 20;
    const lengths: number[] = [];
    const read: ByteReader = async (start, end) => {
      lengths.push(end - start);
      return head.slice(start, end);
    };
    expect(await readTimecode(read, size)).toEqual(refused('unreadable'));
    expect(Math.max(...lengths)).toBeLessThanOrEqual(16);
  });

  it('reads a movie box of exactly 64 MiB and refuses one byte more, by its header alone', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const reads: number[] = [];
    const sized = (body: number) => {
      const head = cat(ftyp, u32(8 + body), 'moov', zeros(8));
      return async (start: number, end: number) => {
        reads.push(end - start);
        return head.slice(start, end).length === end - start
          ? head.slice(start, end)
          : new Uint8Array(end - start); // → the unread body of the movie box
      };
    };
    const limit = 64 * 2 ** 20;
    // At the limit the body is read whole (and holds no tracks); over it, it is not read.
    expect(await readTimecode(sized(limit), ftyp.length + 8 + limit)).toEqual(refused('none'));
    expect(reads).toContain(limit);
    reads.length = 0;
    expect(await readTimecode(sized(limit + 1), ftyp.length + 9 + limit)).toEqual(
      refused('unreadable'),
    );
    expect(Math.max(...reads)).toBeLessThanOrEqual(16);
  });

  it('wraps a track that starts before midnight, so 0 with an empty edit reads late the day before', async () => {
    expect(
      await timecodeOf(
        file(0, {
          edits: [
            [500, -1],
            [1000, 0],
          ],
        }),
      ),
    ).toEqual(found(86400 - 0.5, 30));
  });

  it('says none for a movie with no timecode track, and for one that has only other tracks', async () => {
    expect(await timecodeOf(file(90, { handler: 'vide' }))).toEqual(refused('none'));
    const ftyp = box('ftyp', 'isom', u32(0), 'isom');
    expect(await timecodeOf(cat(ftyp, box('moov', box('mvhd', zeros(100)))))).toEqual(
      refused('none'),
    );
    expect(await timecodeOf(cat(ftyp, box('mdat', zeros(40))))).toEqual(refused('none'));
  });

  it('refuses variants it does not read, naming them: 64-bit samples and tape counters', async () => {
    expect(await timecodeOf(file(90, { entry: 'tc64' }))).toEqual(refused('unsupported'));
    expect(await timecodeOf(file(90, { flags: 8 }))).toEqual(refused('unsupported'));
    expect(await timecodeOf(file(90, { flags: 9 }))).toEqual(refused('unsupported'));
  });

  it('refuses a timecode that makes no sense, and one that reads outside the file', async () => {
    const unreadable = refused('unreadable');
    expect(await timecodeOf(file(90, { timescale: 0 }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { frameDuration: 0 }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { mediaScale: 0 }))).toEqual(unreadable);
    expect(await timecodeOf(file(-1 >>> 0))).toEqual(unreadable); // → a negative frame count
    // Read unsigned, this count would be 21474 s at this scale; it is negative, so refused.
    expect(await timecodeOf(file(0x80000000, { timescale: 100_000 }))).toEqual(unreadable);
    expect(await timecodeOf(file(30 * 86400))).toEqual(unreadable); // → a day or more
    expect(await timecodeOf(file(30 * 86400 - 1))).toEqual(found(86400 - 1 / 30, 30));
    expect(await timecodeOf(file(90, { sampleAt: 99999 }))).toEqual(unreadable);
  });

  it('refuses damaged boxes: sizes past the end, under a header, and a first chunk that is not there', async () => {
    const good = file(90);
    const at = (needle: string) =>
      Array.from(good).findIndex(
        (_, i) => String.fromCharCode(...good.subarray(i, i + 4)) === needle,
      );
    const withSize = (type: string, size: number) => {
      const bad = good.slice();
      bad.set(u32(size), at(type) - 4);
      return bad;
    };
    for (const type of ['moov', 'trak', 'mdia', 'stbl', 'stsd']) {
      expect(await timecodeOf(withSize(type, 0x7fffffff))).toEqual(refused('unreadable'));
      expect(await timecodeOf(withSize(type, 4))).toEqual(refused('unreadable'));
    }
    const noChunks = good.slice();
    noChunks.set(u32(0), at('stco') + 8); // → zero entries
    expect(await timecodeOf(noChunks)).toEqual(refused('unreadable'));
  });

  it('refuses a box shorter than its header, or longer than its parent, though what follows would parse', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const inner = movie(1000, { sampleAt: ftyp.length + 8 }).subarray(8);
    const withMoov = (body: Uint8Array) => cat(ftyp, box('mdat', u32(90)), box('moov', body));
    expect(await timecodeOf(withMoov(inner))).toEqual(found(3, 30));
    // A 4-byte box ahead of the real boxes: read as the 4 bytes it claims, the rest still parses.
    expect(await timecodeOf(withMoov(cat(u32(4), inner)))).toEqual(refused('unreadable'));
    // The track's last box claims 8 bytes more than the track holds: they are a free box in the
    // movie, so a reader that only checked the movie's end would take them.
    const trailer = cat(inner, box('free'));
    expect(await timecodeOf(withMoov(trailer))).toEqual(found(3, 30));
    const long = trailer.slice();
    const mdia = Array.from(long).findIndex((_, i) => ascii4(long, i) === 'mdia');
    long.set(u32(new DataView(long.buffer).getUint32(mdia - 4) + 8), mdia - 4);
    expect(await timecodeOf(withMoov(long))).toEqual(refused('unreadable'));
  });

  it('refuses a movie box too large to read whole, and a header that claims a size no file holds', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const huge = cat(ftyp, u32(1), 'moov', u64(2 ** 40));
    expect(await readTimecode(readerOf(huge), 2 ** 40 + ftyp.length)).toEqual(
      refused('unreadable'),
    );
    expect(await timecodeOf(cat(ftyp, u32(1), 'moov', u64(2n ** 63n)))).toEqual(
      refused('unreadable'),
    );
  });
});

// The boxes of `bytes` between two offsets, found by their sizes alone.
type Found = { type: string; body: number; end: number };
const boxesIn = (bytes: Uint8Array, from = 0, to = bytes.length): Found[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Found[] = [];
  for (let at = from; at < to; at += view.getUint32(at))
    out.push({ type: ascii4(bytes, at + 4), body: at + 8, end: at + view.getUint32(at) });
  return out;
};
const within = (bytes: Uint8Array, box: Found, type: string) =>
  boxesIn(bytes, box.body, box.end).find((b) => b.type === type)!;

// Where the timecode track's fields sit in a movie ffmpeg made.
function tmcdFields(bytes: Uint8Array) {
  const top = boxesIn(bytes);
  const moov = top.find((b) => b.type === 'moov')!;
  const traks = boxesIn(bytes, moov.body, moov.end).filter((b) => b.type === 'trak');
  const trak = traks.find(
    (t) => ascii4(bytes, within(bytes, within(bytes, t, 'mdia'), 'hdlr').body + 8) === 'tmcd',
  )!;
  const mdia = within(bytes, trak, 'mdia');
  const stbl = within(bytes, within(bytes, mdia, 'minf'), 'stbl');
  const [stsd, stts, stsz, stco, stsc] = ['stsd', 'stts', 'stsz', 'stco', 'stsc'].map((t) =>
    within(bytes, stbl, t),
  );
  const dref = within(bytes, within(bytes, within(bytes, mdia, 'minf'), 'dinf'), 'dref');
  const mdat = top.find((b) => b.type === 'mdat')!;
  const sampleAt = new DataView(bytes.buffer).getUint32(stco.body + 8);
  return {
    top,
    mdat,
    sampleAt,
    handler: within(bytes, mdia, 'hdlr').body + 8,
    mediaScale: within(bytes, mdia, 'mdhd').body + 12,
    movieScale: within(bytes, moov, 'mvhd').body + 12,
    entry: stsd.body + 12,
    entryCount: stsd.body + 4,
    entrySize: stsd.body + 8,
    dataRef: stsd.body + 22,
    mapCount: stsc.body + 4,
    mapFirst: stsc.body + 8,
    mapPerChunk: stsc.body + 12,
    mapEntry: stsc.body + 16,
    refCount: dref.body + 4,
    refFlags: dref.body + 16,
    flags: stsd.body + 28,
    timescale: stsd.body + 32,
    frameDuration: stsd.body + 36,
    sttsEntries: stts.body + 4,
    sttsCount: stts.body + 8,
    sttsDelta: stts.body + 12,
    sizeEach: stsz.body + 4,
    sizeCount: stsz.body + 8,
    chunkCount: stco.body + 4,
    chunkOffset: stco.body + 8,
  };
}
const patched = (bytes: Uint8Array, at: number, value: number[]) => {
  const out = bytes.slice();
  out.set(value, at);
  return out;
};

describe('readTimecode: tmcd, what a result stands on', () => {
  const real = fixture('timecode-30fps.mov');
  const where = tmcdFields(real);
  const want = found(111694 / 30, 30, { dropFrame: false, source: 'tmcd' });

  it('reads the sample only where the file keeps one: four bytes inside its own mdat', async () => {
    const [body, end] = [where.mdat.body, where.mdat.end];
    expect(where.sampleAt).toBeGreaterThanOrEqual(body);
    // A chunk offset anywhere else, in the movie, the headers or past the end, is not a sample:
    // whatever those bytes read as, it is not this file's timecode.
    for (let at = 0; at <= real.length - 4; at++) {
      if (at >= body && at + 4 <= end) continue;
      const read = await timecodeOf(patched(real, where.chunkOffset, u32(at)));
      expect(read).toEqual(refused('unreadable'));
    }
    expect(await timecodeOf(patched(real, where.chunkOffset, u32(real.length - 2)))).toEqual(
      refused('unreadable'),
    );
    // Inside the media, any four bytes are a sample: this is the rule, no more.
    expect(await timecodeOf(patched(real, where.chunkOffset, u32(where.sampleAt)))).toEqual(want);
  });

  it('refuses an offset that is outside the media of a hand-built file, whatever it points at', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const mdatAt = ftyp.length + 8;
    expect(await timecodeOf(file(90))).toEqual(found(3, 30));
    for (const sampleAt of [0, ftyp.length, mdatAt - 1, mdatAt + 1, mdatAt + 4, 99999])
      expect(await timecodeOf(file(90, { sampleAt }))).toEqual(refused('unreadable'));
    // The same bytes in a 64-bit offset table read the same.
    expect(await timecodeOf(file(90, { sampleAt: mdatAt + 1, co64: true }))).toEqual(
      refused('unreadable'),
    );
  });

  it('takes a sample only from an mdat that is whole in the file, and finds it after a movie that comes first', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const moovLength = movie(1000, { sampleAt: 0 }).length;
    const whole = cat(
      ftyp,
      movie(1000, { sampleAt: ftyp.length + moovLength + 8 }),
      box('mdat', u32(90)),
    );
    expect(await timecodeOf(whole)).toEqual(found(3, 30));
    // One byte short, the mdat's declared size runs past the file.
    expect(await timecodeOf(whole.slice(0, -1))).toEqual(refused('unreadable'));
    // The sample is in a free box, not the mdat that follows it.
    const free = cat(
      ftyp,
      movie(1000, { sampleAt: ftyp.length + moovLength + 8 }),
      box('free', u32(90)),
    );
    expect(await timecodeOf(cat(free, box('mdat', u32(5))))).toEqual(refused('unreadable'));
  });

  it('stands on the one-chunk map, the entry it names and a data reference inside the file', async () => {
    const unreadable = refused('unreadable');
    expect(await timecodeOf(file(90))).toEqual(found(3, 30));
    // Chunk map: exactly one entry, for chunk 1, one sample, sample entry 1.
    expect(await timecodeOf(file(90, { stsc: [] }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { stsc: [[2, 1, 1]] }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { stsc: [[1, 2, 1]] }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { stsc: [[1, 0, 1]] }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { stsc: [[1, 1, 2]] }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { stsc: [[1, 1, 0]] }))).toEqual(unreadable);
    expect(
      await timecodeOf(
        file(90, {
          stsc: [
            [1, 1, 1],
            [2, 1, 1],
          ],
        }),
      ),
    ).toEqual(unreadable);
    // Sample entries: one, with its bytes in the table.
    expect(await timecodeOf(file(90, { entries: 0 }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { entries: 2 }))).toEqual(refused('unsupported'));
    // Data reference: the one the entry names must exist and be this file.
    expect(await timecodeOf(file(90, { dataRef: 0 }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { dataRef: 2 }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { refs: null }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { refs: [] }))).toEqual(unreadable);
    expect(await timecodeOf(file(90, { refs: [0] }))).toEqual(refused('unsupported'));
    expect(await timecodeOf(file(90, { refs: [0, 1] }))).toEqual(refused('unsupported'));
    expect(await timecodeOf(file(90, { refs: [0, 1], dataRef: 2 }))).toEqual(found(3, 30));
    expect(await timecodeOf(file(90, { refs: [1, 0], dataRef: 2 }))).toEqual(
      refused('unsupported'),
    );
  });

  it('refuses each of those fields in the real fixture, and not before it is changed', async () => {
    const real = fixture('timecode-30fps.mov');
    const where = tmcdFields(real);
    const at = (field: number, value: number[]) => timecodeOf(patched(real, field, value));
    const want = found(111694 / 30, 30, { source: 'tmcd' });
    expect(await at(where.mapCount, u32(1))).toEqual(want);
    expect(await at(where.mapCount, u32(0))).toEqual(refused('unreadable'));
    expect(await at(where.mapFirst, u32(2))).toEqual(refused('unreadable'));
    expect(await at(where.mapPerChunk, u32(2))).toEqual(refused('unreadable'));
    expect(await at(where.mapEntry, u32(2))).toEqual(refused('unreadable'));
    expect(await at(where.entryCount, u32(0))).toEqual(refused('unreadable'));
    expect(await at(where.entryCount, u32(2))).toEqual(refused('unsupported'));
    expect(await at(where.dataRef, u16(1))).toEqual(want);
    expect(await at(where.dataRef, u16(0))).toEqual(refused('unreadable'));
    expect(await at(where.dataRef, u16(2))).toEqual(refused('unreadable'));
    expect(await at(where.refCount, u32(0))).toEqual(refused('unreadable'));
    // The entry has to hold the fields it is read from: 26 bytes after its header.
    expect(await at(where.entrySize, u32(8 + 25))).toEqual(refused('unreadable'));
    expect(await at(where.entrySize, u32(8 + 26))).toEqual(want);
    // A data reference past the entries the table holds, though its count says there are more.
    const second = patched(real, where.dataRef, u16(2));
    expect(await timecodeOf(patched(second, where.refCount, u32(2)))).toEqual(
      refused('unreadable'),
    );
    expect(await at(where.refFlags, u32(0))).toEqual(refused('unsupported'));
    expect(await at(where.refFlags, u32(1))).toEqual(want);
  });

  it('reads the first movie box when a file has two', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const moovLength = movie(1000, { sampleAt: 0 }).length;
    const body = ftyp.length + 2 * moovLength + 8;
    const both = cat(
      ftyp,
      movie(1000, { sampleAt: body }),
      movie(1000, { sampleAt: body + 4 }),
      box('mdat', u32(90), u32(900)),
    );
    expect(await timecodeOf(both)).toEqual(found(3, 30));
  });

  it('wants one four-byte sample in one chunk, and says unsupported for a track of many', async () => {
    expect(await timecodeOf(file(90, { sampleSize: 8 }))).toEqual(refused('unreadable'));
    // A sample size of 0 means each size is in a table; the one entry is what counts.
    expect(await timecodeOf(file(90, { sampleSize: 0 }))).toEqual(found(3, 30));
    expect(await timecodeOf(file(90, { sampleSize: 0, tableSize: 8 }))).toEqual(
      refused('unreadable'),
    );
    expect(await timecodeOf(file(90, { sampleCount: 2 }))).toEqual(refused('unsupported'));
    expect(await timecodeOf(file(90, { sampleCount: 0 }))).toEqual(refused('unreadable'));
    expect(await timecodeOf(file(90, { chunks: 2 }))).toEqual(refused('unreadable'));
    expect(await timecodeOf(file(90, { sampleDuration: 0 }))).toEqual(refused('unreadable'));
  });

  it('refuses each field it stands on when the file changes it, and follows the one it reads', async () => {
    const at = (field: number, value: number[]) => timecodeOf(patched(real, field, value));
    const unreadable = refused('unreadable');
    expect(
      await at(
        where.entry,
        Array.from('tc64', (c) => c.charCodeAt(0)),
      ),
    ).toEqual(refused('unsupported'));
    expect(await at(where.flags + 3, [8])).toEqual(refused('unsupported'));
    expect(await at(where.flags + 3, [1])).toEqual({
      ...(await timecodeOf(real)),
      dropFrame: true,
    });
    expect(await at(where.timescale, u32(0))).toEqual(unreadable);
    expect(await at(where.frameDuration, u32(0))).toEqual(unreadable);
    expect(await at(where.mediaScale, u32(0))).toEqual(unreadable);
    expect(await at(where.movieScale, u32(0))).toEqual(unreadable);
    expect(await at(where.sizeEach, u32(8))).toEqual(unreadable);
    expect(await at(where.sizeCount, u32(2))).toEqual(refused('unsupported'));
    expect(await at(where.sizeCount, u32(0))).toEqual(unreadable);
    expect(await at(where.sttsEntries, u32(2))).toEqual(unreadable);
    expect(await at(where.sttsCount, u32(2))).toEqual(unreadable);
    expect(await at(where.sttsDelta, u32(0))).toEqual(unreadable);
    expect(await at(where.chunkCount, u32(0))).toEqual(unreadable);
    expect(await at(where.chunkCount, u32(2))).toEqual(unreadable);
    expect(await at(where.chunkOffset, u32(0))).toEqual(unreadable);
    // Not a timecode track any more: the file has none.
    expect(
      await at(
        where.handler,
        Array.from('vide', (c) => c.charCodeAt(0)),
      ),
    ).toEqual(refused('none'));
    // The value is the sample's own: 0 is midnight, a negative count is refused.
    expect(await at(where.sampleAt, u32(0))).toEqual(found(0, 30));
    expect(await at(where.sampleAt, u32(0x80000000))).toEqual(unreadable);
  });
});

describe('readTimecode: tmcd, bounds', () => {
  it('spends one budget of steps over every box it visits, so a file of many empty boxes is unreadable', async () => {
    expect(await timecodeOf(file(90, { padding: 30_000 }))).toEqual(found(3, 30));
    expect(await timecodeOf(file(90, { padding: 150_000 }))).toEqual(refused('unreadable'));
    expect(await timecodeOf(file(90, { innerPadding: 150_000 }))).toEqual(refused('unreadable'));
    // 60,000 boxes at each of two levels: neither is too many, together they are.
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const top = frees(60_000);
    const build = (above: Uint8Array, padding: number) =>
      cat(
        ftyp,
        above,
        box('mdat', u32(90)),
        movie(1000, { sampleAt: ftyp.length + above.length + 8, padding }),
      );
    expect(await timecodeOf(build(top, 0))).toEqual(found(3, 30));
    expect(await timecodeOf(build(new Uint8Array(0), 60_000))).toEqual(found(3, 30));
    expect(await timecodeOf(build(top, 60_000))).toEqual(refused('unreadable'));
  });

  it('checks each box once: 90,000 media boxes after the movie are walked in no more than linear time', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const mdats = new Uint8Array(8 * 90_000);
    for (let i = 0; i < 90_000; i++) mdats.set(box('mdat'), 8 * i);
    const moov = movie(1000, { sampleAt: 5 }); // → inside no media box
    const data = cat(ftyp, moov, mdats);
    const started = performance.now();
    expect(await timecodeOf(data)).toEqual(refused('unreadable'));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('walks the boxes it needs and no more: a track found first is read past 500,000 boxes after it', async () => {
    expect(await timecodeOf(file(90, { trailing: 500_000 }))).toEqual(found(3, 30));
  });
});

describe('readTimecode: tmcd, edit lists', () => {
  const edited = (edits: [number, number][], more: Partial<TrackOptions> = {}) =>
    timecodeOf(file(90, { edits, ...more }));

  it('refuses a list that edits nothing in: all empty edits present no sample', async () => {
    expect(await edited([[500, -1]])).toEqual(refused('unsupported'));
    expect(
      await edited([
        [500, -1],
        [200, -1],
      ]),
    ).toEqual(refused('unsupported'));
    // No entries at all is no list: the track runs as it is.
    expect(await edited([])).toEqual(found(3, 30));
  });

  it('selects the one sample a list presents: a start inside it, not at or past its end', async () => {
    expect(await edited([[1000, 0]])).toEqual(found(3, 30));
    expect(await edited([[1000, 2999]], { mediaScale: 3000 })).toEqual(found(3 + 2999 / 3000, 30));
    expect(await edited([[1000, 3000]], { mediaScale: 3000 })).toEqual(refused('unreadable'));
    expect(await edited([[1000, 3000]], { mediaScale: 3000, wideEdits: true })).toEqual(
      refused('unreadable'),
    );
    expect(await edited([[1000, -2]])).toEqual(refused('unreadable'));
  });

  it('refuses a list that moves media other than one run at normal speed', async () => {
    // 500 ms of movie is 15 media units at scale 30; the next edit has to start there.
    expect(
      await edited([
        [500, 0],
        [500, 15],
      ]),
    ).toEqual(found(3, 30));
    expect(
      await edited([
        [500, 0],
        [500, 100],
      ]),
    ).toEqual(refused('unsupported'));
    // The movie's 500 ms is exactly 15 media units; one off is rounding, two is a skip.
    const second = (start: number) =>
      edited([
        [500, 0],
        [500, start],
      ]);
    expect(await second(16)).toEqual(found(3, 30));
    expect(await second(14)).toEqual(found(3, 30));
    expect(await second(17)).toEqual(refused('unsupported'));
    expect(await second(13)).toEqual(refused('unsupported'));
    expect(
      await edited([
        [500, 0],
        [500, 0],
      ]),
    ).toEqual(refused('unsupported'));
    expect(
      await edited([
        [500, 0],
        [200, -1],
        [500, 15],
      ]),
    ).toEqual(refused('unsupported'));
    expect(
      await edited([
        [500, 0],
        [200, -1],
      ]),
    ).toEqual(refused('unsupported'));
    // Empty edits have no media, so the rate they carry is not read.
    expect(
      await edited(
        [
          [500, -1],
          [1000, 30],
        ],
        { emptyRate: 0 },
      ),
    ).toEqual(found(3.5, 30));
    // An empty edit after the media, even one that begins where the run stands, is not one run.
    expect(
      await edited([
        [0, 0],
        [0, -1],
      ]),
    ).toEqual(refused('unsupported'));
    expect(await edited([[1000, 0]], { editRate: 0x20000 })).toEqual(refused('unsupported'));
    expect(await edited([[1000, 0]], { editRate: 0 })).toEqual(refused('unsupported'));
    expect(await edited([[1000, 0]], { editRate: 0x8000 })).toEqual(refused('unsupported'));
  });

  it('refuses a list that is damaged: a count past its box, a version it does not know', async () => {
    const good = file(90, { edits: [[1000, 0]] });
    const at = Array.from(good).findIndex((_, i) => ascii4(good, i) === 'elst');
    expect(await timecodeOf(patched(good, at + 8, u32(2)))).toEqual(refused('unreadable'));
    expect(await timecodeOf(patched(good, at + 8, u32(0xffffffff)))).toEqual(refused('unreadable'));
    expect(await timecodeOf(patched(good, at + 4, [2]))).toEqual(refused('unreadable'));
    expect(await timecodeOf(patched(good, at + 4, [0]))).toEqual(found(3, 30));
    // A count that fits only by reading into the box's slack, which is not an entry.
    const slack = (elstCount: number, elstTail: number) =>
      edited([[1000, 0]], { elstCount, elstTail });
    expect(await slack(1, 8)).toEqual(found(3, 30));
    expect(await slack(2, 8)).toEqual(refused('unreadable'));
    expect(await slack(2, 12)).toEqual(refused('unsupported')); // → a second entry, all zero
    // A box too short to hold its own count.
    expect(await timecodeOf(patched(good, at - 4, u32(10)))).toEqual(refused('unreadable'));
  });
});

describe('readTimecode: tmcd, the end of the day', () => {
  const asLabeled = async (label: number, timescale: number, frameDuration: number, extra = {}) =>
    timecodeOf(file(label, { timescale, frameDuration, ...extra }));
  // Elapsed seconds at the frame duration, as every other timecode here; a day that runs out wraps.
  const wrapped = (count: number, timescale: number, frameDuration: number) =>
    ((count * frameDuration) / timescale) % 86400;

  it('reads 23:59:59:23 at 24000/1001 and 23:59:59:29 at 30000/1001, labels inside the day', async () => {
    const [a, b] = [86399 * 24 + 23, 86399 * 30 + 29];
    expect(await asLabeled(a, 24000, 1001)).toEqual(
      found(wrapped(a, 24000, 1001), 24000 / 1001, { dropFrame: false }),
    );
    expect(await asLabeled(b, 30000, 1001)).toEqual(
      found(wrapped(b, 30000, 1001), 30000 / 1001, { dropFrame: false }),
    );
  });

  it('refuses the first label of the next day, at each rate', async () => {
    expect(await asLabeled(86400 * 24, 24000, 1001)).toEqual(refused('unreadable'));
    expect(await asLabeled(86400 * 30, 30000, 1001)).toEqual(refused('unreadable'));
    expect(await asLabeled(86400 * 25, 25, 1)).toEqual(refused('unreadable'));
    expect(await asLabeled(86400 * 25 - 1, 25, 1)).toEqual(found(86400 - 1 / 25, 25));
  });

  it('does not drop frames from a day at a rate drop frame is not defined for', async () => {
    expect(await asLabeled(86400 * 24 - 1, 24000, 1001, { flags: 1 })).toEqual(
      found(wrapped(86400 * 24 - 1, 24000, 1001), 24000 / 1001, { dropFrame: true }),
    );
  });

  it('counts a drop-frame day as the 2,589,408 frames it has, at 29.97', async () => {
    const drop = { flags: 1 };
    expect(await asLabeled(2_589_407, 30000, 1001, drop)).toEqual(
      found(wrapped(2_589_407, 30000, 1001), 30000 / 1001, { dropFrame: true }),
    );
    expect(await asLabeled(2_589_408, 30000, 1001, drop)).toEqual(refused('unreadable'));
  });
});

// A Broadcast Wave file: `fmt ` for 16-bit mono at `rate`, a `bext` chunk with a TimeReference.
const fmt = (rate: number) =>
  cat('fmt ', u32le(16), u16le(1), u16le(1), u32le(rate), u32le(rate * 2), u16le(2), u16le(16));
const u16le = (v: number) => num(v, 2, true);
// A `bext` chunk `length` bytes long, whose TimeReference sits at byte 338 when it is long enough.
const bext = (low: number, high = 0, length = 602) =>
  cat(
    'bext',
    u32le(length),
    cat(zeros(338), u32le(low), u32le(high), zeros(Math.max(0, length - 346))).slice(0, length),
  );
const data = (n: number) => cat('data', u32le(n), zeros(n));
const wav = (...chunks: Uint8Array[]) => {
  const body = cat('WAVE', ...chunks);
  return cat('RIFF', u32le(body.length), body);
};

describe('readTimecode: bext', () => {
  it('reads the fixture ffmpeg made: 172824000 samples at 48 kHz is 3600.5 s after midnight', async () => {
    expect(await timecodeOf(fixture('bext-timereference.wav'))).toEqual({
      found: true,
      seconds: 3600.5,
      rate: null,
      dropFrame: false,
      source: 'bext',
    });
  });

  it('reads a 64-bit TimeReference, and finds `bext` before or after `fmt ` and after the audio', async () => {
    // 2 ** 32 + 96000 samples at 96 kHz.
    const want = found((2 ** 32 + 96000) / 96000, null);
    expect(await timecodeOf(wav(fmt(96000), bext(96000, 1), data(64)))).toEqual(want);
    expect(await timecodeOf(wav(bext(96000, 1), fmt(96000), data(64)))).toEqual(want);
    expect(await timecodeOf(wav(fmt(96000), data(64), bext(96000, 1)))).toEqual(want);
    // An odd-sized chunk is padded to even before the next.
    const odd = cat('junk', u32le(3), [1, 2, 3, 0]);
    expect(await timecodeOf(wav(fmt(96000), odd, bext(96000, 1)))).toEqual(want);
  });

  it('skips the audio by its size, reading only headers: a gigabyte of data costs a few reads', async () => {
    const head = cat('RIFF', u32le(0xffffffff), 'WAVE', fmt(48000), 'data', u32le(2 ** 30));
    const tail = cat(bext(48000));
    const size = head.length + 2 ** 30 + tail.length;
    const reads: number[] = [];
    const read: ByteReader = async (start, end) => {
      reads.push(end - start);
      if (end <= head.length) return head.slice(start, end);
      return tail.slice(start - head.length - 2 ** 30, end - head.length - 2 ** 30);
    };
    expect(await readTimecode(read, size)).toEqual(found(1, null));
    expect(Math.max(...reads)).toBeLessThanOrEqual(12);
  });

  it('says none without a bext chunk, and for a file that only reaches an unsized data chunk', async () => {
    expect(await timecodeOf(wav(fmt(48000), data(64)))).toEqual(refused('none'));
    const unknown = wav(fmt(48000), cat('data', u32le(0xffffffff), zeros(8)));
    expect(await timecodeOf(unknown)).toEqual(refused('none'));
  });

  it('stops at the end the RIFF header declares: a bext after it is trailing bytes, not a chunk', async () => {
    const whole = wav(fmt(48000), bext(48000), data(8));
    const declared = (riff: number) => patched(whole, 4, u32le(riff));
    const fmtEnd = 4 + fmt(48000).length; // → the container ends after `fmt `, before `bext`
    expect(await timecodeOf(whole)).toEqual(found(1, null));
    expect(await timecodeOf(declared(fmtEnd))).toEqual(refused('none'));
    expect(await timecodeOf(declared(fmtEnd + 8))).toEqual(refused('unreadable')); // → its header, not its body
    // The bext chunk's own size runs past the declared end.
    expect(await timecodeOf(declared(fmtEnd + 8 + 601))).toEqual(refused('unreadable'));
    expect(await timecodeOf(declared(fmtEnd + 8 + 602))).toEqual(found(1, null));
    // A header that cannot hold even its WAVE tag.
    expect(await timecodeOf(declared(3))).toEqual(refused('unreadable'));
    expect(await timecodeOf(declared(0))).toEqual(refused('unreadable'));
    // A declared end past the file's own, as in a copy cut short or still being written, is the file's.
    expect(await timecodeOf(declared(0x7fffffff))).toEqual(found(1, null));
    expect(await timecodeOf(declared(0xffffffff))).toEqual(found(1, null));
    const cut = declared(0x7fffffff).slice(0, 12 + fmt(48000).length + bext(48000).length);
    expect(await timecodeOf(cut)).toEqual(found(1, null));
  });

  describe('RF64', () => {
    const ds64 = (riff: number | bigint) =>
      cat('ds64', u32le(28), num(riff, 8, true), zeros(8), zeros(8), zeros(4));
    const rf64 = (riff: number | bigint | undefined, ...chunks: Uint8Array[]) =>
      cat(
        'RF64',
        u32le(0xffffffff),
        'WAVE',
        riff === undefined ? [] : ds64(riff),
        ...chunks,
        cat('data', u32le(0xffffffff), zeros(8)),
      );
    const length = (...chunks: Uint8Array[]) => 4 + ds64(0).length + cat(...chunks).length;

    it('is bounded by the size its ds64 chunk declares, and read before its unsized data', async () => {
      const chunks = [fmt(48000), bext(48000)];
      const all = length(...chunks) + 16;
      expect(await timecodeOf(rf64(all, ...chunks))).toEqual(found(1, null));
      expect(await timecodeOf(rf64(2n ** 40n, ...chunks))).toEqual(found(1, null));
      // Declared to end after `fmt `: the bext that follows is outside the container.
      expect(await timecodeOf(rf64(length(fmt(48000)), ...chunks))).toEqual(refused('none'));
      expect(await timecodeOf(rf64(length(fmt(48000)) + 4, ...chunks))).toEqual(refused('none'));
    });

    it('is refused when it cannot be bounded: no ds64, or one declaring no container', async () => {
      const chunks = [fmt(48000), bext(48000)];
      expect(await timecodeOf(rf64(undefined, ...chunks))).toEqual(refused('unreadable'));
      expect(await timecodeOf(rf64(3, ...chunks))).toEqual(refused('unreadable'));
      expect(await timecodeOf(rf64(2n ** 63n, ...chunks))).toEqual(refused('unreadable'));
      // `ds64` too short to hold the size, or not first.
      const short = cat(
        'RF64',
        u32le(0xffffffff),
        'WAVE',
        cat('ds64', u32le(4), u32le(100_000)),
        cat([0, 0, 0, 0], u32le(0)), // → so the 8 bytes a reader of the size takes read 100000
        ...chunks,
      );
      expect(await timecodeOf(short)).toEqual(refused('unreadable'));
    });
  });

  it('takes `bext` only from a chunk of the file, never from audio that spells it', async () => {
    const inAudio = cat('data', u32le(8 + 346), 'bext', u32le(346), zeros(346));
    expect(await timecodeOf(wav(fmt(48000), inAudio))).toEqual(refused('none'));
    // Nor from the bytes of another chunk's body that look like a header.
    const inJunk = cat('junk', u32le(8 + 346), 'bext', u32le(346), zeros(346));
    expect(await timecodeOf(wav(fmt(48000), inJunk))).toEqual(refused('none'));
  });

  it('refuses a bext with no rate to divide by, a short chunk that cannot hold a TimeReference, and a size past the end', async () => {
    expect(await timecodeOf(wav(fmt(0), bext(48000)))).toEqual(refused('unreadable'));
    expect(await timecodeOf(wav(bext(48000)))).toEqual(refused('unreadable')); // → no `fmt `
    expect(await timecodeOf(wav(fmt(48000), bext(48000, 0, 346)))).toEqual(found(1, null));
    expect(await timecodeOf(wav(fmt(48000), bext(48000, 0, 100)))).toEqual(refused('none'));
    // Long enough to start the field, too short to hold it: there is none, not a read past the chunk.
    expect(await timecodeOf(wav(fmt(48000), bext(48000, 0, 340), data(16)))).toEqual(
      refused('none'),
    );
    expect(await timecodeOf(wav(fmt(48000), bext(48000, 2 ** 21)))).toEqual(refused('unreadable')); // → past 2 ** 53
    const long = cat('RIFF', u32le(0xffffffff), 'WAVE', fmt(48000), 'data', u32le(5000), zeros(10));
    expect(await timecodeOf(long)).toEqual(refused('unreadable'));
  });
});

describe('readTimecode: files that are not ours to read', () => {
  it('says none for a real MP4 with no timecode track, and unsupported for WebM and MP3', async () => {
    expect(await timecodeOf(fixture('jfk.m4a'))).toEqual(refused('none'));
    expect(await timecodeOf(fixture('silence.m4a'))).toEqual(refused('none'));
    const webm = cat([0x1a, 0x45, 0xdf, 0xa3], u32(0x9f4286), 'webm', zeros(60));
    expect(await timecodeOf(webm)).toEqual(refused('unsupported'));
    const id3 = cat('ID3', [4, 0, 0], zeros(7), zeros(100));
    expect(await timecodeOf(id3)).toEqual(refused('unsupported'));
    const frame = cat([0xff, 0xfb, 0x90, 0x00], zeros(200));
    expect(await timecodeOf(frame)).toEqual(refused('unsupported'));
    // MXF starts with a KLV partition pack key, and a RIFF that is not WAVE is not ours.
    expect(await timecodeOf(cat([0x06, 0x0e, 0x2b, 0x34, 0x02, 0x05], zeros(64)))).toEqual(
      refused('unsupported'),
    );
    expect(await timecodeOf(cat('RIFF', u32le(40), 'AVI ', zeros(40)))).toEqual(
      refused('unsupported'),
    );
  });

  it('says unreadable for nothing, a few bytes, and a size that is not a size', async () => {
    expect(await timecodeOf(new Uint8Array(0))).toEqual(refused('unreadable'));
    expect(await timecodeOf(cat('ftyp'))).toEqual(refused('unreadable'));
    for (const size of [NaN, Infinity, -1, 1.5, 2 ** 60])
      expect(await readTimecode(readerOf(fixture('jfk.m4a')), size)).toEqual(refused('unreadable'));
  });

  it('never throws, whatever the reader does: it rejects, throws, or returns the wrong length', async () => {
    const real = fixture('timecode-30fps.mov');
    const failing: ByteReader[] = [
      async () => Promise.reject(new Error('disk gone')),
      () => {
        throw new TypeError('sync');
      },
      async (start, end) => new Uint8Array(end - start + 1),
      async () => new Uint8Array(0),
      async () => undefined as unknown as Uint8Array,
    ];
    for (const read of failing)
      expect(await readTimecode(read, real.length)).toEqual(refused('unreadable'));
    // A reader that fails only after the file looked fine: the sample read.
    const late: ByteReader = async (start, end) => {
      if (end - start === 4) throw new Error('late');
      return real.slice(start, end);
    };
    expect(await readTimecode(late, real.length)).toEqual(refused('unreadable'));
  });

  // The chunks of a WAVE file, by their sizes alone.
  const riffChunks = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: { id: string; end: number }[] = [];
    for (
      let at = 12;
      at + 8 <= bytes.length;
      at += 8 + view.getUint32(at + 4, true) + (view.getUint32(at + 4, true) & 1)
    )
      out.push({ id: ascii4(bytes, at), end: at + 8 + view.getUint32(at + 4, true) });
    return out;
  };

  // What each prefix of `whole` says: its seconds when found, else null.
  const prefixSeconds = async (whole: Uint8Array) =>
    (
      await Promise.all(
        Array.from({ length: whole.length + 1 }, (_, n) => timecodeOf(whole.slice(0, n))),
      )
    ).map((read) => (read.found ? read.seconds : null));
  // Found from exactly the first byte that holds all the timecode stands on, never before, and
  // always the file's own timecode; null for each shorter prefix.
  const fromNeed = (need: number, length: number, seconds: number) =>
    Array.from({ length: length + 1 }, (_, n) => (n >= need ? expect.closeTo(seconds, 6) : null));

  it('finds a movie that comes last only once all of it is there, and ignores what follows the media', async () => {
    const real = fixture('timecode-30fps.mov');
    const where = tmcdFields(real);
    const moov = where.top.find((b) => b.type === 'moov')!;
    const need = Math.max(moov.end, where.mdat.end);
    expect(await prefixSeconds(real)).toEqual(fromNeed(need, real.length, 111694 / 30));
  });

  it('finds a movie that comes first once the media holding the sample is whole, and not before', async () => {
    const ftyp = box('ftyp', 'qt  ', u32(0), 'qt  ');
    const moovLength = movie(1000, { sampleAt: 0 }).length;
    const whole = cat(
      ftyp,
      movie(1000, { sampleAt: ftyp.length + moovLength + 8 }),
      box('mdat', u32(90), zeros(20)),
    );
    // A box after the media is never walked, so it is not needed.
    const trailed = cat(whole, box('free', zeros(40)));
    const need = whole.length;
    expect(boxesIn(trailed).map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat', 'free']);
    expect(await prefixSeconds(trailed)).toEqual(fromNeed(need, trailed.length, 3));
  });

  it('finds the BWF reference once its `fmt ` and `bext` chunks are whole, long before the audio ends', async () => {
    const whole = fixture('bext-timereference.wav');
    const chunks = riffChunks(whole);
    const need = Math.max(
      ...chunks.filter((c) => c.id === 'fmt ' || c.id === 'bext').map((c) => c.end),
    );
    expect(need).toBeLessThan(whole.length / 10); // → the data chunk after them is never needed
    expect(await prefixSeconds(whole)).toEqual(fromNeed(need, whole.length, 3600.5));
  });

  it('never finds a timecode in a file that has none, cut anywhere', async () => {
    const whole = fixture('jfk.m4a');
    const reads = await Promise.all(
      Array.from({ length: Math.ceil(whole.length / 97) + 1 }, (_, i) =>
        timecodeOf(whole.slice(0, Math.min(whole.length, i * 97))),
      ),
    );
    expect(reads.every((read) => !read.found)).toBe(true);
    expect(reads.at(-1)).toEqual(refused('none'));
    expect(reads[0]).toEqual(refused('unreadable'));
  });

  it('never throws on a file with one byte changed anywhere in its movie', async () => {
    const whole = fixture('timecode-30fps.mov');
    const moov = boxesIn(whole).find((b) => b.type === 'moov')!;
    const reads = [];
    for (let i = moov.body - 8; i < moov.end; i++)
      for (const flip of [0x01, 0x80, 0xff]) {
        const bad = whole.slice();
        bad[i] ^= flip;
        reads.push(await timecodeOf(bad)); // → none of these may throw
      }
    expect(reads.length).toBeGreaterThan(3000);
    expect(reads.every((read) => typeof read.found === 'boolean')).toBe(true);
  });
});
