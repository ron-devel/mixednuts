// Pictures: what Venice is told (and not told), and the real request code against the fake Venice.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startFakeVenice } from '../scripts/fake-venice.mjs';
import { placeholderBible } from './placeholder.js';
import { DEFAULT_IMAGE_MODEL, paint, pictureCost, picturePrompt, picturesWanted } from './venice.js';

const bible = placeholderBible('A fishing village the winter the lighthouse went dark');

test('a world wants a portrait per character and a picture per place', () => {
  const wanted = picturesWanted(bible);
  assert.equal(wanted.filter((w) => w.kind === 'portrait').length, bible.characters.length);
  assert.equal(wanted.filter((w) => w.kind === 'place').length, bible.places.length);
});

test('Venice gets the art style and looks, never secrets or minds', () => {
  const c = bible.characters[0];
  const portrait = picturePrompt(bible, { kind: 'portrait', subject: c.name });
  assert.ok(portrait.startsWith(bible.artStyle));
  assert.ok(portrait.includes(c.looks));
  assert.ok(!portrait.includes(c.secret));
  assert.ok(!portrait.includes(c.goal));
  const place = picturePrompt(bible, { kind: 'place', subject: bible.places[0].name });
  assert.match(place, /no people in focus/);
});

let fake;
let respond = () => null;
before(async () => {
  fake = await startFakeVenice({ respond: (r) => respond(r) });
});
after(() => fake.close());

test('painting: the request Venice gets, and the picture that comes back', async () => {
  respond = () => null;
  const { record, picture } = await paint({ apiKey: 'test-key', baseURL: fake.url }, bible, { kind: 'place', subject: bible.places[0].name });
  const { request, auth } = fake.calls.at(-1);
  assert.equal(auth, 'Bearer test-key');
  assert.equal(request.model, DEFAULT_IMAGE_MODEL);
  assert.deepEqual([request.width, request.height, request.return_binary, request.safe_mode], [1280, 720, true, true]);
  assert.equal(record.error, undefined);
  assert.equal(record.costUsd, pictureCost(DEFAULT_IMAGE_MODEL));
  assert.equal(picture.mime, 'image/png');
  assert.deepEqual([...picture.bytes.subarray(1, 4)], [80, 78, 71], 'PNG bytes');
});

test('painting fails softly: errors and content flags are recorded, nothing is kept', async () => {
  respond = () => ({ error: 402, message: 'Insufficient balance' });
  const broke = await paint({ apiKey: 'k', baseURL: fake.url }, bible, { kind: 'portrait', subject: bible.characters[0].name });
  assert.equal(broke.picture, undefined);
  assert.equal(broke.record.error, 'Venice error 402: Insufficient balance');
  assert.equal(broke.record.costUsd, undefined, 'a failed picture costs nothing');

  respond = () => ({ violation: true });
  const flagged = await paint({ apiKey: 'k', baseURL: fake.url }, bible, { kind: 'portrait', subject: bible.characters[0].name });
  assert.equal(flagged.picture, undefined);
  assert.match(flagged.record.error, /content policy/);

  const unreachable = await paint({ apiKey: 'k', baseURL: 'http://127.0.0.1:9/api/v1' }, bible, { kind: 'portrait', subject: bible.characters[0].name });
  assert.match(unreachable.record.error, /^Venice unreachable/);
});
