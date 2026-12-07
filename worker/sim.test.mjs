// The simulation: the world's rules, the placeholder minds, and whole hours played through the real Claude
// code against the fake Claude (scripts/fake-claude.mjs), where we decide what everyone does.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { defaultResponder, startFakeClaude } from '../scripts/fake-claude.mjs';
import { BIBLE_MODEL, CHARACTER_MODEL, NARRATOR_MODEL, claudeMinds } from './claude.js';
import { placeholderBible, placeholderMinds } from './placeholder.js';
import { FULL_DAYS, bibleText, characterSystem, narratorPrompt, narratorSystem, perceptionPrompt, storySoFar } from './prompts.js';
import { randomFrom } from './rng.js';
import { applyEffects, eatAlongTheWay, initialState, match, passHour, trackedNeeds } from './rules.js';
import { publicSnapshot, snapshotOf } from './timeline.js';
import { runHour } from './sim.js';
import { changesOf, salienceOf, voicesOf } from './timeline.js';

const NO_MOMENT = { picture: false, scene: '', people: [] };

/** A tiny hand-written world: two people, one loaf between them, and no body needs unless asked for. */
const tinyBible = (needs = []) => ({
  title: 'Two at the lighthouse',
  premise: 'Two keepers, one winter.',
  setting: 'A rock in the sea.',
  tone: 'Tense.',
  gameMasterStyle: 'Harsh but fair.',
  artStyle: 'Ink and wash.',
  places: [{ name: 'the lamp room', description: 'Up top.' }, { name: 'the kitchen', description: 'Down below.' }],
  needs,
  worldNeeds: [],
  conditions: [],
  meters: [],
  things: [],
  resources: [
    { name: 'bread', unit: 'loaf', description: 'Stale.', worldStock: 1, relieves: 'hunger', perUnit: 30, keptAt: '' },
    { name: 'oil', unit: 'can', description: 'For the lamp.', worldStock: 3, relieves: 'none', perUnit: 0, keptAt: '' },
  ],
  drives: ['pride', 'fear'],
  countdowns: [{ name: 'The relief boat', days: 1, description: 'Someone comes to take over.' }],
  characters: [
    { name: 'Ada', role: 'the head keeper', personality: 'Stern.', looks: 'Grey bun, oilskin.', goal: 'Keep the light lit.', secret: 'She is going blind.', location: 'the lamp room', conditions: [], holdings: [{ resource: 'bread', amount: 2 }], drives: [{ name: 'pride', value: 8 }] },
    { name: 'Tom', role: 'the new keeper', personality: 'Hungry.', looks: 'Thin, young.', goal: 'Take her job.', secret: 'He lied to get here.', location: 'the kitchen', conditions: [], holdings: [], drives: [] },
  ],
  bonds: [{ from: 'Tom', to: 'Ada', aspect: 'resentment', value: 2, why: 'She mocks him.' }],
});

test('a world starts from its bible: places, belongings, drives, bonds, stores', () => {
  const s = initialState(tinyBible());
  assert.deepEqual(s.needs, []);
  assert.deepEqual(s.characters.Ada.needs, {});
  assert.equal(s.characters.Ada.holdings.bread, 2);
  assert.equal(s.characters.Ada.drives.pride, 8);
  assert.equal(s.characters.Tom.drives.pride, 5, 'unlisted drives start in the middle');
  assert.equal(s.characters.Tom.feelings.Ada.resentment, 2);
  assert.deepEqual(s.stock, { bread: 1, oil: 3 });
});

test('body needs are tracked only when the bible asks, and bring health with them', () => {
  assert.deepEqual(trackedNeeds(tinyBible()), []);
  assert.deepEqual(trackedNeeds(tinyBible(['hunger'])), ['hunger', 'health']);
  assert.deepEqual(trackedNeeds(tinyBible(['Energy', 'nonsense'])), ['energy', 'health']);
  const bible = tinyBible();
  const s = initialState(bible);
  assert.doesNotMatch(perceptionPrompt({ state: s, name: 'Tom', tick: 1 }), /hunger|Your body/);
  const { rejected } = applyEffects(s, bible, [{ type: 'need', character: 'Tom', key: 'hunger', amount: 10 }]);
  assert.equal(rejected[0].why, 'this world does not track that need');
});

test('effects follow the rules: nobody gives what they lack, and one hour moves a feeling by 5 at most', () => {
  const bible = tinyBible();
  const s = initialState(bible);
  const { applied, rejected } = applyEffects(s, bible, [
    { type: 'give', character: 'tom', target: 'Ada', key: 'bread', amount: 1 },
    { type: 'give', character: 'Ada', target: 'Tom', key: 'BREAD', amount: 5 },
    { type: 'feeling', character: 'Tom', target: 'Ada', key: 'resentment', amount: 9 },
    { type: 'move', character: 'Tom', target: 'the moon' },
    { type: 'take', character: 'Ada', key: 'oil', amount: 10 },
    { type: 'world', key: 'oil', amount: -50 },
    { type: 'countdown', key: 'the relief boat', amount: 3 },
    { type: 'fly', character: 'Tom' },
  ]);
  assert.deepEqual(rejected.map((r) => r.why), ['Tom has no bread', 'unknown place', 'unknown type']);
  assert.equal(s.characters.Tom.holdings.bread, 2, 'gives at most what Ada had');
  assert.equal(s.characters.Tom.feelings.Ada.resentment, 7, '+5 at most per hour');
  assert.equal(s.characters.Ada.holdings.oil, 3, 'takes at most what the stores had');
  assert.equal(s.stock.oil, 0, 'stores never go below zero');
  assert.equal(s.countdowns[0].days, 4);
  assert.equal(applied.length, 5);
});

test('names as the narrator writes them: titles, first names, plurals, but only when one name fits', () => {
  const people = ['Dr. Mbali Okonkwo', 'Pip Sato', 'Ruth Abernathy', 'Rufus Sato'];
  assert.equal(match(people, 'Mbali Okonkwo'), 'Dr. Mbali Okonkwo');
  assert.equal(match(people, 'mbali'), 'Dr. Mbali Okonkwo');
  assert.equal(match(people, 'Dr Okonkwo'), 'Dr. Mbali Okonkwo');
  assert.equal(match(people, 'Sato'), '', 'two Satos: no guessing');
  assert.equal(match(people, 'Nobody'), '');
  assert.equal(match(['Ration Bricks', 'Medical Doses'], 'brick'), 'Ration Bricks');
  assert.equal(match(['Ration Bricks', 'Medical Doses'], 'medical dose'), 'Medical Doses');
  assert.equal(match(['The Bridge', 'The Starlight Casino'], 'the casino'), 'The Starlight Casino');
  assert.equal(match(['The Bridge', 'Bridge Deck'], 'the bridge'), 'The Bridge', 'exact first');
  assert.equal(match(['Bridge Deck', 'The Bridge Hall'], 'bridge'), '', 'two fit, neither exactly');

  const bible = tinyBible(['hunger']);
  const state = initialState(bible);
  const { applied } = applyEffects(state, bible, [{ type: 'use', character: 'ada', key: 'loaves of bread', amount: 1 }]);
  assert.equal(applied.length, 0, 'unknown words still fail');
  const ok = applyEffects(state, bible, [{ type: 'feeling', character: 'Ada', target: 'tom', key: 'trust', amount: 1, text: '' }]);
  assert.equal(ok.applied[0].target ?? 'Tom', 'Tom');
});

test('people eat along the way when very hungry and carrying food; the starving eat from the common stores', () => {
  const bible = tinyBible(['hunger']);
  const state = initialState(bible);
  state.characters.Ada.needs.hunger = 75;
  state.characters.Tom.needs.hunger = 78;
  const meals = eatAlongTheWay(state, bible, []);
  assert.deepEqual(meals.map((m) => [m.character, m.key, m.amount]), [['Ada', 'bread', 1]]);
  assert.equal(state.characters.Ada.holdings.bread, 1);
  assert.equal(state.characters.Ada.needs.hunger, 45);
  assert.equal(state.characters.Tom.needs.hunger, 78, 'Tom carries nothing, and is not famished yet');
  state.characters.Ada.needs.hunger = 80;
  assert.deepEqual(eatAlongTheWay(state, bible, [{ type: 'use', character: 'Ada', key: 'bread', amount: 1 }]), [], 'already ate this hour');
  assert.deepEqual(eatAlongTheWay(initialState(tinyBible()), tinyBible(), []), [], 'no hunger in this world');

  // Famished beside food: Tom takes the loaf in the stores and eats it, even asleep.
  state.characters.Tom.needs.hunger = 82;
  state.characters.Tom.status = 'asleep';
  const saved = eatAlongTheWay(state, bible, []);
  assert.deepEqual(saved.map((m) => [m.type, m.character, m.key, m.amount]), [['use', 'Ada', 'bread', 1], ['take', 'Tom', 'bread', 1], ['use', 'Tom', 'bread', 1]]);
  assert.equal(state.stock.bread, 0);
  assert.equal(state.characters.Tom.needs.hunger, 52);
  assert.deepEqual(changesOf({ applied: saved }).map((c) => c.text).slice(1), ['Tom takes 1 × bread from the stores', 'Tom eats 1 × bread']);
  // With the stores empty, hunger is real.
  state.characters.Tom.needs.hunger = 100;
  assert.deepEqual(eatAlongTheWay(state, bible, []).map((m) => m.character), []);
  assert.equal(state.characters.Tom.needs.hunger, 100);
});

test('the books follow the story: eating without food on you draws on the stores, and "eats" needs no name', () => {
  const bible = tinyBible(['hunger']);
  const s = initialState(bible);
  s.characters.Tom.needs.hunger = 60;
  // The narrator's shorthand, as seen on staging: no resource, amount 0.
  const first = applyEffects(s, bible, [{ type: 'use', character: 'Tom', target: '', key: '', amount: 0, text: '' }]);
  assert.deepEqual(first.applied.map((a) => [a.type, a.character, a.key, a.amount]), [['take', 'Tom', 'bread', 1], ['use', 'Tom', 'bread', 1]]);
  assert.equal(s.characters.Tom.needs.hunger, 30);
  assert.equal(s.stock.bread, 0);
  const second = applyEffects(s, bible, [{ type: 'use', character: 'Tom', key: 'bread', amount: 1 }]);
  assert.deepEqual(second.rejected.map((r) => r.why), ['Tom has no bread, and the common stores have none']);
  // Part from the pocket, part from the stores; and a world without hunger has no food to guess.
  s.stock.bread = 5;
  const ada = applyEffects(s, bible, [{ type: 'use', character: 'Ada', key: 'bread', amount: 3 }]);
  assert.deepEqual(ada.applied.map((a) => [a.type, a.amount]), [['take', 1], ['use', 3]]);
  assert.equal(s.stock.bread, 4);
  assert.equal(s.characters.Ada.holdings.bread, 0);
  const plain = tinyBible();
  assert.deepEqual(applyEffects(initialState(plain), plain, [{ type: 'use', character: 'Tom', key: '', amount: 0 }]).rejected.map((r) => r.why), ['unknown resource']);
});

test('feelings move in steps that show: nothing under 2, no drip hour after hour, and a blow always lands', () => {
  const bible = tinyBible();
  const s = initialState(bible);
  const feel = (tick, amount, key = 'trust') => applyEffects(s, bible, [{ type: 'feeling', character: 'Ada', target: 'Tom', key, amount, text: 'x' }], { tick });
  assert.equal(feel(1, -1).applied[0].amount, -2, 'a change of 1 counts as 2');
  assert.match(feel(2, -1).rejected[0].why, /moved the same way in the last 2 hours/);
  assert.match(feel(3, -2).rejected[0].why, /again only for something new and big \(3 or more\)/);
  assert.equal(s.characters.Ada.feelings.Tom.trust, -2, 'the drip is not recorded');
  assert.equal(feel(3, 1).applied[0].amount, 2, 'the other way is something new');
  assert.equal(feel(3, 2, 'resentment').applied[0].amount, 2, 'and so is another feeling');
  assert.equal(feel(3, -4).applied[0].amount, -4, 'a blow lands at once');
  assert.equal(feel(4, -9).applied[0].amount, -5, 'by 5 at most');
  assert.equal(s.characters.Ada.feelings.Tom.trust, -9);
  assert.equal(feel(7, -1).applied[0].amount, -1, 'once settled it moves again, as far as the scale goes');
  assert.equal(feel(10, -2).applied[0].amount, 0, 'at the end of the scale nothing moves');
  assert.equal(feel(11, -2).applied[0].amount, 0, 'and nothing is refused for it');
  assert.deepEqual(s.felt, [], 'only the last hours are kept');
  // An hour played again from its record applies as it was recorded.
  const again = initialState(bible);
  applyEffects(again, bible, [{ type: 'feeling', character: 'Ada', target: 'Tom', key: 'trust', amount: 1 }, { type: 'feeling', character: 'Ada', target: 'Tom', key: 'trust', amount: 1 }]);
  assert.equal(again.characters.Ada.feelings.Tom.trust, 2);
  assert.equal(again.felt, undefined);

  const prompt = narratorPrompt({ bible, state: s, tick: 12, recent: [], decisions: {}, worldRoll: 10, notes: [] });
  assert.match(prompt, /## How people feel about each other now[^\n]*\n- Ada → Tom: trust -10, resentment 2\n- Tom → Ada: resentment 2/);
  assert.match(narratorSystem(bible)[0], /changes by amount: 2 to 5, up or down/);
});

/** The lighthouse with a world of its own: Ada is a vampire and thirsts, Tom is bitten, and the mainland grows suspicious. */
const nightBible = () => ({
  ...tinyBible(['hunger']),
  worldNeeds: [
    { name: 'Blood thirst', description: 'A dry burning.', perHour: 6, start: 50, harm: 4, onlyWith: 'a vampire' },
    { name: 'Dread', description: 'The sea at night.', perHour: 2, start: 10, harm: 0, onlyWith: '' },
  ],
  conditions: [
    { name: 'a vampire', description: 'You must drink.', hidden: true, healthPerHour: 0, hours: 0, then: '' },
    { name: 'bitten', description: 'It burns.', hidden: true, healthPerHour: 0, hours: 3, then: 'a vampire' },
    { name: 'wounded', description: 'Bleeding.', hidden: false, healthPerHour: -3, hours: 0, then: '' },
    { name: 'poisoned', description: 'An hour left.', hidden: false, healthPerHour: 0, hours: 1, then: 'dead' },
  ],
  meters: [{ name: 'Suspicion on the mainland', description: 'How sure they are.', start: 96, perDay: 5, atFull: 'A boat of men with torches sets out.', atEmpty: '' }],
  resources: [...tinyBible().resources, { name: 'vials', unit: 'vial', description: 'Blood.', worldStock: 1, relieves: 'blood thirst', perUnit: 50 }],
  characters: tinyBible().characters.map((c) => ({ ...c, conditions: c.name === 'Ada' ? ['A Vampire'] : ['bitten'] })),
});

test('a world of its own: needs, conditions and meters from the bible, with hidden things kept from the public', () => {
  const bible = nightBible();
  const s = initialState(bible);
  assert.deepEqual(s.needs, ['hunger', 'Blood thirst', 'Dread', 'health']);
  assert.deepEqual(s.characters.Ada.needs, { hunger: 20, 'Blood thirst': 50, Dread: 10, health: 100 }, 'the thirst is hers alone');
  assert.deepEqual(s.characters.Tom.needs, { hunger: 20, Dread: 10, health: 100 });
  assert.deepEqual(Object.keys(s.characters.Tom.conditions), ['bitten']);
  assert.deepEqual(s.meters, [{ name: 'Suspicion on the mainland', value: 96 }]);

  // What each one is told; the narrator sees it all.
  const ada = perceptionPrompt({ bible, state: s, name: 'Ada', tick: 1 });
  assert.match(ada, /# Your body\nhunger: peckish \(20\/100\), Blood thirst: growing \(50\/100\), Dread: quiet \(10\/100\), health: healthy \(100\/100\)/);
  assert.match(ada, /# You are\n- a vampire \(nobody can see it\): You must drink\./);
  assert.match(ada, /# How things stand\n- Suspicion on the mainland: 96\/100/);
  assert.doesNotMatch(perceptionPrompt({ bible, state: s, name: 'Tom', tick: 1 }), /Blood thirst: |a vampire \(nobody/);
  assert.match(bibleText(bible, { secrets: false }), /## Conditions a person can be in\n- a vampire \(can't be seen by others\): You must drink\./);
  assert.doesNotMatch(bibleText(bible, { secrets: false }), /At the start/);
  assert.match(bibleText(bible), /At the start: Ada is A Vampire; Tom is bitten\./);
  const told = narratorPrompt({ bible, state: s, tick: 1, recent: [], decisions: {}, worldRoll: 10, notes: [], unseen: ['Tom is no longer bitten: now a vampire.'] });
  assert.match(told, /- Ada: awake, a vampire \(hidden\), at the lamp room, hunger 20, Blood thirst 50, Dread 10, health 100;/);
  assert.match(told, /- Tom: awake, bitten \(hidden\) \(3 hours left, then a vampire\), at the kitchen, hunger 20, Dread 10, health 100;/);
  assert.match(told, /- Suspicion on the mainland: 96\/100/);
  assert.match(told, /seen by nobody[^\n]*\n- Tom is no longer bitten: now a vampire\./);

  // The narrator's effects: a wound that shows, a thirst slaked, a meter moved; and what the rules refuse.
  const { applied, rejected } = applyEffects(s, bible, [
    { type: 'condition', character: 'Tom', key: 'Wounded', amount: 1, text: 'the stairs' },
    { type: 'condition', character: 'Tom', key: 'wounded', amount: 0, text: 'again' },
    { type: 'condition', character: 'Ada', key: 'crowned', amount: 1 },
    { type: 'condition', character: 'Ada', key: 'wounded', amount: -1 },
    { type: 'need', character: 'Ada', key: 'blood thirst', amount: -20, text: 'a gull' },
    { type: 'need', character: 'Tom', key: 'Blood thirst', amount: -20 },
    { type: 'meter', key: 'suspicion on the mainland', amount: 99, text: 'a body washes up' },
    { type: 'meter', key: 'the weather', amount: 5 },
  ], { tick: 1 });
  assert.deepEqual(rejected.map((r) => r.why), ['Tom is already wounded', 'unknown condition', 'Ada is not wounded', 'Tom does not feel Blood thirst', 'unknown meter']);
  assert.deepEqual(applied.map((a) => [a.type, a.key, a.amount]), [['condition', 'wounded', 1], ['need', 'Blood thirst', -20], ['meter', 'Suspicion on the mainland', 4]]);
  assert.deepEqual(changesOf({ applied }).map((c) => c.text), ['Tom is now wounded', 'Ada: Blood thirst -20', 'Suspicion on the mainland +4 (a body washes up)']);
  assert.ok(salienceOf({ applied }) >= 4);

  // Hours pass: the thirst grows faster than hunger, the wound bleeds, the bite turns, the meter says its end once.
  const first = passHour(s, 2, bible);
  assert.equal(s.characters.Ada.needs['Blood thirst'], 36);
  assert.equal(s.characters.Tom.needs.health, 97, 'the wound costs 3 an hour');
  assert.deepEqual(first, ['Suspicion on the mainland has reached 100: A boat of men with torches sets out.']);
  assert.deepEqual(passHour(s, 3, bible), [], 'said once');
  assert.deepEqual(passHour(s, 4, bible), [], 'the bite turning is seen by nobody');
  assert.deepEqual(s.unseen, ['Tom is no longer bitten: now a vampire. You must drink.']);
  assert.deepEqual(Object.keys(s.characters.Tom.conditions), ['wounded', 'a vampire']);
  assert.equal(s.characters.Tom.needs['Blood thirst'], 50, 'and with it comes the thirst');
  assert.match(narratorPrompt({ bible, state: s, tick: 4, recent: [], decisions: {}, worldRoll: 10, notes: [] }), /## In danger\n- Tom is wounded \(health -3 an hour\)\./);

  // Hidden things: admins see them marked, the public not at all.
  const snap = snapshotOf(s, bible);
  assert.deepEqual(snap.characters.Tom.conditions, [{ name: 'wounded' }, { name: 'a vampire', hidden: true }]);
  assert.deepEqual(publicSnapshot(snap).characters.Tom.conditions, [{ name: 'wounded' }]);
  assert.equal(publicSnapshot(snap).characters.Ada.conditions, undefined);
  assert.deepEqual(snap.meters, [{ name: 'Suspicion on the mainland', value: 100 }]);
  const bite = applyEffects(s, bible, [{ type: 'condition', character: 'Tom', key: 'a vampire', amount: -1, text: 'the cure' }], { tick: 5 }).applied;
  assert.deepEqual(changesOf({ applied: bite, unseen: ['x'] }), [], 'a hidden change is not shown');
  assert.deepEqual(changesOf({ applied: bite, unseen: ['x'] }, { admin: true }).map((c) => c.text), ['Tom is no longer a vampire (the cure)', '(hidden) x']);
  assert.equal('Blood thirst' in s.characters.Tom.needs, false, 'cured, the thirst goes');

  // The thirst kills like hunger does, and is relieved from the stores like hunger is; a condition can end in death.
  s.characters.Ada.needs['Blood thirst'] = 85;
  assert.deepEqual(eatAlongTheWay(s, bible, []).map((a) => [a.type, a.character, a.key]), [['take', 'Ada', 'vials'], ['use', 'Ada', 'vials']]);
  assert.equal(s.characters.Ada.needs['Blood thirst'], 35);
  s.characters.Ada.needs['Blood thirst'] = 100;
  s.characters.Ada.needs.health = 3;
  assert.match(narratorPrompt({ bible, state: s, tick: 5, recent: [], decisions: {}, worldRoll: 10, notes: [] }), /- Ada suffers from Blood thirst \(100\) and carries no vials, is gravely ill \(health 3\)\./);
  applyEffects(s, bible, [{ type: 'condition', character: 'Tom', key: 'poisoned', amount: 1 }], { tick: 5 });
  assert.deepEqual(passHour(s, 6, bible), ['Ada has died of blood thirst, at the lamp room.', 'Tom has died of poisoned, at the kitchen.']);

  // A world without any of it is as before.
  const plain = initialState(tinyBible(['hunger']));
  assert.deepEqual(plain.meters, []);
  assert.deepEqual(plain.characters.Ada.conditions, {});
  assert.equal(snapshotOf(plain, tinyBible(['hunger'])).meters, undefined);
});

test('the narrator is told who is in danger, what people lack, and when the story stands still', () => {
  const bible = tinyBible(['hunger']);
  const s = initialState(bible);
  const ask = (state, recent = []) => narratorPrompt({ bible, state, tick: 30, recent, decisions: {}, worldRoll: 10, notes: [] });
  assert.doesNotMatch(ask(s), /## In danger|## Pacing/);
  assert.match(ask(s), /- Tom: awake, at the kitchen, hunger 20, health 100; carries nothing \(no bread\);/);
  s.characters.Tom.needs = { hunger: 100, health: 38 };
  assert.match(ask(s), /## In danger\n- Tom is starving \(hunger 100\) and carries no food, is unwell \(health 38\)\.\n[^\n]*The common stores hold 1 bread\./);
  assert.match(perceptionPrompt({ bible, state: s, name: 'Tom', tick: 30 }), /# You carry\nnothing \(no bread\)\nYou have nothing to eat on you: to eat, take some from the common stores or get it from someone\./);
  assert.doesNotMatch(perceptionPrompt({ bible, state: s, name: 'Ada', tick: 30 }), /nothing to eat/);
  s.characters.Tom.status = 'dead';
  assert.match(ask(s), /- Tom: dead \(died of hunger: [^)]*\), at the kitchen/, 'a death from before causes were kept');
  s.characters.Tom.died = { at: 'Day 2, 04:00', cause: 'exhaustion' };
  assert.match(ask(s), /- Tom: dead since Day 2, 04:00 \(died of exhaustion: /);
  assert.doesNotMatch(ask(s), /## In danger/);

  // Recent hours: the last four word for word, the ones before in a line each.
  const hours = Array.from({ length: 7 }, (_, i) => ({ n: 23 + i, headline: `H${23 + i}`, summary: i === 1 || i === 2 ? 'Everyone sleeps.' : `S${23 + i}.`, prose: `P${23 + i}.`, salience: i < 1 ? 9 : 2 }));
  const prompt = ask(s, hours);
  assert.match(prompt, /Earlier, in short:\n- Day 2, 06:00 \(morning\): S23\.\n- Day 2, 07:00 \(morning\) to Day 2, 08:00 \(morning\): Everyone sleeps\.\n- [^\n]*S26\.\n\n### Day 2, 10:00 \(morning\): H27\nP27\./, 'a night is one line');
  assert.doesNotMatch(prompt, /P26\./);
  assert.match(prompt, /## Pacing\nThe last 4 hours changed little/, 'the two nights are not counted');
  hours.at(-1).salience = 6;
  assert.doesNotMatch(ask(s, hours), /## Pacing/, 'an hour that mattered ends the count');
  hours.at(-1).summary = 'Everyone sleeps.';
  assert.match(ask(s, hours), /## Pacing\nThe last 3 hours/, 'nights when everyone slept are passed over');
});

test('sleep heals when not hungry; the narrator hears what the rules refused; placeholder notes are ignored', async () => {
  const bible = tinyBible(['hunger']);
  const state = initialState(bible);
  state.characters.Ada.status = 'asleep';
  state.characters.Ada.needs.health = 80;
  state.characters.Tom.status = 'asleep';
  state.characters.Tom.needs = { hunger: 85, health: 80 };
  passHour(state, 20);
  assert.equal(state.characters.Ada.needs.health, 82, 'rested and fed: heals');
  assert.equal(state.characters.Tom.needs.health, 79, 'hungry: no healing, and hunger hurts');

  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  let narratorSaw = '';
  script = ({ kind, prompt }) => {
    if (kind === 'decision') return { thought: '.', intention: 'Eat.', say: '', mood: 'hungry' };
    narratorSaw = prompt;
    return { headline: 'Supper', prose: 'Tom burns oil he does not have.', effects: [{ type: 'use', character: 'Tom', target: '', key: 'oil', amount: 1, text: '' }], witnessed: [], moment: NO_MOMENT };
  };
  const dry = initialState(bible);
  dry.stock.oil = 0;
  const first = await runHour({ minds, bible, state: dry, tick: 1, recent: [], random: randomFrom(2) });
  assert.deepEqual(first.state.refused, ['use Tom oil: Tom has no oil, and the common stores have none']);
  await runHour({ minds, bible, state: first.state, tick: 2, recent: [], random: randomFrom(2) });
  assert.match(narratorSaw, /## Refused by the rules last hour[^\n]*\n- use Tom oil: Tom has no oil, and the common stores have none/);

  const story = storySoFar([{ day: 1, title: 'One', text: 'First paragraph.\n\nSecond.', memo: 'x' }, { day: 2, title: 'Two', text: 'T', memo: 'x' }, { day: 3, title: 'Three', text: 'T', memo: 'x' }]);
  assert.match(story, /## Day 1: One\nFirst paragraph\./, 'a placeholder note falls back to the entry');
  assert.doesNotMatch(story, /Your notes: x/);
});

test('summaries: the narrator writes one per hour and never mentions dice; older hours are summarised in batches', async () => {
  const bible = tinyBible();
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  script = ({ kind }) =>
    kind === 'decision'
      ? { thought: '.', intention: 'Trim the wick.', say: '', mood: 'calm' }
      : { headline: 'Light', summary: 'Ada trims the wick and the light holds.', prose: 'The flame steadies.', effects: [], witnessed: [], moment: NO_MOMENT };
  const hour = await runHour({ minds, bible, state: initialState(bible), tick: 1, recent: [], random: randomFrom(4) });
  assert.equal(hour.tick.summary, 'Ada trims the wick and the light holds.');
  assert.match(narratorSystem(bible)[0], /never mention dice, rolls or their numbers/);

  script = defaultResponder;
  const { result } = await minds.summarize({ title: 'Two at the lighthouse', hours: [{ n: 3, clock: 'Day 1, 10:00 (morning)', headline: 'A storm', prose: 'Rain.' }, { n: 5, clock: 'Day 1, 12:00 (afternoon)', headline: 'Bread', prose: 'Tom eats.' }] });
  assert.deepEqual(result.summaries.map((x) => x.n), [3, 5]);
  assert.equal(fake.calls.at(-1).request.model, CHARACTER_MODEL, 'cheap: Haiku');
});

test('what changed in an hour: visible things for everyone, feelings and goals for admins only', () => {
  const detail = {
    applied: [
      { type: 'move', character: 'Tom', target: 'the lamp room' },
      { type: 'give', character: 'Ada', target: 'Tom', key: 'bread', amount: 1, text: 'stolen' },
      { type: 'use', character: 'Tom', key: 'bread', amount: 1, text: 'eats along the way' },
      { type: 'world', key: 'oil', amount: -2, text: 'a leak' },
      { type: 'countdown', key: 'The relief boat', amount: 1, text: 'fog' },
      { type: 'feeling', character: 'Ada', target: 'Tom', key: 'trust', amount: -3, text: 'caught him' },
      { type: 'goal', character: 'Ada', key: 'today', text: 'Report Tom.' },
      { type: 'drive', character: 'Tom', key: 'fear', amount: 0, text: 'nothing' },
    ],
    notes: ['Tom has died.'],
  };
  assert.deepEqual(changesOf(detail).map((c) => c.text), [
    'Tom goes to the lamp room', 'Ada gives 1 × bread to Tom', 'Tom eats 1 × bread', 'Stores: oil -2 (a leak)', 'The relief boat: 1 day later (fog)', 'Tom has died.',
  ]);
  const all = changesOf(detail, { admin: true });
  assert.ok(all.some((c) => c.kind === 'feeling' && c.text === 'Ada → Tom: trust -3 (caught him)'));
  assert.ok(all.some((c) => c.text === "Ada's goal today: Report Tom."));
  assert.equal(all.length, 8, 'a change of nothing is left out');
  assert.deepEqual(changesOf(null), []);
});

test('the hour passes: hunger, starving, sleep at 23, waking at 6, countdowns at midnight, death', () => {
  const s = initialState(tinyBible(['hunger']));
  s.characters.Tom.needs.hunger = 99;
  s.characters.Tom.needs.health = 4;
  assert.deepEqual(passHour(s, 14), []);
  assert.equal(s.characters.Tom.needs.health, 2, 'starving costs 2 an hour: slow enough to be seen');
  s.characters.Tom.status = 'asleep';
  s.characters.Ada.needs.hunger = 20;
  const notes = passHour(s, 16); // tick 16 is 23:00
  assert.equal(s.characters.Ada.needs.hunger, 24);
  assert.equal(s.characters.Ada.status, 'asleep');
  assert.equal(s.characters.Tom.status, 'dead');
  assert.deepEqual(notes, ['Tom has died of hunger, asleep, at the kitchen.'], 'the death says its cause');
  assert.deepEqual(s.characters.Tom.died, { at: 'Day 1, 23:00', cause: 'hunger' });
  assert.equal(salienceOf({ notes }), 10);
  const hurt = initialState(tinyBible(['hunger']));
  hurt.characters.Ada.needs.health = 0; // an injury the narrator wrote
  hurt.characters.Ada.status = 'asleep';
  assert.deepEqual(passHour(hurt, 3), ['Ada has died, asleep, at the lamp room.'], 'no cause the rules know of; and no healing from nothing');
  const midnight = passHour(s, 17);
  assert.equal(s.countdowns[0].days, 0);
  assert.match(midnight[0], /The relief boat: the day has come/);
  for (let t = 18; t <= 23; t++) passHour(s, t); // 06:00 is tick 23
  assert.equal(s.characters.Ada.status, 'awake');
  assert.equal(s.characters.Ada.needs.hunger, 24 + 7 * 2, 'hunger rises slower asleep');
});

test('prompts: characters see the world without others\' secrets; the narrator sees everything', () => {
  const bible = tinyBible();
  const s = initialState(bible);
  const tom = characterSystem(bible, 'Tom').join('\n');
  assert.match(tom, /He lied to get here/, 'his own secret');
  assert.doesNotMatch(tom, /going blind/, 'not hers');
  assert.match(bibleText(bible), /going blind/);
  const prompt = narratorPrompt({ state: s, tick: 1, recent: [], decisions: { Tom: { roll: 3, intention: 'Steal bread.', say: '', thought: 'She has two.' } }, worldRoll: 11, notes: [] });
  assert.match(prompt, /Tom \(dice 3\/20\) tries: Steal bread\. Thinks: She has two\./);
  assert.match(prompt, /first hour of the world/);
});

test('the placeholder minds play a whole day for free, and the same dice give the same day', async () => {
  const bible = placeholderBible('A fishing village the winter the lighthouse went dark');
  const play = async () => {
    let state = initialState(bible);
    const random = randomFrom(42);
    const ticks = [];
    for (let n = 1; n <= 30; n++) {
      const hour = await runHour({ minds: placeholderMinds(), bible, state, tick: n, recent: [], random });
      assert.equal(hour.error, undefined);
      state = hour.state;
      ticks.push(hour.tick);
    }
    return { state, ticks };
  };
  const one = await play();
  assert.deepEqual(one, await play());
  const night = one.ticks.find((t) => t.clock.startsWith('Day 2, 02:00'));
  assert.equal(night.headline, 'The night passes');
  assert.ok(one.ticks.some((t) => t.detail.applied.some((a) => a.type === 'use')), 'someone ate');
  assert.ok(Object.values(one.state.characters).some((c) => c.memories.length > 0), 'people remember');
  const loaves = (s) => s.stock.bread + Object.values(s.characters).reduce((sum, c) => sum + (c.holdings.bread ?? 0), 0);
  assert.ok(loaves(one.state) < loaves(initialState(bible)) + 15, 'bread is used up, not conjured');
});

// Whole hours through the real Claude code, against the fake Claude.

let fake;
let script = () => ({ error: 500, message: 'no script' });
before(async () => {
  fake = await startFakeClaude({ respond: (call) => script(call) });
});
after(() => fake.close());

test('Claude minds: characters think on Haiku without fallbacks; the narrator on Sonnet with them', async () => {
  const bible = tinyBible();
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  fake.calls.length = 0;
  script = ({ kind }) =>
    kind === 'decision'
      ? { thought: 'Hm.', intention: 'Wait.', say: '', mood: 'calm' }
      : { headline: 'Waiting', prose: 'They wait.', effects: [], witnessed: [], moment: NO_MOMENT };
  const hour = await runHour({ minds, bible, state: initialState(bible), tick: 1, recent: [], random: randomFrom(1) });
  const byKind = Object.groupBy(fake.calls, (c) => c.kind);
  assert.equal(byKind.decision.length, 2);
  assert.ok(byKind.decision.every((c) => c.request.model === CHARACTER_MODEL && !c.request.fallbacks));
  assert.equal(byKind.narration[0].request.model, NARRATOR_MODEL);
  assert.equal(byKind.narration[0].request.fallbacks, 'default');
  assert.equal(hour.records.length, 3);
  assert.ok(hour.records.every((r) => r.costUsd > 0 && !r.error));
});

test('a scripted theft: Tom steals Ada\'s bread, she catches him, and both remember it', async () => {
  const bible = tinyBible();
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  script = ({ kind, name, prompt }) => {
    if (kind === 'decision' && name === 'Tom') {
      return { thought: 'She has bread and I have none.', intention: 'Sneak up and take a loaf from Ada.', say: '', mood: 'desperate' };
    }
    if (kind === 'decision') return { thought: 'The lamp needs oil.', intention: 'Trim the wick.', say: '', mood: 'focused' };
    assert.match(prompt, /Tom \(dice \d+\/20\) tries: Sneak up and take a loaf/);
    return {
      headline: 'Caught red-handed',
      prose: 'Tom climbs the stairs and reaches for the bread; Ada turns just in time.',
      effects: [
        { type: 'move', character: 'Tom', target: 'the lamp room', key: '', amount: 0, text: '' },
        { type: 'give', character: 'Ada', target: 'Tom', key: 'bread', amount: 1, text: 'stolen' },
        { type: 'feeling', character: 'Ada', target: 'Tom', key: 'trust', amount: -3, text: 'caught him stealing' },
        { type: 'feeling', character: 'Ada', target: 'Tom', key: 'resentment', amount: 10, text: 'caught him stealing' },
        { type: 'drive', character: 'Tom', target: '', key: 'fear', amount: 2, text: 'caught' },
        { type: 'goal', character: 'Ada', target: '', key: 'today', amount: 0, text: 'Report Tom.' },
      ],
      witnessed: [
        { character: 'Ada', memory: 'I caught Tom with my bread.' },
        { character: 'Tom', memory: 'Ada saw me take the bread.' },
      ],
      moment: { picture: true, scene: 'Ada grips Tom\'s wrist over the bread, lamp light on their faces.', people: ['tom', 'Ada', 'Nobody'] },
    };
  };
  const state = initialState(bible);
  const hour = await runHour({ minds, bible, state, tick: 1, recent: [], random: randomFrom(7), momentsLeft: 2 });
  const { Ada, Tom } = hour.state.characters;
  assert.equal(Tom.location, 'the lamp room');
  assert.equal(Tom.holdings.bread, 1);
  assert.equal(Ada.holdings.bread, 1);
  assert.deepEqual(Ada.feelings.Tom, { trust: -3, affection: 0, attraction: 0, resentment: 5, jealousy: 0 });
  assert.equal(Tom.drives.fear, 7);
  assert.equal(Ada.goals.today, 'Report Tom.');
  assert.deepEqual(Ada.memories, ['Day 1, 08:00 (morning): I caught Tom with my bread.']);
  assert.equal(Tom.mood, 'desperate');
  assert.equal(Tom.mind.intention, 'Sneak up and take a loaf from Ada.');
  assert.equal(hour.tick.headline, 'Caught red-handed');
  assert.equal(hour.tick.detail.rejected.length, 0);
  assert.deepEqual(hour.tick.detail.moment, {
    scene: 'Ada grips Tom\'s wrist over the bread, lamp light on their faces.',
    people: ['Tom', 'Ada'],
    place: 'the lamp room',
  });
  assert.equal(state.characters.Tom.holdings.bread, undefined, 'the state given in is not changed');
});

test('the gods: a whisper reaches one mind and is remembered; an event is made to happen by the narrator', async () => {
  const bible = tinyBible();
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  const seen = {};
  script = ({ kind, name, prompt }) => {
    if (kind === 'decision') {
      seen[name] = prompt;
      return { thought: '.', intention: 'Wait.', say: name === 'Tom' ? 'Did you hear that?' : '', mood: 'calm' };
    }
    seen.narrator = prompt;
    return { headline: 'A knock', prose: 'Someone knocks at the door below.', effects: [], witnessed: [], moment: NO_MOMENT };
  };
  const hour = await runHour({
    minds, bible, state: initialState(bible), tick: 1, recent: [], random: randomFrom(5),
    events: ['A stranger knocks at the door.'], whispers: { Tom: 'She is hiding something.' },
  });
  assert.match(seen.Tom, /A thought that comes to you this hour[^\n]*\nShe is hiding something\./);
  assert.doesNotMatch(seen.Ada, /She is hiding something/, 'only Tom hears it');
  assert.match(seen.narrator, /Sent by the gods this hour[^\n]*\n[^]*A stranger knocks at the door\./);
  assert.deepEqual(hour.tick.detail.gods, { events: ['A stranger knocks at the door.'], whispers: { Tom: 'She is hiding something.' } });
  assert.match(hour.state.characters.Tom.memories.at(-1), /A thought came to me, from nowhere: She is hiding something\./);
  assert.ok(salienceOf(hour.tick.detail) >= 3, 'what the gods send counts');
  assert.deepEqual(hour.state.characters.Tom.tries, ['Day 1, 08:00 (morning): Wait.']);
  assert.match(perceptionPrompt({ state: hour.state, name: 'Tom', tick: 2 }), /# What you tried in the last hours\n- Day 1, 08:00 \(morning\): Wait\./);
  assert.deepEqual(voicesOf(hour.tick.detail), { Tom: { say: 'Did you hear that?' } }, 'everyone hears what is said aloud');
  assert.equal(voicesOf(hour.tick.detail, { admin: true }).Tom.whisper, 'She is hiding something.');

  // At night nobody is awake, but a god's event still wakes the narrator; a sleeping mind hears nothing.
  const night = initialState(bible);
  for (const c of Object.values(night.characters)) c.status = 'asleep';
  script = ({ kind }) => {
    assert.notEqual(kind, 'decision');
    return { headline: 'Thunder', prose: 'A storm breaks over the rock.', effects: [], witnessed: [], moment: NO_MOMENT };
  };
  const late = await runHour({ minds, bible, state: night, tick: 16, recent: [], random: randomFrom(5), events: ['A storm breaks.'], whispers: { Tom: 'Wake up.' } });
  assert.equal(late.tick.headline, 'Thunder');
  assert.deepEqual(late.tick.detail.gods.whispers, {}, 'asleep: the whisper waits');
});

test('when a mind declines, that character just does nothing; when the narrator fails, the hour is not lost', async () => {
  const bible = tinyBible();
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  script = ({ kind, name }) => {
    if (kind === 'decision') return name === 'Tom' ? { refusal: true } : { thought: '.', intention: 'Wait.', say: '', mood: 'calm' };
    return { error: 400, message: 'bad request' };
  };
  const hour = await runHour({ minds, bible, state: initialState(bible), tick: 1, recent: [], random: randomFrom(3) });
  assert.match(hour.error, /API error 400/);
  assert.equal(hour.state, undefined);
  assert.match(hour.records.find((r) => r.purpose === 'mind of Tom').error, /^Declined/);

  script = ({ kind, name, prompt }) => {
    if (kind === 'decision') return name === 'Tom' ? { refusal: true } : { thought: '.', intention: 'Wait.', say: '', mood: 'calm' };
    assert.doesNotMatch(prompt, /Tom \(dice/, 'Tom tries nothing');
    return { headline: 'Quiet', prose: 'Ada waits.', effects: [], witnessed: [], moment: { picture: true, scene: 'Ada alone.', people: ['Ada'] } };
  };
  const retry = await runHour({ minds, bible, state: initialState(bible), tick: 1, recent: [], random: randomFrom(3) });
  assert.deepEqual(Object.keys(retry.tick.detail.decisions), ['Ada']);
  assert.equal(retry.tick.detail.moment, null, 'no pictures left today: the narrator asked, the code says no');
});

test('a bible written by Claude becomes a world', async () => {
  script = ({ kind }) => (kind === 'bible' ? tinyBible() : { error: 400 });
  const { record, result } = await claudeMinds({ apiKey: 'test', baseURL: fake.url }).writeBible('Two keepers');
  assert.equal(record.purpose, 'bible');
  const sent = fake.calls.at(-1).request;
  assert.deepEqual([sent.model, sent.fallbacks, sent.output_config.effort], [BIBLE_MODEL, 'default', 'high'], 'Opus, thinking hard');
  assert.equal(record.error, undefined);
  assert.equal(initialState(result).characters.Ada.holdings.bread, 2);
});

test('the chronicle: the narrator writes each day up as a blog post', async () => {
  script = ({ kind, prompt }) => {
    assert.equal(kind, 'chronicle');
    assert.match(prompt, /^Day 3 of the world/);
    assert.match(prompt, /### Day 3, 09:00 \(morning\): Caught/);
    return { title: 'Bread and betrayal', text: 'It was the day the bread ran out.', memo: 'Ada knows Tom stole.' };
  };
  const { record, result } = await claudeMinds({ apiKey: 'test', baseURL: fake.url }).writeChronicle({
    bible: tinyBible(),
    day: 3,
    ticks: [{ clock: 'Day 3, 09:00 (morning)', headline: 'Caught', prose: 'Ada catches Tom.' }],
  });
  assert.equal(record.purpose, 'chronicle of day 3');
  assert.equal(fake.calls.at(-1).request.model, NARRATOR_MODEL);
  assert.equal(result.title, 'Bread and betrayal');
  assert.equal(result.memo, 'Ada knows Tom stole.');
});

test('memory: the narrator rereads the story so far, the last days in full and earlier ones by its notes', () => {
  const days = Array.from({ length: 5 }, (_, i) => ({ day: i + 1, title: `T${i + 1}`, text: `Long entry ${i + 1}.\n\nMore.`, memo: i === 0 ? '' : `Notes ${i + 1}: who knows what, and what is left open.` }));
  const story = storySoFar(days);
  assert.equal(storySoFar([]), '');
  assert.match(story, /## Day 1: T1\nLong entry 1\./, 'an old day without notes: the start of its entry');
  assert.match(story, /## Day 2: T2\nNotes 2: who knows/);
  assert.doesNotMatch(story, /Long entry 2/, 'old days are not repeated in full');
  for (let d = 6 - FULL_DAYS; d <= 5; d++) assert.match(story, new RegExp(`## Day ${d}: T${d}\nLong entry ${d}\.\n\nMore\.\nYour notes: Notes ${d}: who knows`));
  const [rules, part] = narratorSystem(tinyBible(), story);
  assert.match(rules, /Secret:/);
  assert.equal(part, story);
});

test('memory: each character folds the day into a life so far, from their own memories only', async () => {
  const bible = tinyBible();
  const state = initialState(bible);
  state.characters.Tom.life = 'I came here with nothing.';
  fake.calls.length = 0;
  script = ({ kind, prompt, system, name }) => {
    assert.equal(kind, 'life');
    assert.equal(name, 'Tom');
    assert.match(system, /# Your life so far\nI came here with nothing\./);
    assert.match(prompt, /^Day 2 is over/);
    assert.match(prompt, /- Day 2, 09:00 \(morning\): Ada caught me\./);
    assert.match(prompt, /your long-term goal has been: "Take her job\." If it still stands, give it again in the same words\. If you have reached it, given it up/);
    return { life: 'I came here with nothing, and Ada caught me stealing.', goal: 'Get off this rock before she reports me.', tomorrow: 'Stay out of her way.' };
  };
  const minds = claudeMinds({ apiKey: 'test', baseURL: fake.url });
  const { record, result } = await minds.recallLife({
    bible, name: 'Tom', day: 2, life: state.characters.Tom.life, memories: ['Day 2, 09:00 (morning): Ada caught me.'], goal: state.characters.Tom.goals.long,
  });
  assert.equal(record.model, CHARACTER_MODEL);
  assert.match(result.life, /Ada caught me/);
  assert.equal(result.goal, 'Get off this rock before she reports me.');

  // The fake keeps a goal that stands and replaces one that was reached; the narrator is told of a goal that changed.
  script = defaultResponder;
  const kept = await minds.recallLife({ bible, name: 'Tom', day: 2, life: '', memories: ['Day 2, 09:00 (morning): Nothing.'], goal: 'Take her job.' });
  assert.equal(kept.result.goal, 'Take her job.');
  const won = await minds.recallLife({ bible, name: 'Tom', day: 2, life: '', memories: ['Day 2, 09:00 (morning): I did it.'], goal: 'Take her job.' });
  assert.equal(won.result.goal, 'Keep what I have won.');
  const ask = () => narratorPrompt({ bible, state, tick: 30, recent: [], decisions: {}, worldRoll: 10, notes: [] });
  assert.doesNotMatch(ask(), /wants now/);
  state.characters.Tom.goals.long = won.result.goal;
  assert.match(ask(), /- Tom: [^\n]*; wants now \(not what they began with\): Keep what I have won\./);
  assert.match(characterSystem(bible, 'Tom').join('\n'), /What you wanted when this story began: Take her job\./);
  assert.match(perceptionPrompt({ bible, state, name: 'Tom', tick: 30 }), /# Your goals\nLong-term: Keep what I have won\./);
  assert.match(narratorSystem(bible)[0], /Change "long" in the hour someone reaches their long-term goal/);
});

test('prompt caching: the world is one cached part shared by the whole cast, then each person and their life', async () => {
  const bible = tinyBible();
  const state = initialState(bible);
  state.characters.Ada.life = 'I keep the bakery.';
  fake.calls.length = 0;
  script = ({ kind }) =>
    kind === 'decision'
      ? { thought: 'Hm.', intention: 'Wait.', say: '', mood: 'calm' }
      : { headline: 'Waiting', prose: 'They wait.', effects: [], witnessed: [], moment: NO_MOMENT };
  await runHour({ minds: claudeMinds({ apiKey: 'test', baseURL: fake.url }), bible, state, tick: 1, recent: [], random: randomFrom(1), story: '# The story so far\nOnce.' });
  const [ada, tom] = ['Ada', 'Tom'].map((n) => fake.calls.find((c) => c.kind === 'decision' && c.name === n).request.system);
  for (const system of [ada, tom]) {
    assert.equal(system.length, 2);
    assert.ok(system.every((b) => b.type === 'text' && b.cache_control.type === 'ephemeral' && b.cache_control.ttl === '1h'));
  }
  assert.equal(ada[0].text, tom[0].text, 'the shared part is the same for everyone');
  assert.doesNotMatch(ada[0].text, /Secret:/);
  assert.match(ada[1].text, /I keep the bakery\./);
  const narrator = fake.calls.find((c) => c.kind === 'narration').request.system;
  assert.deepEqual(narrator.map((b) => b.text.slice(0, 22)), [narrator[0].text.slice(0, 22), '# The story so far\nOnc']);
});

test('the timeline: replaying what each hour changed rebuilds the world exactly, hour by hour', async () => {
  const { replayHour, salienceOf, snapshotOf, publicSnapshot } = await import('./timeline.js');
  const bible = placeholderBible('A fishing village the winter the lighthouse went dark');
  let state = initialState(bible);
  const random = randomFrom(7);
  const hours = [];
  for (let n = 1; n <= 40; n++) {
    const hour = await runHour({ minds: placeholderMinds(), bible, state, tick: n, recent: [], random });
    state = hour.state;
    hours.push({ n, detail: hour.tick.detail, snapshot: snapshotOf(state) });
  }
  const replay = initialState(bible);
  for (const h of hours) {
    replayHour(replay, bible, h.n, structuredClone(h.detail));
    assert.deepEqual(snapshotOf(replay), h.snapshot, `hour ${h.n}`);
  }
  assert.ok(hours.some((h) => Object.values(h.snapshot.characters).some((c) => Object.keys(c.feelings).length)), 'feelings are kept');
  assert.ok(hours.every((h) => Object.values(publicSnapshot(h.snapshot).characters).every((c) => !('feelings' in c))), 'but not for the public');
  assert.equal(salienceOf({ applied: [], notes: [] }), 0);
  assert.ok(salienceOf({ moment: { scene: 'x' }, applied: [{ type: 'feeling', amount: -3 }, { type: 'goal', key: 'long' }] }) === 12);
});
