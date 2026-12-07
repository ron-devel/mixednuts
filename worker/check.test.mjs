// Looking a world over: the bible's check, the dry run with the rules alone, and the health of a running world.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBible, daysOfSupply, dryRun, healthOf } from './check.js';
import { placeholderBible } from './placeholder.js';
import { harmfulNeeds, initialState } from './rules.js';

/** The placeholder village with 40 loaves in the stores and one in every pocket, so the sums are known. */
const village = (change = {}) => {
  const bible = placeholderBible('check');
  return {
    ...bible,
    resources: bible.resources.map((r) => (r.name === 'bread' ? { ...r, worldStock: 40 } : r)),
    characters: bible.characters.map((c) => ({ ...c, holdings: [{ resource: 'bread', amount: 1 }] })),
    ...change,
  };
};

test('a sound bible has nothing to put right, and says how long the food lasts', () => {
  const bible = village();
  const { fix, notes, dry } = checkBible(bible);
  assert.deepEqual(fix, []);
  // 4 people use (4 × 17 + 2 × 7) / 30 loaves a day each, about 11 between them; there are 40 + 4 loaves.
  const state = initialState(bible);
  assert.equal(Math.round(daysOfSupply(bible, state, harmfulNeeds(state, bible)[0]) * 10) / 10, 4);
  assert.deepEqual(dry.deaths, []);
  assert.deepEqual(dry.poorly, []);
  assert.ok(notes.includes('bread: about 4 days for the 4 who need it.'), JSON.stringify(notes));

  // The placeholder village as it comes: a day of bread, which the check says is too little.
  assert.match(checkBible(placeholderBible('check')).fix.join(' '), /bread would last about \d(\.\d)? days .* starves before the story starts/);
});

test('the check finds names that match nothing, stores for months and stores for hours', () => {
  const bible = village();
  bible.characters[0].location = 'the moon';
  bible.characters[0].holdings = [{ resource: 'cheese', amount: 2 }];
  bible.characters[1].conditions = ['cursed'];
  bible.resources[0].worldStock = 900;
  bible.resources.push({ name: 'tonic', unit: 'bottle', description: '', worldStock: 3, relieves: 'nerves', perUnit: 10 });
  bible.worldNeeds = [{ name: 'Thirst for blood', description: '', perHour: 5, start: 40, harm: 2, onlyWith: 'undead' }];
  bible.conditions = [{ name: 'bitten', description: '', hidden: true, healthPerHour: 0, hours: 12, then: 'a ghoul' }];
  const { fix, notes } = checkBible(bible);
  const has = (list, re) => assert.ok(list.some((x) => re.test(x)), `${re} in ${JSON.stringify(list, null, 1)}`);
  has(fix, /starts at "the moon", which is not one of the places/);
  has(fix, /carries "cheese", which is not one of the resources/);
  has(fix, /starts as "cursed", which is not one of the conditions/);
  has(fix, /tonic relieves "nerves", which this world doesn't track/);
  has(fix, /only for people who are "undead", which is not one of the conditions: as written everyone feels it/);
  has(fix, /"bitten" is followed by "a ghoul", which is not one of the conditions/);
  has(fix, /bread would last about \d+ days for the 4 who need it: nothing presses\. Size .* \(about \d+% of what is there now\)/);
  has(notes, /Nothing relieves Thirst for blood: whoever feels it \(4 at the start\) dies about \d+ days in/);

  const bare = village();
  bare.resources[0].worldStock = 0;
  bare.characters.forEach((c) => (c.holdings = []));
  bare.resources[1] = { ...bare.resources[1], relieves: 'hunger', perUnit: 30, worldStock: 1 };
  has(checkBible(bare).fix, /coins would last about 0\.\d days .* the world starves before the story starts/);
});

test('nothing coming due is worth knowing, and so is a meter that will', () => {
  const far = village({ countdowns: [{ name: 'The thaw', days: 40, description: '' }] });
  assert.ok(checkBible(far).notes.some((n) => /nearest thing to come due is The thaw, in 40 days/.test(n)));
  const none = village({ countdowns: [] });
  assert.ok(checkBible(none).notes.some((n) => /Nothing in this world comes due/.test(n)));
  const meter = village({ countdowns: [], meters: [{ name: 'The flood', description: '', start: 40, perDay: 10, atFull: 'The village drowns.', atEmpty: '' }] });
  assert.ok(!checkBible(meter).notes.some((n) => /comes due|come due/.test(n)), 'six days to the flood');
});

test('the dry run: who dies of arithmetic in the first two days', () => {
  const bible = village({
    worldNeeds: [{ name: 'Cold', description: 'It gets into the bones.', perHour: 10, start: 50, harm: 10, onlyWith: '' }],
    conditions: [{ name: 'poisoned', description: '', hidden: true, healthPerHour: 0, hours: 30, then: 'dead' }],
  });
  bible.characters[0].conditions = ['poisoned'];
  const dry = dryRun(bible);
  assert.equal(dry.deaths.length, 4);
  assert.ok(dry.deaths.every((d) => d.cause === 'cold' && d.hour <= 24));
  const { fix } = checkBible(bible);
  assert.ok(fix.some((x) => /With nobody doing anything, \w+ dies of cold \d+ hours in \(Day \d, \d\d:00\)\. That is before anyone can act/.test(x)));

  const slow = village({ conditions: bible.conditions });
  slow.characters[0].conditions = ['poisoned'];
  const later = checkBible(slow);
  assert.deepEqual(later.dry.deaths.map((d) => [d.hour, d.cause]), [[30, 'poisoned']]);
  assert.ok(later.notes.some((n) => /dies of poisoned 30 hours in/.test(n)), 'after the first day it is the story\'s business');
  assert.ok(!later.fix.some((n) => /poisoned/.test(n)));
});

test('the health of a running world: refusals, standstill, feelings, danger and cost, with flags in words', () => {
  const bible = village();
  const state = initialState(bible);
  const [a, b, c, d] = Object.keys(state.characters);
  for (const name of [a, b, c, d]) state.characters[name].location = 'the square';
  state.characters[a].needs = { hunger: 100, health: 40 };
  state.characters[b].status = 'dead';
  state.characters[b].died = { at: 'Day 2, 04:00', cause: 'hunger' };
  state.characters[c].goals.long = 'Something new.';
  state.characters[c].goals.today = 'Bake.';
  state.stock.bread = 0;
  for (const name of [a, b, c, d]) state.characters[name].holdings.bread = 0;
  const hour = (n, extra = {}) => ({
    n,
    salience: 2,
    summary: 'x',
    detail: {
      decisions: { [a]: {} },
      applied: [
        { type: 'feeling', character: a, target: c, key: 'trust', amount: 2 },
        { type: 'move', character: a, target: 'the square' },
        { type: 'use', character: a, key: 'bread', amount: 1, text: 'eats along the way' },
      ],
      rejected: n % 2 ? [{ effect: {}, why: `${a} has no bread, and the common stores have none` }] : [],
      ...extra,
    },
  });
  const ticks = [...Array.from({ length: 14 }, (_, i) => hour(i + 1)), { n: 15, salience: 0, summary: 'Everyone sleeps.', detail: { decisions: {} } }];
  const calls = [{ purpose: 'narrator', n: 14, usd: 0.35 }, { purpose: `mind of ${a}`, n: 14, usd: 0.02 }, { purpose: `mind of ${c}`, n: 14, usd: 0.015 }, { purpose: 'moment: 3', n: 2, usd: 0.12 }, { purpose: 'bible, revised', n: 1, usd: 0.4 }];
  const h = healthOf({ bible, state, ticks, calls, hoursTotal: 90 });
  assert.deepEqual(h.hours, { total: 90, looked: 15, told: 14 });
  assert.deepEqual([h.refusals.sent, h.refusals.refused, h.refusals.share], [35, 7, 0.2]);
  assert.equal(h.refusals.why[0].why, 'someone has no …');
  assert.deepEqual(h.pacing, { quietNow: 14, quietShare: 1 });
  assert.deepEqual(h.feelings, { moves: 14, bySize: { 2: 14 }, byAspect: { trust: 14 } });
  assert.deepEqual(h.movement, { perToldHour: 1, biggestGroup: 3, alive: 3, places: 1 });
  assert.deepEqual(h.danger, [`${a}: hunger 100, health 40`]);
  assert.deepEqual(h.dead, [`${b} (hunger)`]);
  assert.deepEqual(h.supplies, [{ need: 'hunger', what: 'bread', days: 0 }]);
  assert.deepEqual(h.goals, { noPlan: [a, d], changed: [c] });
  assert.deepEqual(h.cost, { total: 0.91, byKind: { narrator: { n: 14, usd: 0.35 }, minds: { n: 28, usd: 0.035 }, pictures: { n: 2, usd: 0.12 }, bible: { n: 1, usd: 0.4 } }, perToldHour: 0.0275 });
  const flagged = (re) => assert.ok(h.flags.some((f) => re.test(f)), `${re} in ${JSON.stringify(h.flags, null, 1)}`);
  flagged(/The rules refuse 20% of what the narrator sends \(mostly: someone has no …\)/);
  flagged(/The last 14 told hours changed little/);
  flagged(/100% of the changes of feeling are trust/);
  flagged(/No feeling has moved by 3 or more/);
  flagged(/Everyone alive is in the same place/);
  flagged(/In danger: .*: hunger 100, health 40\./);
  flagged(/Only about 0 days of bread left/);

  // A world that is doing fine has nothing to flag.
  const fine = initialState(bible);
  const good = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, salience: 8, summary: 'x', detail: { decisions: { [a]: {} }, applied: [{ type: 'feeling', character: a, target: c, key: 'trust', amount: 3 }], rejected: [] } }));
  assert.deepEqual(healthOf({ bible, state: fine, ticks: good }).flags, []);
});
