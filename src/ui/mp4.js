// A small MP4 writer: one H.264 track, index first, so the file plays while it loads.
const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const u16 = (...v) => Uint8Array.from(v.flatMap((n) => [(n >>> 8) & 255, n & 255]));
const u32 = (...v) => Uint8Array.from(v.flatMap((n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]));
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
};
const box = (type, ...parts) => {
  const body = join(parts);
  return join([u32(body.length + 8), text(type), body]);
};
const full = (type, flags, ...parts) => box(type, u32(flags), ...parts);
const UNIT = [u32(0x10000, 0, 0), u32(0, 0x10000, 0), u32(0, 0, 0x40000000)];

/** `samples`: [{ data, key }] in order, every one shown for 1/fps s; `avcC`: the decoder configuration the encoder gave. */
export function mp4({ samples, width, height, fps, avcC }) {
  const scale = fps * 512, each = 512, long = samples.length * each, keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const entry = box('avc1', new Uint8Array(6), u16(1), new Uint8Array(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff), box('avcC', new Uint8Array(avcC)), box('colr', text('nclx'), u16(1, 1, 1), new Uint8Array(1)));
  const moov = (offset) => box('moov',
    full('mvhd', 0, u32(0, 0, scale, long, 0x10000), u16(0x100, 0), u32(0, 0), ...UNIT, new Uint8Array(24), u32(2)),
    box('trak',
      full('tkhd', 3, u32(0, 0, 1, 0, long, 0, 0), u16(0, 0, 0, 0), ...UNIT, u32(width * 0x10000, height * 0x10000)),
      box('mdia',
        full('mdhd', 0, u32(0, 0, scale, long), u16(0x55c4, 0)),
        full('hdlr', 0, u32(0), text('vide'), new Uint8Array(12), text('Shadeland\0')),
        box('minf',
          full('vmhd', 1, u16(0, 0, 0, 0)),
          box('dinf', full('dref', 0, u32(1), full('url ', 1))),
          box('stbl',
            full('stsd', 0, u32(1), entry),
            full('stts', 0, u32(1, samples.length, each)),
            full('stss', 0, u32(keys.length, ...keys)),
            full('stsc', 0, u32(1, 1, samples.length, 1)),
            full('stsz', 0, u32(0, samples.length), u32(...samples.map((s) => s.data.length))),
            full('stco', 0, u32(1, offset)))))));
  const ftyp = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41')), size = samples.reduce((n, s) => n + s.data.length, 0);
  const index = moov(ftyp.length + moov(0).length + 8);
  return new Blob([ftyp, index, u32(size + 8), text('mdat'), ...samples.map((s) => s.data)], { type: 'video/mp4' });
}
