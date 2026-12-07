// The world's map: reading the text plan (src/sim/plan.js), and asking Claude for one.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startFakeClaude } from '../scripts/fake-claude.mjs';
import { readPlan, routeOn } from '../src/sim/plan.js';
import { claudeMinds } from './claude.js';
import { PLACEHOLDER_MAP, placeholderBible } from './placeholder.js';
import { BIBLE_SYSTEM, mapPrompt } from './prompts.js';

const PLACES = ['the harbour', 'the square', 'the hut'];
const MAP = `
  ~~~~~~~~
  AAAA~~~~
  AAAA....BBBBB
     .    BBBBB
     .
     ......
          .
          CC
`;

test('a map is read into places, paths and water, wherever it is indented', () => {
  const plan = readPlan(MAP, PLACES);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual([plan.cols, plan.rows], [13, 8]);
  assert.equal(plan.at(0, 1), 'the harbour');
  assert.equal(plan.at(4, 2), '.');
  assert.equal(plan.at(5, 0), '~');
  assert.equal(plan.at(0, 4), '');
  assert.equal(plan.at(99, 99), '', 'off the map is nothing');
  assert.equal(plan.places['the harbour'].cells.length, 8);
  assert.deepEqual(plan.places['the harbour'].mid, [1.5, 1.5]);
  assert.deepEqual([plan.places['the hut'].x0, plan.places['the hut'].y0, plan.places['the hut'].x1], [8, 7, 9]);
  assert.equal(plan.walkable(5, 0), false, 'nobody walks on water');
});

test('the way between two places follows the path, not the crow', () => {
  const plan = readPlan(MAP, PLACES);
  const way = routeOn(plan, plan.places['the harbour'].centre, plan.places['the hut'].centre);
  assert.deepEqual(way[0], plan.places['the harbour'].centre);
  assert.deepEqual(way.at(-1), plan.places['the hut'].centre);
  assert.ok(way.every(([x, y]) => plan.walkable(x, y)));
  assert.ok(way.length > 10, 'the hut is a walk away');
  assert.equal(routeOn(plan, [0, 4], [1, 1]), null, 'no way from nowhere');
});

test('a map that cannot be used says why', () => {
  const missing = readPlan('AA..BB', PLACES);
  assert.equal(missing.ok, false);
  assert.match(missing.problems.join(' '), /C \(the hut\) is not on the map/);

  const apart = readPlan('AA BB\n\nCC', PLACES);
  assert.equal(apart.ok, true, 'usable: people walk straight across');
  assert.match(apart.problems.join(' '), /B \(the square\) can't be walked to from A/);

  const pieces = readPlan('AA.BB.A\n..CC...', PLACES);
  assert.match(pieces.problems.join(' '), /A \(the harbour\) is drawn in 2 separate pieces/);
  assert.equal(pieces.places['the harbour'].cells.length, 2, 'the largest piece is kept');

  assert.equal(readPlan('', PLACES).ok, false);
  assert.equal(readPlan(undefined, PLACES).ok, false, 'a world from before maps');
  assert.equal(readPlan(`${'A'.repeat(40)}BC`, PLACES).ok, false, 'too wide');
  assert.equal(readPlan('```\nAA.BB.CC\n```', PLACES).ok, true, 'a code fence around it is ignored');
});

test('the placeholder world has a map of its own', () => {
  const bible = placeholderBible('A fishing village');
  const plan = readPlan(bible.map, bible.places.map((p) => p.name));
  assert.equal(bible.map, PLACEHOLDER_MAP);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.problems, []);
});

let fake;
let respond = () => null;
before(async () => {
  fake = await startFakeClaude({ respond: (r) => respond(r) });
});
after(() => fake.close());

test('Claude is asked for a map with the places by letter, and told what was wrong with the last one', async () => {
  assert.match(BIBLE_SYSTEM, /Every place is a block of its letter/, 'new worlds get their map with the bible');
  const bible = placeholderBible('A fishing village');
  respond = ({ kind }) => (kind === 'map' ? { map: 'AA..BB\n.....\nCC..DD' } : null);
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  const { record, result } = await minds.drawMap({ bible, problems: ['D (the lighthouse path) is not on the map.'], previous: 'AA.BB.CC' });
  assert.equal(record.error, undefined);
  assert.equal(result.map, 'AA..BB\n.....\nCC..DD');
  const prompt = mapPrompt({ bible, problems: ['D (the lighthouse path) is not on the map.'], previous: 'AA.BB.CC' });
  assert.match(prompt, /A\. the harbour: /);
  assert.match(prompt, /D\. the lighthouse path: /);
  assert.match(prompt, /Your last drawing had problems:\n- D \(the lighthouse path\) is not on the map\./);
  assert.ok(!mapPrompt({ bible }).includes('last drawing'));
  assert.ok(!prompt.includes(bible.characters[0].secret), 'the map needs no secrets');
});
