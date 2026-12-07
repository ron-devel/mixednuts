// Pictures: what Venice is told (and not told), and the real request code against the fake Venice.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startFakeVenice } from '../scripts/fake-venice.mjs';
import { placeholderBible } from './placeholder.js';
import { DEFAULT_EDIT_MODEL, DEFAULT_IMAGE_MODEL, HOUSE_STYLE, paint as paintOne, paintMoment, pictureCost, picturePrompt, picturesWanted } from './venice.js';

const paint = Object.assign(paintOne, { moment: paintMoment });

const bible = placeholderBible('A fishing village the winter the lighthouse went dark');

test('a world wants a portrait per character and a picture per place', () => {
  const wanted = picturesWanted(bible);
  assert.equal(wanted.filter((w) => w.kind === 'portrait').length, bible.characters.length);
  assert.equal(wanted.filter((w) => w.kind === 'place').length, bible.places.length);
});

test('Venice gets the house style and looks, never secrets or minds', () => {
  const c = bible.characters[0];
  const portrait = picturePrompt(bible, { kind: 'portrait', subject: c.name });
  assert.ok(portrait.startsWith(HOUSE_STYLE), 'one look for every world, whatever its bible says');
  assert.ok(!portrait.includes(bible.artStyle));
  assert.match(portrait, /not a page of panels/);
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

test('a moment is drawn from the place and the portraits, so faces stay the same', async () => {
  respond = () => null;
  const [a, b] = bible.characters.map((c) => c.name);
  const moment = { scene: `${a} hands ${b} a loaf in the rain.`, people: [a, b], place: bible.places[0].name };
  const png = (n) => ({ mime: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, n]) });
  const refs = [{ label: `the place: ${moment.place}`, ...png(1) }, { label: `portrait of ${a}`, ...png(2) }, { label: `portrait of ${b}`, ...png(3) }];
  const { record, picture } = await paint.moment({ apiKey: 'k', baseURL: fake.url }, bible, moment, refs, 'hour 12');
  const { path, request } = fake.calls.at(-1);
  assert.equal(path, '/api/v1/image/multi-edit');
  assert.equal(request.modelId, DEFAULT_EDIT_MODEL);
  assert.equal(request.images.length, 3);
  assert.ok(request.images[0].startsWith('data:image/png;base64,iVBOR'));
  assert.match(request.prompt, /Input pictures, in order: 1\. the place: .*; 2\. portrait of /);
  assert.ok(!request.prompt.includes(bible.characters[0].secret));
  assert.equal(record.costUsd, pictureCost(DEFAULT_EDIT_MODEL, 3));
  assert.equal(picture.kind, 'moment');

  await paint.moment({ apiKey: 'k', baseURL: fake.url }, bible, { ...moment, people: [] }, [], 'hour 13');
  assert.equal(fake.calls.at(-1).path, '/api/v1/image/generate', 'nothing to draw from: a plain picture');
});

test('a moment refused with five input pictures is asked for again with three', async () => {
  respond = (request) => (request.images?.length > 3 ? { error: 400, message: 'Too many input images' } : null);
  const names = ['Ada', 'Tom', 'Bea', 'Sam'];
  const png = (n) => ({ mime: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, n]) });
  const refs = [{ label: 'the place', ...png(0) }, ...names.map((n, i) => ({ label: `portrait of ${n}`, ...png(i + 1) }))];
  const before = fake.calls.length;
  const { record, picture } = await paint.moment({ apiKey: 'k', baseURL: fake.url }, bible, { scene: 'A crowd.', people: [], place: '' }, refs, 'hour 20');
  assert.deepEqual(fake.calls.slice(before).map((c) => c.request.images.length), [5, 3]);
  assert.equal(picture.kind, 'moment');
  assert.deepEqual(record.request.references, ['the place', 'portrait of Ada', 'portrait of Tom']);
  assert.equal(record.costUsd, pictureCost(DEFAULT_EDIT_MODEL, 3));
});

test('a refusal is final for that subject; a busy or broken Venice is tried again later', async () => {
  const { failureOf } = await import('./venice.js');
  const want = { kind: 'portrait', subject: bible.characters[0].name };
  respond = () => ({ error: 400, message: 'Content not allowed' });
  assert.equal(failureOf((await paint({ apiKey: 'k', baseURL: fake.url }, bible, want)).record), 'declined');
  respond = () => ({ violation: true });
  assert.equal(failureOf((await paint({ apiKey: 'k', baseURL: fake.url }, bible, want)).record), 'declined');
  respond = () => ({ error: 429, message: 'Slow down' });
  assert.equal(failureOf((await paint({ apiKey: 'k', baseURL: fake.url }, bible, want)).record), 'passing');
  respond = () => ({ error: 503 });
  assert.equal(failureOf((await paint({ apiKey: 'k', baseURL: fake.url }, bible, want)).record), 'passing');
  respond = () => ({ error: 402, message: 'Insufficient balance' });
  assert.equal(failureOf((await paint({ apiKey: 'k', baseURL: fake.url }, bible, want)).record), 'account');
  assert.equal(failureOf((await paint({ apiKey: 'k', baseURL: 'http://127.0.0.1:9/api/v1' }, bible, want)).record), 'passing');
});
