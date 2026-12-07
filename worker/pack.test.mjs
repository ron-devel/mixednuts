import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, readZip, zipWriter } from '../src/sim/zip.js';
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
