// The world's rules: plain code, no network. The hard facts (needs, resources, sleep, countdowns) are kept
// here and can't be talked away; the soft ones (drives, feelings, goals) change only through the narrator's
// effects, which are checked and clamped here. Everything a tick does to the world goes through this file.

/** Each tick moves the world on by one hour of its own time. Tick 1 is day 1, 8 in the morning. */
export function clockAt(tick) {
  const hours = 8 + (tick - 1);
  const day = 1 + Math.floor(hours / 24);
  const hour = hours % 24;
  const part = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
  return { day, hour, part, label: `Day ${day}, ${String(hour).padStart(2, '0')}:00 (${part})` };
}

/**
 * Bodies: 0–100. Hunger rises (100 is starving), energy falls (0 is exhausted), health is health. A world tracks
 * only the needs its bible lists (none unless survival is central to it): untracked needs never reach a prompt,
 * so they cost no tokens. Tracking hunger or energy brings health with it (starving and exhaustion hurt).
 */
export const NEEDS = ['hunger', 'energy', 'health'];
const START = { hunger: 20, energy: 80, health: 100 };

/** The needs a world tracks, from its bible. */
export function trackedNeeds(bible) {
  const listed = NEEDS.filter((n) => (bible.needs ?? []).some((x) => same(x, n)));
  if (listed.length && !listed.includes('health')) listed.push('health');
  return NEEDS.filter((n) => listed.includes(n));
}
/** Feelings one character has towards another, −10 to 10. */
export const ASPECTS = ['trust', 'affection', 'attraction', 'resentment', 'jealousy'];
export const EFFECT_TYPES = ['move', 'give', 'take', 'use', 'world', 'countdown', 'need', 'drive', 'feeling', 'goal', 'wake', 'sleep'];
/** Effects about the world rather than one character. */
const WORLD_EFFECTS = ['world', 'countdown'];

/** How far one effect may push a soft number in one hour (a feeling by half its scale at most: a betrayal found out). */
export const MAX_STEP = { drive: 3, feeling: 5, need: 25 };
/** The smallest change of feeling that is kept: a passing impression isn't one. Smaller ones are raised to it. */
export const MIN_FEELING = 2;
/** Hours a feeling towards someone rests after it moved: it moves the same way again sooner only by a real blow. */
export const SETTLE_HOURS = 2;
export const BLOW = 3;
/** Memories each character keeps word for word; at the end of each world day they're folded into their life so far. */
export const MEMORY_LIMIT = 40;
/** Memories kept word for word after the day is folded in, so the next morning still remembers last night. */
export const MEMORIES_AFTER_DAY = 6;
/** Hours when everyone goes to sleep and wakes up (unless the narrator says otherwise). */
export const BEDTIME = 23;
export const WAKE_TIME = 6;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** The words of a name that tell it apart: lower case, no titles or articles, plurals made singular. */
const FILLER = new Set(['the', 'a', 'an', 'of', 'dr', 'mr', 'mrs', 'ms', 'miss', 'mx', 'sir', 'dame', 'prof', 'professor', 'captain', 'capt']);
const wordsOf = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !FILLER.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));

/**
 * Finds a name in a list and gives it as written there, or ''. Exact (any case) first; then leniently, as the
 * narrator writes them: "Mbali Okonkwo" or "Mbali" for "Dr. Mbali Okonkwo", "brick" for "Ration Bricks",
 * "the bridge" for "The Bridge". Lenient only when exactly one name fits.
 */
export function match(list, name) {
  const exact = list.find((x) => same(x, name));
  if (exact) return exact;
  const want = wordsOf(name);
  if (!want.length) return '';
  const fits = list.filter((x) => {
    const have = wordsOf(x);
    return want.every((w) => have.includes(w));
  });
  if (fits.length === 1) return fits[0];
  const whole = fits.filter((x) => wordsOf(x).length === want.length);
  return whole.length === 1 ? whole[0] : '';
}

/** The world's starting state from its bible. */
export function initialState(bible) {
  const places = bible.places.map((p) => p.name);
  const resources = bible.resources.map((r) => r.name);
  const drives = bible.drives;
  const needs = trackedNeeds(bible);
  const characters = {};
  for (const c of bible.characters) {
    const holdings = {};
    for (const h of c.holdings ?? []) {
      const r = match(resources, h.resource);
      if (r) holdings[r] = Math.max(0, num(h.amount));
    }
    const ownDrives = {};
    for (const d of drives) ownDrives[d] = 5;
    for (const d of c.drives ?? []) {
      const name = match(drives, d.name);
      if (name) ownDrives[name] = clamp(Math.round(num(d.value)), 0, 10);
    }
    characters[c.name] = {
      status: 'awake',
      location: match(places, c.location) || places[0],
      needs: Object.fromEntries(needs.map((n) => [n, START[n]])),
      holdings,
      drives: ownDrives,
      feelings: {},
      goals: { long: c.goal, today: '' },
      mood: 'calm',
      memories: [],
      life: '',
    };
  }
  for (const b of bible.bonds ?? []) {
    const from = match(Object.keys(characters), b.from);
    const to = match(Object.keys(characters), b.to);
    const aspect = match(ASPECTS, b.aspect);
    if (from && to && from !== to && aspect) feelingsOf(characters[from], to)[aspect] = clamp(Math.round(num(b.value)), -10, 10);
  }
  const stock = {};
  for (const r of bible.resources) stock[r.name] = Math.max(0, num(r.worldStock));
  const countdowns = (bible.countdowns ?? []).map((c) => ({ name: c.name, days: Math.max(0, Math.round(num(c.days))), description: c.description ?? '' }));
  return { needs, characters, stock, countdowns, notes: [] };
}

function feelingsOf(character, other) {
  character.feelings[other] ??= Object.fromEntries(ASPECTS.map((a) => [a, 0]));
  return character.feelings[other];
}

/** Who decides something this hour: everyone awake. Sleeping and dead characters don't. */
export const actors = (state) => Object.keys(state.characters).filter((name) => state.characters[name].status === 'awake');

/** Who else is at the same place, and whether they're awake. */
export const companions = (state, name) =>
  Object.entries(state.characters)
    .filter(([other, c]) => other !== name && c.location === state.characters[name].location && c.status !== 'dead')
    .map(([other, c]) => ({ name: other, status: c.status, mood: c.mood }));

/** Words for a need's level, for prompts. */
export function needWord(need, value) {
  if (need === 'hunger') return value >= 90 ? 'starving' : value >= 70 ? 'very hungry' : value >= 45 ? 'hungry' : value >= 20 ? 'peckish' : 'fed';
  if (need === 'energy') return value <= 10 ? 'exhausted' : value <= 30 ? 'tired' : value <= 60 ? 'all right' : 'rested';
  return value <= 20 ? 'gravely ill' : value <= 50 ? 'unwell' : value <= 80 ? 'a bit worn' : 'healthy';
}

/**
 * Applies the narrator's effects in order, checking each against the rules. Gives the effects that were
 * applied and the ones rejected, with why. Never throws: a bad effect is just rejected.
 */
export function applyEffects(state, bible, effects, { tick } = {}) {
  // With `tick` (an hour being told now) feelings move in steps that show; without it (an hour played again from
  // its record, a god's change) effects apply exactly as given.
  const live = Number.isFinite(tick);
  if (live) state.felt = (state.felt ?? []).filter((x) => tick - x.tick <= SETTLE_HOURS);
  const applied = [];
  const rejected = [];
  const names = Object.keys(state.characters);
  const places = bible.places.map((p) => p.name);
  const resources = bible.resources.map((r) => r.name);
  const reject = (effect, why) => rejected.push({ effect, why });

  for (const raw of effects ?? []) {
    const effect = { ...raw };
    const type = match(EFFECT_TYPES, effect.type);
    if (!type) {
      reject(effect, 'unknown type');
      continue;
    }
    const who = match(names, effect.character);
    const c = state.characters[who];
    if (!WORLD_EFFECTS.includes(type) && !c) {
      reject(effect, 'unknown character');
      continue;
    }
    if (c?.status === 'dead') {
      reject(effect, `${who} is dead`);
      continue;
    }
    const amount = num(effect.amount);

    if (type === 'move') {
      const place = match(places, effect.target);
      if (!place) reject(effect, 'unknown place');
      else if (c.status !== 'awake') reject(effect, `${who} is asleep`);
      else {
        c.location = place;
        applied.push({ type, character: who, target: place });
      }
    } else if (type === 'give') {
      const to = match(names, effect.target);
      const r = match(resources, effect.key);
      const n = Math.min(Math.max(0, amount), c.holdings[r] ?? 0);
      if (!to || to === who) reject(effect, 'unknown receiver');
      else if (!r) reject(effect, 'unknown resource');
      else if (n <= 0) reject(effect, `${who} has no ${r}`);
      else {
        c.holdings[r] -= n;
        state.characters[to].holdings[r] = (state.characters[to].holdings[r] ?? 0) + n;
        applied.push({ type, character: who, target: to, key: r, amount: n, text: effect.text ?? '' });
      }
    } else if (type === 'take') {
      const r = match(resources, effect.key);
      const n = Math.min(Math.max(0, amount), state.stock[r] ?? 0);
      if (!r) reject(effect, 'unknown resource');
      else if (n <= 0) reject(effect, `no ${r} left`);
      else {
        state.stock[r] -= n;
        c.holdings[r] = (c.holdings[r] ?? 0) + n;
        applied.push({ type, character: who, key: r, amount: n });
      }
    } else if (type === 'use') {
      // "Eats" with no resource named means the food, where the world has one kind of it.
      const r = bible.resources.find((x) => x.name === (match(resources, effect.key) || (String(effect.key ?? '').trim() ? '' : onlyFood(state, bible))));
      if (!r) {
        reject(effect, 'unknown resource');
        continue;
      }
      // The books follow the story: what they don't carry comes out of the common stores, when it is there.
      const wanted = Math.max(1, amount);
      const own = Math.min(wanted, c.holdings[r.name] ?? 0);
      const fromStores = Math.min(wanted - own, state.stock[r.name] ?? 0);
      const n = own + fromStores;
      if (n <= 0) reject(effect, `${who} has no ${r.name}, and the common stores have none`);
      else {
        if (fromStores > 0) {
          state.stock[r.name] -= fromStores;
          c.holdings[r.name] = (c.holdings[r.name] ?? 0) + fromStores;
          applied.push({ type: 'take', character: who, key: r.name, amount: fromStores });
        }
        c.holdings[r.name] -= n;
        const need = match(state.needs, r.relieves);
        if (need) {
          const relief = n * num(r.perUnit);
          c.needs[need] = clamp(c.needs[need] + (need === 'hunger' ? -relief : relief), 0, 100);
        }
        applied.push({ type, character: who, key: r.name, amount: n });
      }
    } else if (type === 'world') {
      const r = match(resources, effect.key);
      if (!r) reject(effect, 'unknown resource');
      else {
        const before = state.stock[r] ?? 0;
        state.stock[r] = Math.max(0, before + amount);
        applied.push({ type, key: r, amount: state.stock[r] - before, text: effect.text ?? '' });
      }
    } else if (type === 'countdown') {
      const cd = state.countdowns.find((x) => x.name === match(state.countdowns.map((y) => y.name), effect.key));
      if (!cd) reject(effect, 'unknown countdown');
      else {
        const before = cd.days;
        cd.days = clamp(Math.round(before + amount), 0, 365);
        applied.push({ type, key: cd.name, amount: cd.days - before, text: effect.text ?? '' });
      }
    } else if (type === 'need') {
      const need = match(state.needs, effect.key);
      if (!need) reject(effect, match(NEEDS, effect.key) ? 'this world does not track that need' : 'unknown need');
      else {
        const step = clamp(amount, -MAX_STEP.need, MAX_STEP.need);
        c.needs[need] = clamp(c.needs[need] + step, 0, 100);
        applied.push({ type, character: who, key: need, amount: step, text: effect.text ?? '' });
      }
    } else if (type === 'drive') {
      const drive = match(Object.keys(c.drives), effect.key);
      if (!drive) reject(effect, 'unknown drive');
      else {
        const before = c.drives[drive];
        c.drives[drive] = clamp(Math.round(before + clamp(amount, -MAX_STEP.drive, MAX_STEP.drive)), 0, 10);
        applied.push({ type, character: who, key: drive, amount: c.drives[drive] - before, text: effect.text ?? '' });
      }
    } else if (type === 'feeling') {
      const to = match(names, effect.target);
      const aspect = match(ASPECTS, effect.key);
      if (!to || to === who) reject(effect, 'unknown person');
      else if (!aspect) reject(effect, 'unknown feeling');
      else {
        const f = feelingsOf(c, to);
        const before = f[aspect];
        let step = Math.round(clamp(amount, -MAX_STEP.feeling, MAX_STEP.feeling));
        const id = `${who}>${to}>${aspect}`;
        if (live && step) {
          // Fewer, bigger steps: nothing under MIN_FEELING, and no drip (the same feeling, the same way, hour after hour).
          if (Math.abs(step) < MIN_FEELING) step = Math.sign(step) * MIN_FEELING;
          if (Math.abs(step) < BLOW && state.felt.some((x) => x.id === id && x.sign === Math.sign(step))) {
            reject(effect, `this feeling moved the same way in the last ${SETTLE_HOURS} hours: again only for something new and big (${BLOW} or more)`);
            continue;
          }
        }
        f[aspect] = clamp(before + step, -10, 10);
        if (live && f[aspect] !== before) state.felt.push({ tick, id, sign: Math.sign(step) });
        applied.push({ type, character: who, target: to, key: aspect, amount: f[aspect] - before, text: effect.text ?? '' });
      }
    } else if (type === 'goal') {
      const which = match(['long', 'today'], effect.key);
      const text = String(effect.text ?? '').trim().slice(0, 300);
      if (!which) reject(effect, 'goal must be "long" or "today"');
      else if (!text) reject(effect, 'empty goal');
      else {
        c.goals[which] = text;
        applied.push({ type, character: who, key: which, text });
      }
    } else if (type === 'wake' || type === 'sleep') {
      c.status = type === 'wake' ? 'awake' : 'asleep';
      applied.push({ type, character: who });
    }
  }
  return { applied, rejected };
}

/** The resources that still hunger, in a world that tracks it. */
export function foodsOf(state, bible) {
  if (!state.needs.includes('hunger')) return [];
  return bible.resources.filter((r) => match(['hunger'], r.relieves) && num(r.perUnit) > 0).map((r) => r.name);
}
/** The world's food, when it has exactly one kind (so "eats" needs no name), or ''. */
function onlyFood(state, bible) {
  const foods = foodsOf(state, bible);
  return foods.length === 1 ? foods[0] : '';
}

/** From this hunger on, someone who carries food eats it without being told. */
export const HUNGRY = 70;
/** From this hunger on it costs health, so nobody waits to be told: they eat, from the common stores if they carry nothing, asleep or not. */
export const FAMISHED = 80;

/**
 * People eat along the way, whatever else they're doing: anyone awake and very hungry who carries food and
 * didn't eat this hour eats one. And nobody starves beside food: whoever is famished eats one, from what they
 * carry or else from the common stores (a sleeper wakes for it). Real hunger begins when the stores are empty.
 */
export function eatAlongTheWay(state, bible, appliedThisHour = []) {
  const foods = foodsOf(state, bible);
  if (!foods.length) return [];
  const ate = new Set(appliedThisHour.filter((a) => a.type === 'use' && foods.includes(a.key)).map((a) => a.character));
  const meals = [];
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === 'dead' || ate.has(name) || c.needs.hunger < HUNGRY) continue;
    const famished = c.needs.hunger >= FAMISHED;
    if (c.status !== 'awake' && !famished) continue;
    const food = foods.find((f) => (c.holdings[f] ?? 0) > 0) ?? (famished ? foods.find((f) => (state.stock[f] ?? 0) > 0) : undefined);
    if (food) meals.push({ type: 'use', character: name, key: food, amount: 1, text: 'eats along the way' });
  }
  return applyEffects(state, bible, meals).applied.map((a) => (a.type === 'use' ? { ...a, text: 'eats along the way' } : a));
}

/** Adds what each character witnessed to their memories, keeping the most recent ones. */
export function remember(state, witnessed, clockLabel) {
  for (const w of witnessed ?? []) {
    const who = match(Object.keys(state.characters), w.character);
    const text = String(w.memory ?? '').trim();
    if (!who || !text || state.characters[who].status === 'dead') continue;
    const memories = state.characters[who].memories;
    memories.push(`${clockLabel}: ${text.slice(0, 400)}`);
    if (memories.length > MEMORY_LIMIT) memories.splice(0, memories.length - MEMORY_LIMIT);
  }
}

/**
 * The hour passes for every body: hunger rises, energy falls (or comes back in sleep), and starving or
 * exhausted characters lose health (hunger from FAMISHED: 1 an hour, at 100: 2). Bedtime and waking, countdowns on a new day, and death. Gives what
 * happened that the story should know (deaths, people dropping asleep).
 */
export function passHour(state, nextTick) {
  const notes = [];
  const { hour } = clockAt(nextTick);
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === 'dead') continue;
    const asleep = c.status === 'asleep';
    const n = c.needs;
    if ('hunger' in n) n.hunger = clamp(n.hunger + (asleep ? 2 : 4), 0, 100);
    if ('energy' in n) n.energy = clamp(n.energy + (asleep ? 10 : -4), 0, 100);
    // Starving kills slowly (about two days at the worst), so there is time to see it and to help.
    const before = n.health;
    if (n.hunger >= 100) n.health -= 2;
    else if (n.hunger >= FAMISHED) n.health -= 1;
    const starved = before > 0 && n.health <= 0;
    if (n.energy <= 0) n.health -= 1;
    // Sleep heals, when not hungry: slowly (a night gives back about 14).
    if (asleep && n.health > 0 && !(n.hunger >= 70) && !(n.energy <= 10)) n.health += 2;
    if ('health' in n) n.health = clamp(n.health, 0, 100);
    if (n.health <= 0) {
      c.status = 'dead';
      c.mood = 'dead';
      // Said with its cause, so the story tells the death that happened (not a mystery, when it was hunger).
      const cause = starved ? 'hunger' : before > 0 ? 'exhaustion' : '';
      c.died = { at: clockAt(nextTick).label.split(' (')[0], cause };
      notes.push(`${name} has died${cause ? ` of ${cause}` : ''}${asleep ? ', asleep' : ''}${c.location ? `, at ${c.location}` : ''}.`);
      continue;
    }
    if (hour === BEDTIME && !asleep) c.status = 'asleep';
    else if (hour === WAKE_TIME && asleep) c.status = 'awake';
    else if (!asleep && n.energy <= 5) {
      c.status = 'asleep';
      notes.push(`${name} falls asleep from exhaustion.`);
    }
  }
  if (hour === 0) {
    for (const cd of state.countdowns) {
      if (cd.days <= 0) continue;
      cd.days -= 1;
      if (cd.days === 0) notes.push(`${cd.name}: the day has come. ${cd.description}`.trim());
    }
  }
  return notes;
}
