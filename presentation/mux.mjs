// Assemble un MP4 classique (H.264 + AAC) à partir des échantillons encodés par video.html.
const u8 = (...bytes) => Buffer.from(bytes);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const zeros = (n) => Buffer.alloc(n);
function box(type, ...parts) { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]); }
const full = (type, version, flags, ...parts) => box(type, u8(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255), ...parts);
const MATRIX = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32));
const desc = (tag, payload) => Buffer.concat([u8(tag, payload.length), payload]); // longueurs < 128 octets

function stbl(entry, samples, offsets, { sync, ctts } = {}) {
  const stts = []; for (const s of samples) { const last = stts.at(-1); if (last && last[1] === s.dur) last[0]++; else stts.push([1, s.dur]); }
  return box("stbl",
    full("stsd", 0, 0, u32(1), entry),
    full("stts", 0, 0, u32(stts.length), ...stts.flatMap(([n, d]) => [u32(n), u32(d)])),
    ...(ctts ? [full("ctts", 1, 0, u32(samples.length), ...samples.flatMap((s) => [u32(1), i32(s.cto)]))] : []),
    ...(sync ? [full("stss", 0, 0, u32(sync.length), ...sync.map(u32))] : []),
    full("stsz", 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.size))),
    full("stsc", 0, 0, u32(1), u32(1), u32(1), u32(1)),
    full("stco", 0, 0, u32(offsets.length), ...offsets.map(u32)),
  );
}
function trak({ id, scale, duration, movieDuration, handler, name, mediaHeader, stblBox, width = 0, height = 0, volume = 0 }) {
  return box("trak",
    full("tkhd", 0, 3, u32(0), u32(0), u32(id), u32(0), u32(movieDuration), zeros(8), u16(0), u16(0), u16(volume), u16(0), MATRIX, u32(width << 16), u32(height << 16)),
    box("mdia",
      full("mdhd", 0, 0, u32(0), u32(0), u32(scale), u32(duration), u16(0x55c4), u16(0)),
      full("hdlr", 0, 0, u32(0), Buffer.from(handler, "latin1"), zeros(12), Buffer.from(name + "\0", "latin1")),
      box("minf", mediaHeader, box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))), stblBox),
    ),
  );
}

/** meta : description envoyée par video.html ; data : échantillons vidéo puis audio, bout à bout */
export function mux(meta, data) {
  const MOVIE = 1000, VSCALE = meta.fps * 1000, ASCALE = meta.sampleRate;
  let pos = 0;
  const frameDur = VSCALE / meta.fps;
  // vidéo : ordre de décodage ; durée fixe d'une image ; décalage de composition si l'ordre diffère
  const video = meta.video.samples.map(([ts, key, size], i) => {
    const s = { size, key, data: data.subarray(pos, pos + size), dur: frameDur, t: ts / 1e6, cto: Math.round((ts / 1e6) * VSCALE) - i * frameDur };
    pos += size; return s;
  });
  const audio = meta.audio.samples.map(([ts, dur, size]) => {
    const s = { size, data: data.subarray(pos, pos + size), dur: Math.round((dur / 1e6) * ASCALE), t: ts / 1e6 };
    pos += size; return s;
  });
  const vDuration = video.length * frameDur, aDuration = audio.reduce((a, s) => a + s.dur, 0);
  const vMovie = Math.round((vDuration / VSCALE) * MOVIE), aMovie = Math.round((aDuration / ASCALE) * MOVIE);

  const avc1 = box("avc1", zeros(6), u16(1), zeros(16), u16(meta.width), u16(meta.height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff),
    box("avcC", Buffer.from(meta.video.description)));
  const asc = Buffer.from(meta.audio.description);
  const esds = full("esds", 0, 0, desc(0x03, Buffer.concat([u16(2), u8(0),
    desc(0x04, Buffer.concat([u8(0x40, 0x15), zeros(3), u32(160000), u32(128000), desc(0x05, asc)])),
    desc(0x06, u8(0x02))])));
  const mp4a = box("mp4a", zeros(6), u16(1), zeros(8), u16(1), u16(16), u16(0), u16(0), u32(meta.sampleRate << 16), esds);

  // mdat entrelacé par instant de présentation : lecture fluide même en flux
  const order = [...video.map((s) => ({ ...s, track: video })), ...audio.map((s) => ({ ...s, track: audio }))]
    .map((s, i) => ({ s, i })).sort((a, b) => a.s.t - b.s.t || a.i - b.i).map(({ s }) => s);
  const vSamples = video, aSamples = audio;
  const build = (vOff, aOff) => box("moov",
    full("mvhd", 0, 0, u32(0), u32(0), u32(MOVIE), u32(Math.max(vMovie, aMovie)), u32(0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(3)),
    trak({ id: 1, scale: VSCALE, duration: vDuration, movieDuration: vMovie, handler: "vide", name: "RIP-Advisor video", width: meta.width, height: meta.height,
      mediaHeader: full("vmhd", 0, 1, zeros(8)),
      stblBox: stbl(avc1, vSamples, vOff, { sync: vSamples.flatMap((s, i) => (s.key ? [i + 1] : [])), ctts: vSamples.some((s) => s.cto !== 0) }) }),
    trak({ id: 2, scale: ASCALE, duration: aDuration, movieDuration: aMovie, handler: "soun", name: "RIP-Advisor narration", volume: 0x100,
      mediaHeader: full("smhd", 0, 0, zeros(4)), stblBox: stbl(mp4a, aSamples, aOff) }),
  );
  const ftyp = box("ftyp", Buffer.from("isom", "latin1"), u32(512), Buffer.from("isomiso2avc1mp41", "latin1"));
  const moovSize = build(vSamples.map(() => 0), aSamples.map(() => 0)).length;
  let cursor = ftyp.length + moovSize + 8;
  const offsets = new Map();
  for (const s of order) { offsets.set(s.data, cursor); cursor += s.size; }
  const moov = build(vSamples.map((s) => offsets.get(s.data)), aSamples.map((s) => offsets.get(s.data)));
  const mdat = box("mdat", ...order.map((s) => s.data));
  return { file: Buffer.concat([ftyp, moov, mdat]), seconds: Math.max(vMovie, aMovie) / MOVIE, frames: video.length };
}
