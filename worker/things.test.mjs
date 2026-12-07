// Things there is only one of (and the places and stores they close), and people talking to each other within
// an hour: the rules, and whole hours with minds scripted by hand.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkBible, healthOf } from './check.js';
import { bibleText, narratorPrompt, perceptionPrompt, replyPrompt } from './prompts.js';
import { randomFrom } from './rng.js';
import { applyEffects, canEnter, eatAlongTheWay, edgeOf, initialState, passHour, storesOpenTo, thingsOf } from './rules.js';
import { TALK, runHour, talkOf } from './sim.js';
import { changesOf, publicSnapshot, salienceOf, snapshotOf, talkOf as talkShown, voicesOf } from './timeline.js';

const NO_MOMENT = { picture: false, scene: '', people: [] };

/** A fort of three: the storehouse is locked, the captain has its key and a sabre, and a forged pass lies in the yard. */
const fort = () => ({
  title: 'The fort',
  premise: 'Three people, one key.',
  setting: 'A fort in winter.',
  tone: 'Tense.',
  gameMasterStyle: 'Fair.',
  artStyle: 'Ink.',
  places: [{ name: 'the yard', description: 'Open.' }, { name: 'the storehouse', description: 'Locked.' }, { name: 'the gate', description: 'The way out.' }],
  map: '',
  needs: ['hunger'],
  worldNeeds: [],
  conditions: [],
  meters: [],
  resources: [{ name: 'biscuit', unit: 'piece', description: 'Hard tack.', worldStock: 40, relieves: 'hunger', perUnit: 30, keptAt: 'the storehouse' }],
  things: [
    { name: 'the Storehouse Key', description: 'An iron key.', gives: 'It opens the storehouse: who has it decides who eats.', edge: 0, opens: 'the storehouse', heldBy: 'Captain Roz', place: '', hidden: false },
    { name: 'the Sabre', description: 'The only blade in the fort.', gives: 'People think twice before crossing its bearer.', edge: 2, opens: '', heldBy: 'Captain Roz', place: '', hidden: false },
    { name: 'the Forged Pass', description: 'A pass out of the fort, forged.', gives: 'The sentry at the gate will let its bearer through.', edge: 0, opens: '', heldBy: '', place: 'the yard', hidden: true },
  ],
  drives: ['pride', 'fear'],
  countdowns: [{ name: 'The thaw', days: 6, description: 'The road opens.' }],
  characters: [
    { name: 'Captain Roz', role: 'the commander', personality: 'Hard.', looks: 'Grey coat.', goal: 'Hold the fort.', secret: 'She sold the powder.', location: 'the yard', conditions: [], holdings: [], drives: [] },
    { name: 'Ilse', role: 'the cook', personality: 'Sly.', looks: 'Apron.', goal: 'Get out.', secret: 'She forged the pass.', location: 'the yard', conditions: [], holdings: [], drives: [] },
    { name: 'Bram', role: 'the sentry', personality: 'Loyal.', looks: 'Tall.', goal: 'Be noticed.', secret: 'He sleeps on watch.', location: 'the gate', conditions: [], holdings: [], drives: [] },
  ],
  bonds: [],
});

test('things there is only one of start with someone or lie somewhere, and change hands only by the rules', () => {
  const bible = fort();
  const state = initialState(bible);
  assert.deepEqual(state.things, { 'the Storehouse Key': { holder: 'Captain Roz' }, 'the Sabre': { holder: 'Captain Roz' }, 'the Forged Pass': { place: 'the yard' } });
  assert.deepEqual(thingsOf(state, 'Captain Roz'), ['the Storehouse Key', 'the Sabre']);
  assert.equal(edgeOf(state, bible, 'Captain Roz'), 2);
  assert.equal(edgeOf(state, bible, 'Ilse'), 0);

  const { applied, rejected } = applyEffects(state, bible, [
    { type: 'give', character: 'Ilse', target: 'Bram', key: 'the Sabre', amount: 1 }, // she doesn't have it
    { type: 'take', character: 'Ilse', key: 'Sabre', amount: 1 }, // it is in someone's hands
    { type: 'take', character: 'Bram', key: 'the Forged Pass', amount: 1 }, // it lies in the yard; he is at the gate
    { type: 'take', character: 'Ilse', key: 'forged pass', amount: 1, text: 'from under the trough' },
    { type: 'give', character: 'Captain Roz', target: 'Ilse', key: 'the Sabre', amount: 1, text: 'snatched from her belt' }, // a theft: from the loser
    { type: 'give', character: 'Ilse', target: 'the gate', key: 'the Sabre', amount: 1 }, // she is not at the gate
    { type: 'give', character: 'Ilse', target: 'the yard', key: 'the Sabre', amount: 1, text: 'dropped in the snow' },
  ]);
  assert.deepEqual(rejected.map((r) => r.why), [
    'Ilse does not have the Sabre',
    'Captain Roz has the Sabre: taking it from them is a give from Captain Roz to Ilse',
    'the Forged Pass is at the yard, and Bram is not',
    'Ilse is not at the gate',
  ]);
  assert.deepEqual(state.things, { 'the Storehouse Key': { holder: 'Captain Roz' }, 'the Sabre': { place: 'the yard' }, 'the Forged Pass': { holder: 'Ilse' } });
  assert.equal(edgeOf(state, bible, 'Captain Roz'), 0, 'the edge goes with the thing');

  // On the page: a thing changing hands is news; one the bible hides only for admins.
  const detail = { applied, decisions: {} };
  assert.deepEqual(changesOf(detail).map((c) => c.text), ['the Sabre passes from Captain Roz to Ilse (snatched from her belt)', 'Ilse leaves the Sabre at the yard (dropped in the snow)']);
  assert.ok(changesOf(detail, { admin: true }).some((c) => c.text === 'Ilse picks up the Forged Pass at the yard (from under the trough)'));
  assert.ok(salienceOf(detail) >= 14, 'an hour in which such things change hands matters');
  const snapshot = snapshotOf(state, bible);
  assert.deepEqual(snapshot.things, [{ name: 'the Storehouse Key', holder: 'Captain Roz' }, { name: 'the Sabre', place: 'the yard' }, { name: 'the Forged Pass', holder: 'Ilse', hidden: true }]);
  assert.deepEqual(publicSnapshot(snapshot).things.map((t) => t.name), ['the Storehouse Key', 'the Sabre']);

  // The same effects again, as an hour replayed from its record, give the same world.
  const again = initialState(bible);
  applyEffects(again, bible, applied);
  assert.deepEqual(again.things, state.things);
});

test('a closed place lets in only who holds its key, and the others while the holder is inside', () => {
  const bible = fort();
  const state = initialState(bible);
  assert.deepEqual(canEnter(state, bible, 'Ilse', 'the storehouse'), { ok: false, key: 'the Storehouse Key', holder: 'Captain Roz' });
  assert.equal(canEnter(state, bible, 'Captain Roz', 'the storehouse').ok, true);
  assert.equal(canEnter(state, bible, 'Ilse', 'the gate').ok, true);

  let result = applyEffects(state, bible, [{ type: 'move', character: 'Ilse', target: 'the storehouse' }]);
  assert.equal(result.rejected[0].why, 'the storehouse is closed to anyone without the Storehouse Key (Captain Roz has it)');
  result = applyEffects(state, bible, [
    { type: 'move', character: 'Captain Roz', target: 'the storehouse' },
    { type: 'move', character: 'Ilse', target: 'storehouse' }, // the door is open while she is in there
    { type: 'move', character: 'Captain Roz', target: 'the yard' },
    { type: 'move', character: 'Ilse', target: 'the yard' }, // leaving is always possible
    { type: 'move', character: 'Ilse', target: 'the storehouse' },
  ]);
  assert.equal(result.applied.length, 4);
  assert.match(result.rejected[0].why, /closed to anyone without the Storehouse Key/);
});

test('stores kept behind a door feed only those who can go in: the holder of the key decides who eats', () => {
  const bible = fort();
  const state = initialState(bible);
  assert.equal(storesOpenTo(state, bible, 'Captain Roz', 'biscuit').ok, true);
  assert.equal(storesOpenTo(state, bible, 'Ilse', 'biscuit').ok, false);

  const { applied, rejected } = applyEffects(state, bible, [
    { type: 'take', character: 'Ilse', key: 'biscuit', amount: 2 },
    { type: 'use', character: 'Bram', key: 'biscuit', amount: 1 },
    { type: 'take', character: 'Captain Roz', key: 'biscuit', amount: 3 },
    { type: 'give', character: 'Captain Roz', target: 'Bram', key: 'biscuit', amount: 1 },
  ]);
  assert.deepEqual(rejected.map((r) => r.why), [
    'the stores of biscuit are kept at the storehouse, closed to anyone without the Storehouse Key (Captain Roz has it)',
    'Bram has no biscuit, and the stores are kept at the storehouse, closed to anyone without the Storehouse Key (Captain Roz has it)',
  ]);
  assert.equal(applied.length, 2);
  assert.equal(state.characters.Bram.holdings.biscuit, 1);

  // Starving beside a locked door: nobody eats from the stores along the way, except who can open them.
  for (const c of Object.values(state.characters)) c.needs.hunger = 90;
  state.characters.Bram.holdings.biscuit = 0;
  state.characters['Captain Roz'].holdings.biscuit = 0;
  const meals = eatAlongTheWay(state, bible, []);
  assert.deepEqual(meals.filter((m) => m.type === 'use').map((m) => m.character), ['Captain Roz']);

  // The narrator and the hungry are told outright.
  const prompt = narratorPrompt({ bible, state, tick: 3, recent: [], decisions: {}, worldRoll: 9, notes: [] });
  assert.match(prompt, /## Things there is only one of\n- the Storehouse Key: Captain Roz has it\. Opens the storehouse\.\n- the Sabre: Captain Roz has it\. Dice \+2\./);
  assert.match(prompt, /Captain Roz: awake, at the yard.*; holds the Storehouse Key and the Sabre;/);
  assert.match(prompt, /- Ilse is starving \(hunger 90\) and carries no food and can't get at the stores \(kept at the storehouse, closed without the Storehouse Key, which Captain Roz has\)/);
  const ilse = perceptionPrompt({ bible, state, name: 'Ilse', tick: 3 });
  assert.match(ilse, /Captain Roz \(looks calm, has the Storehouse Key, has the Sabre\)/);
  assert.match(ilse, /# Closed to you now\nthe storehouse \(you would need the Storehouse Key, which Captain Roz has\)\./);
  assert.match(ilse, /The biscuit is kept at the storehouse, closed to you: you get none unless whoever holds the Storehouse Key lets you in or gives you some\./);
  assert.match(ilse, /# Lying here, for anyone to pick up\n- the Forged Pass:/);
  const roz = perceptionPrompt({ bible, state, name: 'Captain Roz', tick: 3 });
  assert.match(roz, /# You alone hold\n- the Storehouse Key: It opens the storehouse: who has it decides who eats\. It opens the storehouse: nobody else gets in unless you are inside\.\n- the Sabre: .* It helps whatever you try\./);

  // Characters are told of the things in plain sight; who starts with what, and what is hidden, only the narrator.
  assert.match(bibleText(bible, { secrets: false }), /## Things there is only one of\n- the Storehouse Key: /);
  assert.doesNotMatch(bibleText(bible, { secrets: false }), /Forged Pass|At the start/);
  assert.match(bibleText(bible), /- the Forged Pass \(the others can't see who has it\): .* At the start: at the yard\./);
  assert.match(bibleText(bible), /The common stock of biscuit is kept at the storehouse: only who can go in there can take from it\./);
});

test('what someone alone held lies with them when they die, and the check reads a bible\'s things', () => {
  const bible = fort();
  const state = initialState(bible);
  state.characters['Captain Roz'].needs.health = 1;
  state.characters['Captain Roz'].needs.hunger = 100;
  const notes = passHour(state, 2, bible);
  assert.equal(state.characters['Captain Roz'].status, 'dead');
  assert.deepEqual(state.things['the Storehouse Key'], { place: 'the yard' });
  assert.ok(notes.includes('the Storehouse Key, which Captain Roz had, now lies at the yard.'));
  // The key lies in the yard: nobody is let in until someone picks it up.
  assert.equal(canEnter(state, bible, 'Ilse', 'the storehouse').ok, false);
  applyEffects(state, bible, [{ type: 'take', character: 'Ilse', key: 'the Storehouse Key', amount: 1 }]);
  assert.equal(canEnter(state, bible, 'Ilse', 'the storehouse').ok, true);

  const good = checkBible(fort());
  assert.deepEqual(good.fix.filter((f) => /Key|Sabre|Pass/.test(f)), []);
  assert.ok(good.notes.includes('The common stock of biscuit is kept at the storehouse, which only the Storehouse Key opens: whoever holds it decides who gets any.'));
  const bad = fort();
  bad.things[0].opens = 'the cellar';
  bad.things[1].heldBy = 'Nobody Here';
  bad.things[2].name = 'the Sabre';
  const { fix } = checkBible(bad);
  assert.ok(fix.includes('the Storehouse Key opens "the cellar", which is not one of the places.'));
  assert.ok(fix.includes('the Sabre starts with "Nobody Here", who is not in the cast.'));
  assert.ok(fix.some((f) => /The thing "the Sabre" has no name of its own/.test(f)));
});

/** Minds scripted by hand: `replies[name]` is what they answer, turn by turn; the narrator's prompt is kept. */
function scripted({ decisions, replies = {}, narration = {} }) {
  const saw = { narrator: '', replies: [] };
  const turn = {};
  const record = (purpose) => ({ purpose, model: 'test' });
  return {
    saw,
    kind: 'claude',
    decide: async ({ name }) => ({ record: record(`mind of ${name}`), result: decisions[name] }),
    reply: async (call) => {
      saw.replies.push({ name: call.name, heard: call.lines.map((l) => `${l.who}: ${l.say}`), meant: call.meant, prompt: replyPrompt(call) });
      const mine = replies[call.name] ?? [];
      const i = (turn[call.name] = (turn[call.name] ?? 0) + 1) - 1;
      return { record: record(`talk of ${call.name}`), result: typeof mine === 'function' ? mine(i, call) : mine[i] ?? { say: '', thought: '', act: '', done: true } };
    },
    narrate: async (hour) => {
      saw.narrator = narratorPrompt(hour);
      return { record: record('narrator'), result: { headline: 'Talk', summary: 'They talk.', prose: 'They talk.', effects: [], witnessed: [], moment: NO_MOMENT, ...narration } };
    },
  };
}
const says = (say, extra = {}) => ({ say, thought: `(${say.slice(0, 12)})`, act: '', done: false, ...extra });

test('people in the same place answer each other, in turn, each hearing what was said before', async () => {
  const bible = fort();
  const state = initialState(bible);
  const minds = scripted({
    decisions: {
      'Captain Roz': { thought: 'She wants the key.', intention: 'Count the stores.', say: '', mood: 'wary' },
      Ilse: { thought: 'Now or never.', intention: 'Get the key from Roz.', say: 'Captain, let me fetch the flour myself.', mood: 'bold' },
      Bram: { thought: 'Cold.', intention: 'Keep watch.', say: 'All quiet.', mood: 'bored' },
    },
    replies: {
      'Captain Roz': [says('The key stays on my belt, Ilse.'), says('No. And ask me again and you sleep in the yard.', { done: true })],
      Ilse: [says('Then come and unlock it for me. The bread will not bake itself.', { act: 'I follow the captain to the storehouse.' })],
    },
  });
  const hour = await runHour({ minds, bible, state, tick: 3, recent: [], random: randomFrom(5) });
  const [scene] = hour.tick.detail.talk;
  assert.equal(hour.tick.detail.talk.length, 1, 'Bram is alone at the gate: no talk there');
  assert.equal(scene.place, 'the yard');
  assert.deepEqual(scene.lines.map((l) => `${l.who}: ${l.say}`), [
    'Ilse: Captain, let me fetch the flour myself.',
    'Captain Roz: The key stays on my belt, Ilse.',
    'Ilse: Then come and unlock it for me. The bread will not bake itself.',
    'Captain Roz: No. And ask me again and you sleep in the yard.',
  ]);
  assert.equal(scene.cut, undefined, 'it ended by itself: Roz was done, and Ilse let her last word stand');
  // Each heard everything said before their turn.
  assert.deepEqual(minds.saw.replies[1].heard, ['Ilse: Captain, let me fetch the flour myself.', 'Captain Roz: The key stays on my belt, Ilse.']);
  assert.match(minds.saw.replies[1].prompt, /# Said at the yard just now, in order\n- You: "Captain, let me fetch the flour myself\."\n- Captain Roz: "The key stays on my belt, Ilse\."\n\nIt is your turn to speak/);
  assert.match(minds.saw.replies[1].prompt, /# This hour\nYou set out to: Get the key from Roz\./);
  // The books of the hour: what each said first, what they now do, and Bram's words, said to nobody.
  const d = hour.tick.detail.decisions;
  assert.equal(d['Captain Roz'].say, 'The key stays on my belt, Ilse.');
  assert.equal(d.Ilse.act, 'I follow the captain to the storehouse.');
  assert.equal(d.Bram.say, 'All quiet.');
  assert.equal(hour.state.characters.Ilse.mind.intention, 'I follow the captain to the storehouse.');
  // The narrator is given the exchange in order, and each line only once.
  assert.match(minds.saw.narrator, /## Said this hour, place by place, in order \(these words were said; what comes of them is yours\)\nAt the yard:\n- Ilse: "Captain, let me fetch the flour myself\."\n- Captain Roz: "The key stays on my belt, Ilse\."/);
  assert.match(minds.saw.narrator, /- Ilse \(dice \d+\/20\) tries: Get the key from Roz\. Thinks: Now or never\. After the talk: I follow the captain to the storehouse\./);
  assert.match(minds.saw.narrator, /- Bram \(dice \d+\/20\) tries: Keep watch\. Says: "All quiet\." Thinks: Cold\./);
  assert.match(minds.saw.narrator, /- Captain Roz \(dice \d+\/20, \+2 of it from what they hold\) tries: Count the stores\. Thinks:/);
  assert.equal(hour.records.filter((r) => r.purpose.startsWith('talk of')).length, 4, 'three answers, and Ilse asked once more, who kept quiet');

  // On the page: the talk in order for everyone; what they thought as they spoke only for admins.
  assert.deepEqual(talkShown(hour.tick.detail)[0].lines[1], { who: 'Captain Roz', say: 'The key stays on my belt, Ilse.' });
  assert.equal(talkShown(hour.tick.detail, { admin: true })[0].lines[1].thought, '(The key stay)');
  assert.equal(voicesOf(hour.tick.detail).Ilse.say, 'Captain, let me fetch the flour myself.');
  assert.equal(voicesOf(hour.tick.detail, { admin: true }).Ilse.act, 'I follow the captain to the storehouse.');
});

test('talk cannot go on for ever: a line each time at most three, ten a place, twelve answers an hour, and no saying it again', async () => {
  const bible = fort();
  for (const c of bible.characters) c.location = 'the yard';
  const opening = (say) => ({ thought: '.', intention: 'Talk.', say, mood: 'calm' });

  // Two who would never stop: each is cut off at three lines.
  let minds = scripted({
    decisions: { 'Captain Roz': opening('Well?'), Ilse: opening('') },
    replies: {
      'Captain Roz': (i) => says(['Who took the powder from the magazine?', 'Somebody sold it in the village, I am told.', 'Then the thaw will find us with empty guns.', 'Enough for today.'][i]),
      Ilse: (i) => says(['Not me, Captain: I never leave my kitchen.', 'Ask the sentry who sleeps through his watch.', 'Better empty guns than empty bellies, I say.', 'As you wish.'][i]),
    },
  });
  let state = initialState(bible);
  state.characters.Bram.status = 'asleep';
  let talk = await talkOf({ minds, bible, state, tick: 3, decisions: { 'Captain Roz': { ...opening('Well?'), roll: 12 }, Ilse: { ...opening(''), roll: 8 } } });
  assert.equal(talk[0].lines.length, 2 * TALK.each);
  assert.deepEqual(talk[0].lines.map((l) => l.who), ['Captain Roz', 'Ilse', 'Captain Roz', 'Ilse', 'Captain Roz', 'Ilse']);

  // Saying the same thing again counts as silence, and ends their part in it.
  minds = scripted({
    decisions: {},
    replies: { 'Captain Roz': () => says('The key stays on my belt and that is my last word.'), Ilse: () => says('Give me the key to the storehouse, Captain.') },
  });
  talk = await talkOf({ minds, bible, state, tick: 3, decisions: { 'Captain Roz': { ...opening(''), roll: 12 }, Ilse: { ...opening('Give me the key to the storehouse, Captain.'), roll: 8 } } });
  assert.deepEqual(talk[0].lines.map((l) => l.who), ['Ilse', 'Captain Roz'], 'Ilse only repeats herself, so Roz has the last word');

  // Whoever is spoken to by name answers first, whatever the turn order.
  state = initialState(bible);
  minds = scripted({ decisions: {}, replies: { Bram: [says('Here, Captain.', { done: true })], Ilse: [says('I heard nothing.', { done: true })] } });
  talk = await talkOf({
    minds,
    bible,
    state,
    tick: 3,
    decisions: { 'Captain Roz': { ...opening('Bram, where were you last night?'), roll: 15 }, Ilse: { ...opening(''), roll: 10 }, Bram: { ...opening(''), roll: 5 } },
  });
  assert.deepEqual(talk[0].lines.map((l) => l.who).slice(0, 2), ['Captain Roz', 'Bram']);

  // A whole hour has twelve answers and no more; those never asked keep the words they had meant to say.
  const crowd = fort();
  crowd.places = Array.from({ length: 5 }, (_, i) => ({ name: `room ${i}`, description: '.' }));
  crowd.things = [];
  crowd.resources[0].keptAt = '';
  crowd.characters = Array.from({ length: 10 }, (_, i) => ({ ...crowd.characters[0], name: `Person${i}`, location: `room ${Math.floor(i / 2)}` }));
  state = initialState(crowd);
  const decisions = Object.fromEntries(crowd.characters.map((c, i) => [c.name, { ...opening(`Opening words of person ${i}.`), roll: 20 - i }]));
  minds = scripted({ decisions: {}, replies: Object.fromEntries(crowd.characters.map((c) => [c.name, (i) => says([`${c.name} here: the roof leaks again.`, `And who pays for the nails, I ask you?`, `Never mind, it can wait until spring.`][i] ?? '')])) });
  const records = [];
  talk = await talkOf({ minds, bible: crowd, state, tick: 3, decisions, records });
  assert.equal(records.length, TALK.calls);
  assert.equal(talk.length, 5);
  assert.ok(talk.some((t) => t.cut === 'budget'));
  for (const t of talk) assert.ok(t.lines.length <= TALK.place && t.lines.length >= 2, 'everyone who meant to speak did');

  // Minds that cannot answer (the placeholder) have no talk; and the health report counts what was said.
  assert.deepEqual(await talkOf({ minds: { kind: 'placeholder' }, bible, state, tick: 3, decisions }), []);
  const health = healthOf({ bible: crowd, state, ticks: [{ n: 3, summary: 'x', salience: 1, detail: { decisions, talk, applied: [], rejected: [] } }], calls: [{ purpose: 'talk of Person0', n: 12, usd: 0.004 }] });
  assert.equal(health.talk.scenes, 5);
  assert.equal(health.talk.lines, talk.reduce((n, t) => n + t.lines.length, 0));
  assert.equal(health.cost.byKind.talk.n, 12);
});
