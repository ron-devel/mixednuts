// Placeholder minds: the same three calls as Claude's (bible, decide, narrate), played by simple rules, for free.
// They drive the demo world and the tests. Same world, same tick, same dice: same story.
import { hashText, randomFrom } from './rng.js';
import { clockAt, companions } from './rules.js';

const NAMES = ['Ana', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Greta', 'Hugo', 'Ines', 'Jory'];
const ROLES = ['the baker', 'a fisher', 'the schoolteacher', 'a newcomer', 'the innkeeper', 'a retired sailor'];
const PLACES = ['the harbour', 'the square', 'the inn', 'the lighthouse path'];
const DRIVES = ['ambition', 'faith', 'fear', 'desire', 'pride'];
const WEATHER = ['A thin rain drifts in.', 'The wind turns.', 'The light goes gold and long.', 'Fog rolls up from the water.', 'It is very still.'];

/** The placeholder village from above (see src/sim/plan.js): harbour, square, inn, and the lighthouse path out on its own. */
export const PLACEHOLDER_MAP = `~~~~~~~~~~~~~~~~~~~~~~
AAAAAA~~~~~~~~~~~~~~~~
AAAAAA.....BBBBB
AAAAAA     BBBBB....CCC
   .       BBBBB    CCC
   .         .
   .         .
   ...........
        .
        .
        ......
             .
             DD
             DD`;

/** A small made-up bible from the seed: bread is short, and the supply boat is two days out. */
export function placeholderBible(seed) {
  const r = randomFrom(hashText(seed));
  const names = r.shuffle(NAMES).slice(0, 4);
  return {
    title: seed.length > 48 ? `${seed.slice(0, 45)}…` : seed,
    premise: `A placeholder world grown from the seed "${seed}": bread is short until the supply boat comes. The real story begins with Claude's minds.`,
    setting: 'A small place where everyone knows everyone, and not everything is said aloud.',
    tone: 'Quiet, curious, a little mysterious.',
    gameMasterStyle: 'Fair, by the dice.',
    artStyle: 'Muted watercolour, cold winter light, northern fishing village, around 1900.',
    places: PLACES.map((name) => ({ name, description: 'Where people pass by and notice things.' })),
    map: PLACEHOLDER_MAP,
    needs: ['hunger'],
    worldNeeds: [],
    conditions: [],
    meters: [],
    things: [],
    resources: [
      { name: 'bread', unit: 'loaf', description: 'Baked once a day, never enough.', worldStock: 8, relieves: 'hunger', perUnit: 30, keptAt: '' },
      { name: 'coins', unit: 'coin', description: 'Old silver.', worldStock: 0, relieves: 'none', perUnit: 0, keptAt: '' },
    ],
    drives: DRIVES,
    countdowns: [{ name: 'The supply boat', days: 2, description: 'The boat brings flour, if the weather holds.' }],
    characters: names.map((name) => ({
      name,
      role: r.pick(ROLES),
      personality: 'Careful with words, quick to notice.',
      looks: `${r.pick(['Young', 'Middle-aged', 'Old'])}, ${r.pick(['dark hair', 'grey hair', 'red hair', 'fair hair'])}, in a ${r.pick(['wool coat', 'oilskin', 'knitted jumper', 'shawl'])}.`,
      goal: 'To get through the winter without owing anyone.',
      secret: 'Something they have never told anyone.',
      location: r.pick(PLACES),
      conditions: [],
      holdings: [
        { resource: 'bread', amount: r.roll(3) - 1 },
        { resource: 'coins', amount: r.roll(6) },
      ],
      drives: DRIVES.map((d) => ({ name: d, value: r.roll(11) - 1 })),
    })),
    bonds: [
      { from: names[0], to: names[1], aspect: 'attraction', value: 4, why: 'A summer they both remember.' },
      { from: names[2], to: names[0], aspect: 'resentment', value: 3, why: 'An old debt.' },
      { from: names[3], to: names[2], aspect: 'trust', value: 5, why: 'They grew up together.' },
    ],
  };
}

const foodsOf = (bible) => bible.resources.filter((x) => x.relieves === 'hunger').map((x) => x.name);
const has = (holdings, r) => (holdings[r] ?? 0) > 0;

/** What a character tries: eat if hungry, then find food (take, ask, steal, search), rest, talk or wander. */
export function placeholderDecision({ bible, state, name, tick }) {
  const c = state.characters[name];
  const r = randomFrom((hashText(name) ^ Math.imul(tick, 0x9e3779b1)) >>> 0);
  const foods = foodsOf(bible);
  const here = companions(state, name).filter((o) => o.status === 'awake');
  const hungry = (c.needs.hunger ?? 0) >= 45;
  const mine = foods.find((f) => has(c.holdings, f));
  const stored = foods.find((f) => has(state.stock, f));
  const holder = here.find((o) => foods.some((f) => has(state.characters[o.name].holdings, f)));
  const elsewhere = bible.places.map((p) => p.name).filter((p) => p !== c.location);

  let plan;
  if (hungry && mine) plan = { act: 'eat', key: mine };
  else if (hungry && stored) plan = { act: 'take', key: stored };
  else if (hungry && holder) {
    const grudge = c.feelings[holder.name]?.resentment ?? 0;
    const food = foods.find((f) => has(state.characters[holder.name].holdings, f));
    plan = { act: c.needs.hunger >= 70 || grudge >= 3 ? 'steal' : 'ask', key: food, target: holder.name };
  } else if (hungry) plan = { act: 'search', target: r.pick(elsewhere) };
  else if ((c.needs.energy ?? 100) <= 25) plan = { act: 'rest' };
  else if (here.length && r.float() < 0.5) plan = { act: 'talk', target: r.pick(here).name };
  else plan = { act: 'move', target: r.pick(elsewhere) };

  const t = plan.target;
  const words = {
    eat: [`I can't think on an empty stomach.`, `Eat some ${plan.key}.`, '', 'relieved'],
    take: [`There is still ${plan.key} in the stores. Before it's gone.`, `Take ${plan.key} from the common stores.`, '', 'anxious'],
    ask: [`${t} has ${plan.key}. Asking costs me my pride, but I'm hungry.`, `Ask ${t} for some ${plan.key}.`, `Could you spare a little ${plan.key}?`, 'humble'],
    steal: [`${t} won't miss it. And if they do, they owe me.`, `Steal ${plan.key} from ${t} without being seen.`, '', 'desperate'],
    search: [`There must be food somewhere.`, `Go to ${t} and look for something to eat.`, '', 'hungry'],
    rest: ['I need to sit down.', 'Rest for an hour.', '', 'tired'],
    talk: [`I should talk to ${t}.`, `Talk with ${t}.`, `${t}, have you got a minute?`, 'curious'],
    move: [`I can't stay here all day.`, `Walk to ${t}.`, '', 'restless'],
  }[plan.act];
  return { thought: words[0], intention: words[1], say: words[2], mood: words[3], plan };
}

/** The narrator's side: each plan meets its dice, and the effects follow the rules. */
export function placeholderNarration({ bible, state, tick, decisions, worldRoll, momentsLeft = 0, events: sent = [] }) {
  const r = randomFrom((hashText(bible.title) ^ Math.imul(tick, 0x85ebca6b)) >>> 0);
  const foods = foodsOf(bible);
  const effects = [];
  const events = []; // { line, place, who: only these remember it (or everyone at the place), weight }
  const at = (name) => state.characters[name].location;
  const fx = (type, character, rest = {}) => effects.push({ type, character, target: '', key: '', amount: 0, text: '', ...rest });

  for (const [name, d] of Object.entries(decisions)) {
    const { act, key, target } = d.plan ?? { act: 'idle' };
    const roll = d.roll;
    const place = at(name);
    if (act === 'eat') {
      fx('use', name, { key, amount: 1 });
      events.push({ line: `${name} eats, slowly, making it last.`, place, weight: 1 });
    } else if (act === 'take') {
      const n = roll >= 15 ? 2 : 1;
      fx('take', name, { key, amount: n });
      events.push({ line: `${name} takes ${n} ${key} from the stores${n > 1 ? ' while nobody is counting' : ''}.`, place, weight: 2 });
    } else if (act === 'ask') {
      if (roll >= 10) {
        fx('give', target, { target: name, key, amount: 1, text: 'shared' });
        fx('feeling', name, { target, key: 'trust', amount: 1, text: 'shared their food' });
        fx('feeling', target, { target: name, key: 'affection', amount: 1, text: 'was grateful' });
        events.push({ line: `${name} asks ${target} for ${key}, and ${target} shares.`, place, weight: 3 });
      } else {
        fx('feeling', name, { target, key: 'resentment', amount: 2, text: 'refused to share' });
        events.push({ line: `${name} asks ${target} for ${key}. ${target} says there is none to spare.`, place, weight: 4 });
      }
    } else if (act === 'steal') {
      if (roll >= 12) {
        fx('give', target, { target: name, key, amount: 1, text: 'stolen' });
        events.push({ line: `${name} slips some ${key} from ${target}'s things. Nobody sees.`, place, who: [name], weight: 5 });
        events.push({ line: `Some of ${target}'s ${key} is gone.`, place: at(target), who: [target], weight: 0, hidden: true });
      } else {
        fx('feeling', target, { target: name, key: 'trust', amount: -3, text: 'caught stealing' });
        fx('feeling', target, { target: name, key: 'resentment', amount: 3, text: 'caught stealing' });
        fx('drive', name, { key: bible.drives.includes('fear') ? 'fear' : bible.drives[0], amount: 1, text: 'caught' });
        events.push({ line: `${target} catches ${name} with a hand in their bag.`, place, weight: 6 });
      }
    } else if (act === 'search') {
      fx('move', name, { target });
      if (roll >= 16) {
        fx('world', '', { key: foods[0], amount: 1, text: `${name} finds some` });
        fx('take', name, { key: foods[0], amount: 1 });
        events.push({ line: `${name} searches ${target} and finds a little ${foods[0]}.`, place: target, weight: 3 });
      } else events.push({ line: `${name} searches ${target} and finds nothing.`, place: target, weight: 1 });
    } else if (act === 'rest') {
      fx('need', name, { key: 'energy', amount: 15, text: 'rested' });
      events.push({ line: `${name} rests for an hour.`, place, weight: 0 });
    } else if (act === 'talk') {
      const warm = roll > 4;
      fx('feeling', name, { target, key: warm ? 'affection' : 'resentment', amount: 1, text: warm ? 'a good talk' : 'an argument' });
      fx('feeling', target, { target: name, key: warm ? 'affection' : 'resentment', amount: 1, text: warm ? 'a good talk' : 'an argument' });
      events.push({ line: warm ? `${name} and ${target} talk for a while.` : `${name} and ${target} end up arguing.`, place, weight: warm ? 1 : 3 });
    } else if (act === 'move') {
      fx('move', name, { target });
      events.push({ line: `${name} walks to ${target}.`, place: target, weight: 0 });
    }
  }

  // What the gods sent: it simply happens, and everyone hears of it.
  for (const text of sent) events.push({ line: `Out of nowhere: ${String(text).replace(/\.?$/, '.')}`, place: '', weight: 8 });

  // Deadlines that came due: the supply boat brings bread and leaves again.
  for (const cd of state.countdowns) {
    if (cd.days > 0 || !foods.length) continue;
    fx('world', '', { key: foods[0], amount: 10, text: `${cd.name} arrived` });
    fx('countdown', '', { key: cd.name, amount: 2, text: 'next one' });
    events.push({ line: `${cd.name} comes in at last, low in the water.`, place: '', weight: 7 });
  }
  if (worldRoll === 1 && foods.length) {
    fx('world', '', { key: foods[0], amount: -2, text: 'mice in the stores' });
    events.push({ line: 'Mice have been at the stores.', place: '', weight: 4 });
  } else if (worldRoll === 20 && foods.length) {
    fx('world', '', { key: foods[0], amount: 3, text: 'a gift' });
    events.push({ line: `Someone leaves ${foods[0]} at the door of the stores, unsigned.`, place: '', weight: 4 });
  }

  // Who remembers what: everyone at the place (or everywhere, for news), unless it was done unseen.
  const witnessed = [];
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status !== 'awake') continue;
    const seen = events.filter((e) => (e.who ? e.who.includes(name) : !e.place || e.place === c.location || decisions[name]?.plan?.target === e.place));
    if (seen.length) witnessed.push({ character: name, memory: seen.map((e) => e.line).join(' ') });
  }

  const told = events.filter((e) => !e.hidden).sort((a, b) => b.weight - a.weight);
  const night = !Object.keys(decisions).length && !sent.length;
  // A picture for the big moments: someone caught, the boat coming in.
  const big = told[0]?.weight >= 5 && momentsLeft > 0 ? told[0] : null;
  const inIt = big ? Object.keys(state.characters).filter((n) => big.line.includes(n)) : [];
  return {
    moment: big ? { picture: true, scene: big.line, people: inIt } : { picture: false, scene: '', people: [] },
    headline: night ? 'The night passes' : told[0] ? headlineOf(told[0].line) : 'A quiet hour',
    summary: night ? 'Everyone sleeps.' : told.slice(0, 2).map((e) => e.line).join(' ') || 'A quiet hour.',
    prose: night ? `${clockAt(tick).label.split(' (')[0]}. Everyone sleeps.` : [r.pick(WEATHER), ...told.map((e) => e.line)].join(' '),
    effects,
    witnessed,
  };
}

/** The first sentence of some prose (a summary when there is no better one). */
export const firstSentence = (prose) => (String(prose ?? '').match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? String(prose ?? '')).trim().slice(0, 300);

/** The first clause of a line, as a headline. */
const headlineOf = (line) => line.split(/[,.]/)[0].replace(/ (?:from|for|at|in|and finds)$/, '').trim();

const free = (purpose, result) => ({ record: { purpose, model: 'placeholder', ms: 0, costUsd: 0, reply: result }, result });

/** The placeholder minds, with the same shape as `claudeMinds`. */
export function placeholderMinds() {
  return {
    kind: 'placeholder',
    writeBible: async (seed) => free('bible', placeholderBible(seed)),
    drawMap: async () => free('map', { map: PLACEHOLDER_MAP }),
    decide: async (hour) => free(`mind of ${hour.name}`, placeholderDecision(hour)),
    narrate: async (hour) => free('narrator', placeholderNarration(hour)),
    writeChronicle: async ({ day, ticks }) =>
      free(`chronicle of day ${day}`, {
        title: `Day ${day}`,
        text: ticks.filter((t) => t.headline !== 'The night passes').map((t) => `${t.clock.split(', ')[1]}: ${t.headline}.`).join(' ') || 'A quiet day.',
        memo: `Day ${day}: ${ticks.length} hours told.`,
      }),
    summarize: async ({ hours }) => free('summaries', { summaries: hours.map((h) => ({ n: h.n, summary: firstSentence(h.prose) })) }),
    // The placeholder keeps the gist: the last few memories, added to what came before.
    recallLife: async ({ name, day, life, memories }) =>
      free(`life of ${name}, day ${day}`, { life: [life, ...memories.slice(-3)].filter(Boolean).join(' ').slice(-800) }),
  };
}
