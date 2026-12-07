// A small zip writer and reader, for the replay pack: text is deflated, pictures are stored as they are.
// The Worker writes a pack entry by entry (so it can be streamed); the replay page reads one. Any unzip opens it.
// No dependencies: CompressionStream does the deflating, in the Worker, the browser and Node alike.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function through(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}
const deflate = (bytes) => through(bytes, new CompressionStream('deflate-raw'));
const inflate = (bytes) => through(bytes, new DecompressionStream('deflate-raw'));

/**
 * Writes a zip a piece at a time. `add` gives the bytes of one file (its header, then its data) to send on;
 * `end` gives the index that closes the zip. Under 4 GB and 65,535 files (no zip64).
 */
export function zipWriter(at = new Date()) {
  const entries = [];
  let offset = 0;
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  return {
    /** A file: `data` as text or bytes. Text compresses well; pictures are already compressed. */
    async add(name, data, { compress = typeof data === 'string' } = {}) {
      const raw = typeof data === 'string' ? encoder.encode(data) : data;
      const packed = compress ? await deflate(raw) : raw;
      const nameBytes = encoder.encode(name);
      const entry = { nameBytes, method: compress ? 8 : 0, crc: crc32(raw), packed: packed.length, size: raw.length, offset };
      const header = new Uint8Array(30 + nameBytes.length);
      const v = new DataView(header.buffer);
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true); // version needed
      v.setUint16(6, 0x0800, true); // names in UTF-8
      v.setUint16(8, entry.method, true);
      v.setUint16(10, time, true);
      v.setUint16(12, date, true);
      v.setUint32(14, entry.crc, true);
      v.setUint32(18, entry.packed, true);
      v.setUint32(22, entry.size, true);
      v.setUint16(26, nameBytes.length, true);
      header.set(nameBytes, 30);
      entries.push(entry);
      offset += header.length + packed.length;
      return packed.length ? [header, packed] : [header];
    },
    end() {
      const size = entries.reduce((n, e) => n + 46 + e.nameBytes.length, 0);
      const out = new Uint8Array(size + 22);
      const v = new DataView(out.buffer);
      let at = 0;
      for (const e of entries) {
        v.setUint32(at, 0x02014b50, true);
        v.setUint16(at + 4, 20, true); // made by
        v.setUint16(at + 6, 20, true); // version needed
        v.setUint16(at + 8, 0x0800, true);
        v.setUint16(at + 10, e.method, true);
        v.setUint16(at + 12, time, true);
        v.setUint16(at + 14, date, true);
        v.setUint32(at + 16, e.crc, true);
        v.setUint32(at + 20, e.packed, true);
        v.setUint32(at + 24, e.size, true);
        v.setUint16(at + 28, e.nameBytes.length, true);
        v.setUint32(at + 42, e.offset, true);
        out.set(e.nameBytes, at + 46);
        at += 46 + e.nameBytes.length;
      }
      v.setUint32(at, 0x06054b50, true);
      v.setUint16(at + 8, entries.length, true);
      v.setUint16(at + 10, entries.length, true);
      v.setUint32(at + 12, size, true);
      v.setUint32(at + 16, offset, true);
      return out;
    },
  };
}

/**
 * Reads a zip held in memory: a Map from each file's name to { size, bytes(), text() }. Understands what
 * zipWriter writes and what ordinary zip tools make of it (stored and deflated files); throws on anything else.
 */
export function readZip(buffer) {
  const all = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const v = new DataView(all.buffer, all.byteOffset, all.byteLength);
  let end = all.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This is not a zip file');
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (at + 46 > all.length || v.getUint32(at, true) !== 0x02014b50) throw new Error('The zip file is damaged');
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    const packed = v.getUint32(at + 20, true);
    const size = v.getUint32(at + 24, true);
    const nameLength = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = decoder.decode(all.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    const bytes = async () => {
      if (local + 30 > all.length || v.getUint32(local, true) !== 0x04034b50) throw new Error(`The zip file is damaged at ${name}`);
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const data = all.subarray(start, start + packed);
      if (method !== 0 && method !== 8) throw new Error(`${name} is packed in a way this page can't read`);
      const raw = method === 8 ? await inflate(data) : data;
      if (raw.length !== size || crc32(raw) !== crc) throw new Error(`The zip file is damaged at ${name}`);
      return raw;
    };
    files.set(name, { size, bytes, text: async () => decoder.decode(await bytes()) });
  }
  return files;
}

/** The most one file inside a zip may hold when read as it arrives (a batch of hours, a picture): 64 MB. */
const MOST = 64 * 1024 * 1024;

/**
 * Reads a zip as it arrives, without holding it whole: gives each file in the order it was written, as
 * { name, bytes, text() }, checked against its checksum. For zips as zipWriter writes them (each file's size
 * stands before it); a zip repacked by a tool that puts the sizes after the data is refused. It ends at the
 * zip's index, so a file cut short on the way throws instead of ending early.
 */
export async function* unzipStream(stream) {
  const reader = stream.getReader();
  const chunks = [];
  let have = 0;
  let over = false;
  /** The next `n` bytes (fewer only where the stream ends). */
  async function take(n) {
    while (have < n && !over) {
      const { done, value } = await reader.read();
      if (done) over = true;
      else if (value?.length) (chunks.push(value), (have += value.length));
    }
    const out = new Uint8Array(Math.min(n, have));
    let at = 0;
    while (at < out.length) {
      const chunk = chunks[0];
      const part = Math.min(chunk.length, out.length - at);
      out.set(chunk.subarray(0, part), at);
      at += part;
      if (part === chunk.length) chunks.shift();
      else chunks[0] = chunk.subarray(part);
    }
    have -= out.length;
    return out;
  }
  let files = 0;
  let finished = false;
  try {
    for (;;) {
      const head = await take(30);
      const v = new DataView(head.buffer);
      const signature = head.length >= 4 ? v.getUint32(0, true) : 0;
      if (files && (signature === 0x02014b50 || signature === 0x06054b50)) break; // the index: every file has been read
      if (signature !== 0x04034b50) throw new Error(!files ? 'This is not a zip file' : head.length < 30 ? 'The zip file ends too early' : 'The zip file is damaged');
      if (head.length < 30) throw new Error('The zip file ends too early');
      const method = v.getUint16(8, true);
      const crc = v.getUint32(14, true);
      const packed = v.getUint32(18, true);
      const size = v.getUint32(22, true);
      const name = decoder.decode(await take(v.getUint16(26, true)));
      await take(v.getUint16(28, true));
      if (v.getUint16(6, true) & 0x08) throw new Error("This zip was packed again by another tool and can't be read as it arrives: use the file as it was downloaded");
      if (method !== 0 && method !== 8) throw new Error(`${name} is packed in a way this can't read`);
      if (packed > MOST || size > MOST) throw new Error(`${name} is too big`);
      const data = await take(packed);
      if (data.length !== packed) throw new Error('The zip file ends too early');
      const raw = method === 8 ? await inflate(data).catch(() => null) : data;
      if (!raw || raw.length !== size || crc32(raw) !== crc) throw new Error(`The zip file is damaged at ${name}`);
      files++;
      yield { name, bytes: raw, text: () => decoder.decode(raw) };
    }
    // The index itself isn't needed: read to the end, so the sender is heard out.
    chunks.length = 0;
    while (!over) over = (await reader.read()).done;
    finished = true;
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
  }
}
