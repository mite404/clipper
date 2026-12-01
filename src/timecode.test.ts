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
};

// A movie box with one track, `tmcd` unless said otherwise: 30 frames a second by default.
function movie(movieScale: number, track: TrackOptions) {
  const { timescale = 30, frameDuration = 1, flags = 0, entry = 'tmcd', handler = 'tmcd' } = track;
  const entryBox = box(
    entry,
    zeros(6),
    u16(1),
    u32(0),
    u32(flags),
    u32(timescale),
    u32(frameDuration),
    [30, 0],
  );
  const stsd = box('stsd', u32(0), u32(1), entryBox);
  const stco = track.co64
    ? box('co64', u32(0), u32(1), u64(track.sampleAt))
    : box('stco', u32(0), u32(1), u32(track.sampleAt));
  const scale = track.mediaScale ?? 30;
  const mdhd = track.wideHeaders
    ? box('mdhd', [1, 0, 0, 0], u64(0), u64(0), u32(scale), u64(0), u32(0))
    : box('mdhd', u32(0), u32(0), u32(0), u32(scale), u32(0), u32(0));
  const hdlr = box('hdlr', u32(0), u32(0), handler, zeros(12));
  const mdia = box('mdia', mdhd, hdlr, box('minf', box('stbl', stsd, stco)));
  const wide = track.wideEdits === true;
  const edits = (track.edits ?? []).map(([d, m]) =>
    wide ? cat(u64(d), u64(BigInt(m)), u32(0)) : cat(u32(d), u32(m >>> 0), u32(0)),
  );
  const elst = box('elst', [wide ? 1 : 0, 0, 0, 0], u32(edits.length), ...edits);
  const trak = box('trak', track.edits ? box('edts', elst) : [], mdia);
  const mvhd = track.wideHeaders
    ? box('mvhd', [1, 0, 0, 0], u64(0), u64(0), u32(movieScale), u64(0), zeros(80))
    : box('mvhd', u32(0), u32(0), u32(0), u32(movieScale), u32(0), zeros(80));
  return box('moov', mvhd, trak);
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
    // With none, or only empty edits, the timecode is the sample.
    expect(await timecodeOf(file(90, { edits: [] }))).toEqual(found(3, 30));
    expect(await timecodeOf(file(90, { edits: [[500, -1]] }))).toEqual(found(3, 30));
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
    const head = cat('RIFF', u32le(0), 'WAVE', fmt(48000), 'data', u32le(2 ** 30));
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

  it('says none without a bext chunk, and reads an RF64 file whose bext comes before its data', async () => {
    expect(await timecodeOf(wav(fmt(48000), data(64)))).toEqual(refused('none'));
    const rf64 = wav(fmt(48000), bext(48000), cat('data', u32le(0xffffffff), zeros(8)));
    rf64.set(cat('RF64'), 0);
    expect(await timecodeOf(rf64)).toEqual(found(1, null));
    // Without it the sizes are unknown, so a file that only reaches that data chunk has none.
    const unknown = wav(fmt(48000), cat('data', u32le(0xffffffff), zeros(8)));
    expect(await timecodeOf(unknown)).toEqual(refused('none'));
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
    const long = cat('RIFF', u32le(0), 'WAVE', fmt(48000), 'data', u32le(5000), zeros(10));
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

  it('is never wrong about a file cut short: every prefix gives the true timecode or a refusal', async () => {
    for (const [name, want] of [
      ['timecode-30fps.mov', 111694 / 30],
      ['bext-timereference.wav', 3600.5],
      ['jfk.m4a', undefined],
    ] as const) {
      const whole = fixture(name);
      const step = whole.length > 20_000 ? 97 : 1;
      const lengths = [
        ...Array.from({ length: Math.ceil(whole.length / step) }, (_, i) => i * step),
        whole.length,
      ];
      const reads = await Promise.all(lengths.map((length) => timecodeOf(whole.slice(0, length))));
      const seconds = reads.flatMap((read) => (read.found ? [read.seconds] : []));
      const reasons = reads.flatMap((read) => (read.found ? [] : [read.reason]));
      // Whatever a prefix says is the file's own timecode, and it says it for the whole file.
      expect(seconds.every((s) => Math.abs(s - (want ?? NaN)) < 1e-6)).toBe(true);
      expect(reasons.every((r) => ['none', 'unsupported', 'unreadable'].includes(r))).toBe(true);
      expect(seconds.length > 0).toBe(want !== undefined);
      expect(reads.at(-1)?.found).toBe(want !== undefined);
      expect(reads[0]).toEqual(refused('unreadable')); // → an empty file
    }
  });

  it('never throws on a file with one byte changed anywhere in its movie, and says nothing untrue about the unchanged rest', async () => {
    const whole = fixture('timecode-30fps.mov');
    const moov = Array.from(whole).findIndex(
      (_, i) => String.fromCharCode(...whole.subarray(i, i + 4)) === 'moov',
    );
    const reads = [];
    for (let i = moov - 4; i < whole.length; i++)
      for (const flip of [0x01, 0x80, 0xff]) {
        const bad = whole.slice();
        bad[i] ^= flip;
        reads.push(await timecodeOf(bad)); // → none of these may throw
      }
    expect(reads.length).toBeGreaterThan(3000);
    expect(reads.every((read) => typeof read.found === 'boolean')).toBe(true);
    // A flip in a field the answer does not depend on (a name, a date) leaves it as it was.
    const same = reads.filter((read) => read.found && Math.abs(read.seconds - 111694 / 30) < 1e-6);
    expect(same.length).toBeGreaterThan(reads.length / 2);
  });
});
