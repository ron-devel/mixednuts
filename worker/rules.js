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

/** From this level on a need that harms costs health (half its harm; all of it at 100), so nobody waits to be told. */
export const FAMISHED = 80;
/** From this level on, someone who carries what relieves a harmful need uses it without being told. */
export const HUNGRY = 70;

/**
 * Every need a world tracks, by name: the three the rules know, when the bible lists them, and the needs of the
 * world's own (bible.worldNeeds: blood thirst, cold, dread, a spy's heat...). A need of the world's own builds
 * up like hunger, 0 to 100 and worse when high: { perHour (awake; half asleep), start, harm (health an hour at
 * 100, half from FAMISHED), onlyWith (a condition: only those who have it feel the need) }.
 * Tracking energy, or anything that harms, brings health with it.
 */
export function needDefs(bible) {
  const listed = NEEDS.filter((n) => (bible?.needs ?? []).some((x) => same(x, n)));
  const defs = {};
  if (listed.includes('hunger')) defs.hunger = { name: 'hunger', perHour: 4, asleep: 2, start: START.hunger, harm: 2, onlyWith: '', description: '' };
  for (const w of bible?.worldNeeds ?? []) {
    const name = String(w?.name ?? '').trim();
    if (!name || defs[name] || NEEDS.some((n) => same(n, name))) continue;
    const perHour = clamp(num(w.perHour), 0, 50);
    const onlyWith = match((bible.conditions ?? []).map((c) => c.name), w.onlyWith);
    defs[name] = { name, perHour, asleep: perHour / 2, start: clamp(Math.round(num(w.start)), 0, 100), harm: clamp(num(w.harm), 0, 25), onlyWith, description: String(w.description ?? '') };
  }
  if (listed.includes('energy')) defs.energy = { name: 'energy', start: START.energy, harm: 1, onlyWith: '', description: '' };
  const hurts = Object.values(defs).some((d) => d.harm > 0) || (bible?.conditions ?? []).some((c) => num(c.healthPerHour) || same(c.then, 'dead'));
  if (listed.includes('health') || hurts) defs.health = { name: 'health', start: START.health, harm: 0, onlyWith: '', description: '' };
  return defs;
}

/** The names of the needs a world tracks, from its bible: those the rules know first, health last. */
export function trackedNeeds(bible) {
  const names = Object.keys(needDefs(bible));
  return [...names.filter((n) => n !== 'health'), ...names.filter((n) => n === 'health')];
}
/** Needs that are worse when high (hunger and the world's own); energy and health are worse when low. */
export const worseWhenHigh = (need) => need !== 'energy' && need !== 'health';

/** The kinds of condition a world has (bible.conditions), by name. */
export function conditionDefs(bible) {
  const defs = {};
  for (const c of bible?.conditions ?? []) {
    const name = String(c?.name ?? '').trim();
    if (!name || defs[name]) continue;
    defs[name] = { name, description: String(c.description ?? ''), hidden: !!c.hidden, healthPerHour: clamp(num(c.healthPerHour), -25, 25), hours: Math.max(0, Math.round(num(c.hours))), then: String(c.then ?? '').trim() };
  }
  return defs;
}

/** Gives someone a condition (and the needs that come with it). False if the world has no such condition or they have it. */
export function gainCondition(state, bible, who, condition, tick = 0) {
  const def = conditionDefs(bible)[condition];
  const c = state.characters[who];
  if (!def || !c || c.conditions?.[condition]) return false;
  c.conditions = { ...(c.conditions ?? {}), [condition]: { since: tick, left: def.hours || null } };
  for (const d of Object.values(needDefs(bible))) if (d.onlyWith === condition && !(d.name in c.needs)) c.needs[d.name] = d.start;
  return true;
}
/** Takes a condition away (and the needs only it brings). */
export function loseCondition(state, bible, who, condition) {
  const c = state.characters[who];
  if (!c?.conditions?.[condition]) return false;
  delete c.conditions[condition];
  for (const d of Object.values(needDefs(bible))) if (d.onlyWith === condition) delete c.needs[d.name];
  return true;
}
/** Feelings one character has towards another, −10 to 10. */
/** The most a thing adds to (or takes from) its holder's dice each hour, and the most all they hold can add up to. */
export const MAX_EDGE = 3;

/**
 * The things there is only one of in this world (a key, a letter, a crown, the only gun), by name: what each
 * gives whoever holds it in words, its `edge` on their dice, the place it `opens` (closed to everyone else), and
 * whether who holds it is `hidden` from the others. Where each is now is in `state.things`.
 */
export function thingDefs(bible) {
  const places = (bible.places ?? []).map((p) => p.name);
  const defs = {};
  for (const t of bible.things ?? []) {
    const name = String(t?.name ?? '').trim();
    if (!name || defs[name]) continue;
    defs[name] = {
      name,
      description: String(t.description ?? ''),
      gives: String(t.gives ?? '').trim(),
      edge: clamp(Math.round(num(t.edge)), -MAX_EDGE, MAX_EDGE),
      opens: match(places, t.opens),
      hidden: !!t.hidden,
    };
  }
  return defs;
}
/** The things someone holds, by name. */
export const thingsOf = (state, who) => Object.entries(state.things ?? {}).filter(([, at]) => at.holder === who).map(([name]) => name);
/** What the things someone holds add to their dice each hour. */
export function edgeOf(state, bible, who) {
  const defs = thingDefs(bible);
  return clamp(thingsOf(state, who).reduce((sum, t) => sum + (defs[t]?.edge ?? 0), 0), -MAX_EDGE, MAX_EDGE);
}
/** The thing that opens a place, if the place is closed to those without it. */
export const keyTo = (bible, place) => Object.values(thingDefs(bible)).find((t) => t.opens && t.opens === place) ?? null;
/**
 * Whether someone can go into a place: always, unless a thing opens it. Then only whoever holds that thing, and
 * anyone else while its holder is inside (the door is open). Leaving is always possible.
 */
export function canEnter(state, bible, who, place) {
  const key = keyTo(bible, place);
  if (!key) return { ok: true };
  const holder = state.things?.[key.name]?.holder ?? '';
  if (holder === who) return { ok: true, key: key.name };
  if (holder && state.characters[holder]?.location === place && state.characters[holder].status !== 'dead') return { ok: true, key: key.name, by: holder };
  return { ok: false, key: key.name, holder };
}
/**
 * Whether someone can take from the common stock of a resource: always, unless it is kept in a closed place.
 * Then only those who can go in there: whoever holds what opens it decides who eats.
 */
export function storesOpenTo(state, bible, who, resource) {
  const place = match((bible.places ?? []).map((p) => p.name), bible.resources?.find((r) => r.name === resource)?.keptAt);
  if (!place) return { ok: true };
  return { ...canEnter(state, bible, who, place), place };
}

export const ASPECTS = ['trust', 'affection', 'attraction', 'resentment', 'jealousy'];
export const EFFECT_TYPES = ['move', 'give', 'take', 'use', 'world', 'countdown', 'meter', 'need', 'condition', 'drive', 'feeling', 'goal', 'wake', 'sleep'];
/** Effects about the world rather than one character. */
const WORLD_EFFECTS = ['world', 'countdown', 'meter'];

/** How far one effect may push a soft number in one hour (a feeling by half its scale at most: a betrayal found out). */
export const MAX_STEP = { drive: 3, feeling: 5, need: 25, meter: 30 };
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
  const defs = needDefs(bible);
  const needs = trackedNeeds(bible);
  const kinds = Object.keys(conditionDefs(bible));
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
      needs: Object.fromEntries(needs.filter((n) => !defs[n].onlyWith).map((n) => [n, defs[n].start])),
      conditions: {},
      holdings,
      drives: ownDrives,
      feelings: {},
      goals: { long: c.goal, today: '' },
      mood: 'calm',
      memories: [],
      life: '',
    };
  }
  const state = { needs, characters, stock: {}, countdowns: [], meters: [], things: {}, notes: [] };
  // Each thing there is only one of starts with someone, or lies somewhere. (One the gods made later has no start.)
  const things = thingDefs(bible);
  for (const t of bible.things ?? []) {
    const name = String(t?.name ?? '').trim();
    if (!things[name] || name in state.things || t.madeAt) continue;
    const holder = match(Object.keys(characters), t.heldBy);
    state.things[name] = holder ? { holder } : { place: match(places, t.place) || places[0] };
  }
  for (const c of bible.characters) for (const k of c.conditions ?? []) gainCondition(state, bible, c.name, match(kinds, k), 0);
  for (const b of bible.bonds ?? []) {
    const from = match(Object.keys(characters), b.from);
    const to = match(Object.keys(characters), b.to);
    const aspect = match(ASPECTS, b.aspect);
    if (from && to && from !== to && aspect) feelingsOf(characters[from], to)[aspect] = clamp(Math.round(num(b.value)), -10, 10);
  }
  for (const r of bible.resources) state.stock[r.name] = Math.max(0, num(r.worldStock));
  state.countdowns = (bible.countdowns ?? []).map((c) => ({ name: c.name, days: Math.max(0, Math.round(num(c.days))), description: c.description ?? '' }));
  state.meters = (bible.meters ?? []).filter((m) => String(m?.name ?? '').trim()).map((m) => ({ name: String(m.name).trim(), value: clamp(Math.round(num(m.start)), 0, 100) }));
  return state;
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
  if (need === 'health') return value <= 20 ? 'gravely ill' : value <= 50 ? 'unwell' : value <= 80 ? 'a bit worn' : 'healthy';
  return value >= 90 ? 'unbearable' : value >= 70 ? 'strong' : value >= 45 ? 'growing' : value >= 20 ? 'faint' : 'quiet';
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
  const things = thingDefs(bible);
  const reject = (effect, why) => rejected.push({ effect, why });
  /** The thing an effect names in `key`, unless a resource has that name. */
  const thingIn = (effect) => (match(resources, effect.key) ? '' : match(Object.keys(things), effect.key));
  const shut = (key, holder) => `closed to anyone without ${key}${holder ? ` (${holder} has it)` : ''}`;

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
      const way = place ? canEnter(state, bible, who, place) : null;
      if (!place) reject(effect, 'unknown place');
      else if (c.status !== 'awake') reject(effect, `${who} is asleep`);
      else if (!way.ok && place !== c.location) reject(effect, `${place} is ${shut(way.key, way.holder)}`);
      else {
        c.location = place;
        applied.push({ type, character: who, target: place });
      }
    } else if (type === 'give' && thingIn(effect)) {
      // A thing there is only one of changes hands (a gift, a theft, a seizure), or is left where its holder stands.
      const thing = thingIn(effect);
      const to = match(names, effect.target);
      const at = to ? '' : match(places, effect.target);
      const mark = things[thing].hidden ? { hidden: true } : {};
      if (state.things?.[thing]?.holder !== who) reject(effect, `${who} does not have ${thing}`);
      else if (to === who || (!to && !at)) reject(effect, 'unknown receiver');
      else if (to && state.characters[to].status === 'dead') reject(effect, `${to} is dead`);
      else if (at && at !== c.location) reject(effect, `${who} is not at ${at}`);
      else {
        state.things[thing] = to ? { holder: to } : { place: at };
        applied.push({ type, character: who, target: to || at, key: thing, amount: 1, text: effect.text ?? '', thing: true, ...(to ? {} : { left: true }), ...mark });
      }
    } else if (type === 'take' && thingIn(effect)) {
      const thing = thingIn(effect);
      const lies = state.things?.[thing] ?? {};
      if (lies.holder === who) reject(effect, `${who} already has ${thing}`);
      else if (lies.holder) reject(effect, `${lies.holder} has ${thing}: taking it from them is a give from ${lies.holder} to ${who}`);
      else if (lies.place !== c.location) reject(effect, `${thing} is at ${lies.place ?? 'nowhere'}, and ${who} is not`);
      else {
        state.things[thing] = { holder: who };
        applied.push({ type, character: who, target: lies.place, key: thing, amount: 1, text: effect.text ?? '', thing: true, ...(things[thing].hidden ? { hidden: true } : {}) });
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
      const open = r ? storesOpenTo(state, bible, who, r) : null;
      if (!r) reject(effect, 'unknown resource');
      else if (n <= 0) reject(effect, `no ${r} left`);
      else if (!open.ok) reject(effect, `the stores of ${r} are kept at ${open.place}, ${shut(open.key, open.holder)}`);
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
      const open = storesOpenTo(state, bible, who, r.name);
      const fromStores = open.ok ? Math.min(wanted - own, state.stock[r.name] ?? 0) : 0;
      const n = own + fromStores;
      if (n <= 0) reject(effect, open.ok ? `${who} has no ${r.name}, and the common stores have none` : `${who} has no ${r.name}, and the stores are kept at ${open.place}, ${shut(open.key, open.holder)}`);
      else {
        if (fromStores > 0) {
          state.stock[r.name] -= fromStores;
          c.holdings[r.name] = (c.holdings[r.name] ?? 0) + fromStores;
          applied.push({ type: 'take', character: who, key: r.name, amount: fromStores });
        }
        c.holdings[r.name] -= n;
        const need = match(state.needs, r.relieves);
        if (need && need in c.needs) {
          const relief = n * num(r.perUnit);
          c.needs[need] = clamp(c.needs[need] + (worseWhenHigh(need) ? -relief : relief), 0, 100);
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
    } else if (type === 'meter') {
      const m = (state.meters ?? []).find((x) => x.name === match((state.meters ?? []).map((y) => y.name), effect.key));
      if (!m) reject(effect, 'unknown meter');
      else {
        const before = m.value;
        m.value = clamp(Math.round(before + clamp(amount, -MAX_STEP.meter, MAX_STEP.meter)), 0, 100);
        applied.push({ type, key: m.name, amount: m.value - before, text: effect.text ?? '' });
      }
    } else if (type === 'condition') {
      const def = conditionDefs(bible)[match((bible.conditions ?? []).map((x) => x.name), effect.key)];
      const has = !!c.conditions?.[def?.name];
      if (!def) reject(effect, 'unknown condition');
      else if (amount < 0 && !has) reject(effect, `${who} is not ${def.name}`);
      else if (amount >= 0 && has) reject(effect, `${who} is already ${def.name}`);
      else {
        if (amount < 0) loseCondition(state, bible, who, def.name);
        else gainCondition(state, bible, who, def.name, live ? tick : 0);
        applied.push({ type, character: who, key: def.name, amount: amount < 0 ? -1 : 1, text: effect.text ?? '', ...(def.hidden ? { hidden: true } : {}) });
      }
    } else if (type === 'need') {
      const need = match(state.needs, effect.key);
      if (!need) reject(effect, match(NEEDS, effect.key) ? 'this world does not track that need' : 'unknown need');
      else if (!(need in c.needs)) reject(effect, `${who} does not feel ${need}`);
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

/** The resources that relieve a need, in a world that tracks it. */
export function reliefsOf(state, bible, need) {
  if (!state.needs.includes(need)) return [];
  return bible.resources.filter((r) => match([need], r.relieves) && num(r.perUnit) > 0).map((r) => r.name);
}
/** The resources that still hunger, in a world that tracks it. */
export const foodsOf = (state, bible) => reliefsOf(state, bible, 'hunger');
/** The world's food, when it has exactly one kind (so "eats" needs no name), or ''. */
function onlyFood(state, bible) {
  const foods = foodsOf(state, bible);
  return foods.length === 1 ? foods[0] : '';
}
/** The needs that cost health when they go unmet (hunger, and those of the world's own that harm), with what relieves each. */
export function harmfulNeeds(state, bible) {
  return Object.values(needDefs(bible))
    .filter((d) => d.harm > 0 && worseWhenHigh(d.name) && state.needs.includes(d.name))
    .map((d) => ({ ...d, reliefs: reliefsOf(state, bible, d.name) }));
}

/**
 * People see to themselves along the way, whatever else they're doing: anyone awake whose hunger (or another
 * need that harms) is strong, who carries what relieves it and didn't use it this hour, uses one. And nobody
 * wastes away beside the cure: from FAMISHED on they take one from the common stores if they carry none, asleep
 * or not. Real want begins when the stores are empty.
 */
export function eatAlongTheWay(state, bible, appliedThisHour = []) {
  const meals = [];
  for (const need of harmfulNeeds(state, bible)) {
    if (!need.reliefs.length) continue;
    const done = new Set(appliedThisHour.filter((a) => a.type === 'use' && need.reliefs.includes(a.key)).map((a) => a.character));
    for (const [name, c] of Object.entries(state.characters)) {
      if (c.status === 'dead' || done.has(name) || !(c.needs[need.name] >= HUNGRY)) continue;
      const famished = c.needs[need.name] >= FAMISHED;
      if (c.status !== 'awake' && !famished) continue;
      const relief = need.reliefs.find((f) => (c.holdings[f] ?? 0) > 0) ?? (famished ? need.reliefs.find((f) => (state.stock[f] ?? 0) > 0 && storesOpenTo(state, bible, name, f).ok) : undefined);
      if (relief) meals.push({ type: 'use', character: name, key: relief, amount: 1, text: ALONG });
    }
  }
  return applyEffects(state, bible, meals).applied.map((a) => (a.type === 'use' ? { ...a, text: ALONG } : a));
}
/** Marks a use the rules made themselves (the page says "eats" for it). */
const ALONG = 'eats along the way';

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
 * The hour passes for every body: needs build up (hunger, and the world's own), energy falls or comes back in
 * sleep, and those in want lose health (a need that harms: half its harm from FAMISHED, all of it at 100).
 * Conditions do their work and run out. Bedtime and waking, countdowns and meters on a new day, and death.
 * Gives what happened that the story should know (deaths, people dropping asleep); what only the narrator and
 * the person may know (a hidden condition turning) goes to `state.unseen`. Without `bible`, only the needs the
 * rules know themselves.
 */
export function passHour(state, nextTick, bible = { needs: state.needs }) {
  const notes = [];
  const unseen = [];
  const { hour } = clockAt(nextTick);
  const defs = needDefs(bible);
  const kinds = conditionDefs(bible);
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === 'dead') continue;
    const asleep = c.status === 'asleep';
    const n = c.needs;
    const before = n.health;
    let cause = '';
    const hurt = (by, why) => {
      if (!('health' in n) || !(by > 0)) return;
      const was = n.health;
      n.health -= by;
      if (was > 0 && n.health <= 0) cause = why;
    };
    // Want kills slowly (hunger: about two days at the worst), so there is time to see it and to help.
    let inWant = false;
    for (const d of Object.values(defs)) {
      if (!(d.name in n) || !worseWhenHigh(d.name)) continue;
      n[d.name] = clamp(Math.round((n[d.name] + (asleep ? d.asleep : d.perHour)) * 10) / 10, 0, 100);
      if (d.harm > 0 && n[d.name] >= HUNGRY) inWant = true;
      if (n[d.name] >= 100) hurt(d.harm, d.name);
      else if (n[d.name] >= FAMISHED) hurt(Math.ceil(d.harm / 2), d.name);
    }
    if ('energy' in n) {
      n.energy = clamp(n.energy + (asleep ? 10 : -4), 0, 100);
      if (n.energy <= 0) hurt(1, 'exhaustion');
    }
    // Conditions: what they do to the body each hour, and what follows when their time is up.
    for (const [kind, held] of Object.entries(c.conditions ?? {})) {
      const def = kinds[kind];
      if (!def) continue;
      if (def.healthPerHour < 0) hurt(-def.healthPerHour, kind);
      else if (def.healthPerHour > 0 && n.health > 0) n.health += def.healthPerHour;
      if (held.left == null) continue;
      held.left -= 1;
      if (held.left > 0) continue;
      loseCondition(state, bible, name, kind);
      const then = match(Object.keys(kinds), def.then);
      if (same(def.then, 'dead')) {
        if ('health' in n) n.health = 0;
        cause ||= kind;
        c.fate = kind;
      } else if (then && gainCondition(state, bible, name, then, nextTick)) {
        (def.hidden || kinds[then].hidden ? unseen : notes).push(`${name} is no longer ${kind}: now ${then}. ${kinds[then].description}`.trim());
      } else (def.hidden ? unseen : notes).push(`${name} is no longer ${kind}.`);
    }
    // Sleep heals, when not in want: slowly (a night gives back about 14).
    if (asleep && n.health > 0 && !inWant && !(n.energy <= 10)) n.health += 2;
    if ('health' in n) n.health = clamp(n.health, 0, 100);
    if (n.health <= 0 || c.fate) {
      c.status = 'dead';
      c.mood = 'dead';
      delete c.fate;
      // Said with its cause, so the story tells the death that happened (not a mystery, when it was hunger).
      cause = (cause || (before > 0 ? 'exhaustion' : '')).toLowerCase();
      c.died = { at: clockAt(nextTick).label.split(' (')[0], cause };
      notes.push(`${name} has died${cause ? ` of ${cause}` : ''}${asleep ? ', asleep' : ''}${c.location ? `, at ${c.location}` : ''}.`);
      // What they alone held lies with them, for whoever comes first.
      for (const thing of thingsOf(state, name)) {
        state.things[thing] = { place: c.location };
        (thingDefs(bible)[thing]?.hidden ? unseen : notes).push(`${thing}, which ${name} had, now lies at ${c.location}.`);
      }
      continue;
    }
    if (hour === BEDTIME && !asleep) c.status = 'asleep';
    else if (hour === WAKE_TIME && asleep) c.status = 'awake';
    else if (!asleep && n.energy <= 5) {
      c.status = 'asleep';
      notes.push(`${name} falls asleep from exhaustion.`);
    }
  }
  // Meters drift once a day, and say so once when they reach an end.
  for (const m of state.meters ?? []) {
    const def = (bible.meters ?? []).find((x) => x.name === m.name) ?? {};
    if (hour === 0) m.value = clamp(Math.round(m.value + num(def.perDay)), 0, 100);
    const end = m.value >= 100 ? 'full' : m.value <= 0 ? 'empty' : '';
    const what = end === 'full' ? def.atFull : end === 'empty' ? def.atEmpty : '';
    if (end && what && m.told !== end) notes.push(`${m.name} has reached ${end === 'full' ? 100 : 0}: ${what}`);
    if (end) m.told = end;
    else delete m.told;
  }
  state.unseen = unseen;
  if (hour === 0) {
    for (const cd of state.countdowns) {
      if (cd.days <= 0) continue;
      cd.days -= 1;
      if (cd.days === 0) notes.push(`${cd.name}: the day has come. ${cd.description}`.trim());
    }
  }
  return notes;
}
