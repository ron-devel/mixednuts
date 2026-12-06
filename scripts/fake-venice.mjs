// A fake Venice.ai: answers POST /api/v1/image/generate and /image/multi-edit with a small real PNG (one colour per prompt), so
// tests and local runs paint pictures for free. `respond(request)` may give { error: status, message } or
// { violation: true } instead of a picture.
import { createServer } from 'node:http';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** A solid-colour PNG, `width` × `height`. */
export function solidPng(width, height, [r, g, b]) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

const colourOf = (text) => {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return [h & 0xff, (h >>> 8) & 0xff, (h >>> 16) & 0xff].map((c) => 60 + (c % 160));
};

export async function startFakeVenice({ respond = () => null, port = 0 } = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    if (req.method !== 'POST' || !['/api/v1/image/generate', '/api/v1/image/multi-edit'].includes(req.url)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Not found' }));
    }
    const request = JSON.parse(body);
    calls.push({ path: req.url, request, auth: req.headers.authorization });
    const special = await respond(request);
    if (special?.error) {
      res.writeHead(special.error, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: special.message ?? 'Fake failure' }));
    }
    const small = request.width > request.height || request.aspect_ratio === '16:9' ? [64, 36] : [48, 48];
    res.writeHead(200, { 'content-type': 'image/png', 'x-venice-is-content-violation': special?.violation ? 'true' : 'false', 'x-venice-is-blurred': 'false' });
    res.end(solidPng(...small, colourOf(request.prompt)));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/api/v1`;
  return { url, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}
