import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, readZip, unzipStream, zipWriter } from '../src/sim/zip.js';
import { scrubEmails } from './scrub.js';

/** A zip from the writer, as one piece. */
async function zipOf(files, at) {
  const zip = zipWriter(at);
  const parts = [];
  for (const [name, data, options] of files) parts.push(...(await zip.add(name, data, options)));
  parts.push(zip.end());
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

test('A zip written here reads back the same: text deflated, pictures stored', async () => {
  const story = JSON.stringify({ title: 'The Long Cruise', hours: Array.from({ length: 200 }, (_, n) => `Hour ${n}: nothing new on the Promenade.`) });
  const picture = Uint8Array.from({ length: 5000 }, (_, i) => (i * 37) % 256);
  const bytes = await zipOf([
    ['world.json', story],
    ['pictures/12.webp', picture],
    ['empty.txt', ''],
    ['café.txt', 'names in UTF-8'],
  ]);
  assert.ok(bytes.length < story.length, 'the text is compressed');
  const files = readZip(bytes);
  assert.deepEqual([...files.keys()], ['world.json', 'pictures/12.webp', 'empty.txt', 'café.txt']);
  assert.equal(await files.get('world.json').text(), story);
  assert.deepEqual(await files.get('pictures/12.webp').bytes(), picture);
  assert.equal(files.get('pictures/12.webp').size, 5000);
  assert.equal(await files.get('empty.txt').text(), '');
  // Also from an ArrayBuffer, as the page gets it from a file.
  assert.equal(await readZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).get('café.txt').text(), 'names in UTF-8');
});

test('A damaged zip is refused, not half read', async () => {
  const bytes = await zipOf([['a.txt', 'hello hello hello hello', { compress: false }]]);
  assert.throws(() => readZip(new Uint8Array(40)), /not a zip/);
  const broken = bytes.slice();
  broken[32 + 5] ^= 0xff; // inside the file's data
  await assert.rejects(() => readZip(broken).get('a.txt').bytes(), /damaged at a.txt/);
});

test('The checksum is the one every zip tool uses', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('Email addresses are taken out of what is downloaded', () => {
  assert.equal(scrubEmails('someone.name+tag@example.com: "A holiday liner" (claude)'), 'an admin: "A holiday liner" (claude)');
  assert.equal(scrubEmails('{"by":"a@b.co","detail":"sent by first.last@mail.example.org."}'), '{"by":"an admin","detail":"sent by an admin."}');
  assert.equal(scrubEmails('two: a@b.co, c@d.io'), 'two: an admin, an admin');
  assert.equal(scrubEmails('dev@localhost: "A village"'), 'an admin: "A village"');
  // What only looks a little like one stays as written.
  for (const text of ['meet me @ the Galley', 'a handle like @pip', 'rations @ 3 a day', 'no at sign here', '', 'x@y']) assert.equal(scrubEmails(text), text);
  // Long runs without an address cost one pass.
  const long = `${'a'.repeat(200_000)}@`;
  assert.equal(scrubEmails(long), long);
});

/** The bytes as a stream, in pieces of `size`. */
const streamOf = (bytes, size) =>
  new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
      controller.close();
    },
  });
async function namesAndSizes(stream) {
  const seen = [];
  for await (const file of unzipStream(stream)) seen.push([file.name, file.bytes.length]);
  return seen;
}

test('A zip is read as it arrives, however it is cut into pieces', async () => {
  const story = JSON.stringify(Array.from({ length: 300 }, (_, n) => `Hour ${n}: the same grey sea.`));
  const picture = Uint8Array.from({ length: 7000 }, (_, i) => (i * 91) % 256);
  const bytes = await zipOf([
    ['README.txt', 'read me'],
    ['ticks/000001.json', story],
    ['pictures/3.webp', picture],
    ['empty.json', ''],
  ]);
  const want = [['README.txt', 7], ['ticks/000001.json', story.length], ['pictures/3.webp', 7000], ['empty.json', 0]];
  for (const size of [1, 7, 1000, bytes.length]) assert.deepEqual(await namesAndSizes(streamOf(bytes, size)), want, `in pieces of ${size}`);
  const files = [];
  for await (const file of unzipStream(streamOf(bytes, 500))) files.push(file);
  assert.equal(files[1].text(), story);
  assert.deepEqual(files[2].bytes, picture);
});

test('A zip cut short, damaged or not a zip is refused as it arrives', async () => {
  const bytes = await zipOf([['a.json', '{"a":1}', { compress: false }], ['b.json', JSON.stringify({ b: 'b'.repeat(500) })]]);
  await assert.rejects(() => namesAndSizes(streamOf(new TextEncoder().encode('{"exportedAt":"2026-12-07"}'.repeat(4)), 16)), /not a zip/);
  await assert.rejects(() => namesAndSizes(streamOf(new Uint8Array(0), 16)), /not a zip/);
  // Cut inside the second file, and exactly after it (before the index).
  await assert.rejects(() => namesAndSizes(streamOf(bytes.slice(0, 60), 16)), /ends too early/);
  const index = bytes.length - 22 - 2 * 46 - 'a.json'.length - 'b.json'.length;
  await assert.rejects(() => namesAndSizes(streamOf(bytes.slice(0, index), 16)), /ends too early/);
  assert.equal((await namesAndSizes(streamOf(bytes.slice(0, index + 46), 16))).length, 2, 'the index has begun: every file was there');
  const broken = bytes.slice();
  broken[30 + 'a.json'.length + 2] ^= 0xff;
  await assert.rejects(() => namesAndSizes(streamOf(broken, 16)), /damaged at a.json/);
  // Sizes after the data (bit 3), as some tools write when they pack as they go.
  const repacked = bytes.slice();
  repacked[6] |= 0x08;
  await assert.rejects(() => namesAndSizes(streamOf(repacked, 16)), /packed again/);
});
