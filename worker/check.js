// Looking a world over before it runs, and while it runs. Plain code, no network.
//   checkBible: what in a bible won't work as written, and what won't press (stores for months, no deadline).
//   dryRun: the world's first hours with the rules alone, nobody doing anything: who dies of arithmetic.
//   healthOf: how a running world is doing, from its last hours (refusals, standstill, feelings, danger, cost).
import { readPlan } from '../src/sim/plan.js';
import { QUIET_HOURS, QUIET_SALIENCE } from './prompts.js';
import { ASPECTS, FAMISHED, clockAt, conditionDefs, eatAlongTheWay, harmfulNeeds, initialState, keyTo, match, needDefs, passHour } from './rules.js';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const lower = (s) => String(s ?? '').trim().toLowerCase();

/** Days of the common stock and what everyone carries, for a need: what is there, over what those who feel it use up a day. */
export function daysOfSupply(bible, state, need) {
  const perUnit = Math.max(...need.reliefs.map((r) => num(bible.resources.find((x) => x.name === r)?.perUnit)), 0);
  const people = Object.values(state.characters).filter((c) => c.status !== 'dead' && need.name in c.needs);
  if (!perUnit || !people.length) return null;
  // Awake 17 hours and asleep 7: what builds up in a day is what must be relieved in a day.
  const perDay = (people.length * (need.perHour * 17 + need.asleep * 7)) / perUnit;
  const units = need.reliefs.reduce((sum, r) => sum + num(state.stock[r]) + Object.values(state.characters).reduce((s, c) => s + num(c.holdings[r]), 0), 0);
  return perDay > 0 ? units / perDay : null;
}

/**
 * The world's first `hours` with the rules alone: everyone stays where they are and does nothing, bodies and
 * conditions run, people see to themselves from what they carry and the common stores. Gives who died and when,
 * who ended in poor health, and which stores ran out.
 */
export function dryRun(bible, hours = 48) {
  const state = initialState(bible);
  const deaths = [];
  const out = {};
  for (let tick = 1; tick <= hours; tick++) {
    eatAlongTheWay(state, bible, []);
    for (const r of bible.resources) if (num(r.worldStock) > 0 && !(state.stock[r.name] > 0) && !(r.name in out)) out[r.name] = tick;
    for (const note of passHour(state, tick + 1, bible)) {
      const m = note.match(/^(.*) has died(?: of ([^,]*))?/);
      if (m) deaths.push({ name: m[1], hour: tick, clock: clockAt(tick + 1).label.split(' (')[0], cause: m[2] ?? '' });
    }
  }
  const poorly = Object.entries(state.characters)
    .filter(([, c]) => c.status !== 'dead' && c.needs.health <= 50)
    .map(([name, c]) => ({ name, health: c.needs.health }));
  return { hours, deaths, poorly, storesOut: Object.entries(out).map(([resource, hour]) => ({ resource, hour })) };
}

/**
 * Looks a bible over. Gives { fix, notes, dry }: `fix` are things worth putting right before the world starts
 * (names that match nothing, stores for months where survival is the point, people dead by the second day with
 * nobody at fault), `notes` are worth knowing but can stand, `dry` is the dry run.
 */
export function checkBible(bible) {
  const fix = [];
  const notes = [];
  const places = bible.places.map((p) => p.name);
  const resources = bible.resources.map((r) => r.name);
  const people = bible.characters.map((c) => c.name);
  const kinds = conditionDefs(bible);
  const kindNames = Object.keys(kinds);
  const defs = needDefs(bible);

  // Names that must match something.
  for (const c of bible.characters) {
    if (!match(places, c.location)) fix.push(`${c.name} starts at "${c.location}", which is not one of the places.`);
    for (const h of c.holdings ?? []) if (!match(resources, h.resource)) fix.push(`${c.name} carries "${h.resource}", which is not one of the resources.`);
    for (const k of c.conditions ?? []) if (!match(kindNames, k)) fix.push(`${c.name} starts as "${k}", which is not one of the conditions.`);
  }
  for (const b of bible.bonds ?? []) {
    if (!match(people, b.from) || !match(people, b.to)) notes.push(`A bond from "${b.from}" to "${b.to}" names someone who is not in the cast.`);
    else if (!match(ASPECTS, b.aspect)) notes.push(`A bond from ${b.from} to ${b.to} has the feeling "${b.aspect}", which the world doesn't keep.`);
  }
  for (const w of bible.worldNeeds ?? []) {
    if (!defs[String(w.name ?? '').trim()]) fix.push(`The need "${w.name}" has a name the rules already use or that appears twice.`);
    if (String(w.onlyWith ?? '').trim() && !match(kindNames, w.onlyWith)) fix.push(`The need "${w.name}" is only for people who are "${w.onlyWith}", which is not one of the conditions: as written everyone feels it.`);
    if (!(num(w.perHour) > 0)) notes.push(`The need "${w.name}" never grows (perHour ${num(w.perHour)}): only the story moves it.`);
  }
  for (const k of Object.values(kinds)) {
    if (k.then && lower(k.then) !== 'dead' && !match(kindNames, k.then)) fix.push(`The condition "${k.name}" is followed by "${k.then}", which is not one of the conditions (nor "dead").`);
    if (k.then && !k.hours) notes.push(`The condition "${k.name}" has something that follows it but never runs out (hours 0).`);
  }
  for (const r of bible.resources) {
    const relieves = lower(r.relieves);
    if (relieves && relieves !== 'none' && !match(Object.keys(defs), r.relieves)) {
      (['hunger', 'energy', 'health'].includes(relieves) ? notes : fix).push(`${r.name} relieves "${r.relieves}", which this world doesn't track, so using it does nothing.`);
    }
  }
  // Things there is only one of: each somewhere, each name its own, and what they open a real place.
  const seenThings = new Set();
  for (const t of bible.things ?? []) {
    const name = String(t?.name ?? '').trim();
    if (!name || seenThings.has(lower(name)) || match(resources, name)) fix.push(`The thing "${name}" has no name of its own (empty, used twice, or the name of a resource).`);
    seenThings.add(lower(name));
    if (String(t.opens ?? '').trim() && !match(places, t.opens)) fix.push(`${name} opens "${t.opens}", which is not one of the places.`);
    if (String(t.heldBy ?? '').trim() && !match(people, t.heldBy)) fix.push(`${name} starts with "${t.heldBy}", who is not in the cast.`);
    else if (!String(t.heldBy ?? '').trim() && !match(places, t.place)) notes.push(`${name} starts with nobody and at no known place ("${t.place ?? ''}"): it lies at ${places[0]}.`);
    if (Math.abs(num(t.edge)) > 3) notes.push(`${name} has an edge of ${num(t.edge)}: the rules count at most 3 either way.`);
    if (!num(t.edge) && !String(t.opens ?? '').trim() && !String(t.gives ?? '').trim()) notes.push(`${name} gives its holder nothing the rules or the narrator can use (no edge, opens nothing, no words).`);
  }
  for (const r of bible.resources) {
    if (!String(r.keptAt ?? '').trim()) continue;
    const at = match(places, r.keptAt);
    const key = at ? keyTo(bible, at) : null;
    if (!at) notes.push(`${r.name} is kept at "${r.keptAt}", which is not one of the places: its stock is open to everyone.`);
    else if (key) notes.push(`The common stock of ${r.name} is kept at ${at}, which only ${key.name} opens: whoever holds it decides who gets any.`);
  }
  const holders = (bible.things ?? []).map((t) => match(people, t.heldBy)).filter(Boolean);
  if (holders.length >= 3 && new Set(holders).size === 1) notes.push(`${holders[0]} starts with all ${holders.length} of the things there is only one of.`);
  for (const m of bible.meters ?? []) if (!m.atFull && !m.atEmpty) notes.push(`The meter "${m.name}" has no end that means anything (nothing happens at 100 or at 0).`);
  if (bible.characters.length < 2 || bible.characters.length > 8) notes.push(`The cast is ${bible.characters.length}: 4 to 8 work best.`);
  const plan = readPlan(bible.map, places);
  if (!plan.ok) notes.push(`The map can't be used yet (${plan.problems[0] ?? 'no map'}): it is drawn again after the world starts.`);

  // What people live on: enough for days, not for months, and not for hours.
  const state = initialState(bible);
  for (const need of harmfulNeeds(state, bible)) {
    const feel = Object.values(state.characters).filter((c) => need.name in c.needs).length;
    if (!need.reliefs.length) {
      const hours = Math.round((100 - need.start) / Math.max(need.perHour, 0.1) + 100 / need.harm);
      notes.push(`Nothing relieves ${need.name}: whoever feels it (${feel} at the start) dies about ${Math.round(hours / 24)} days in unless the story relieves it.`);
      continue;
    }
    const days = daysOfSupply(bible, state, need);
    if (days == null) continue;
    const what = need.reliefs.join(' and ');
    if (days > 14) fix.push(`${what} would last about ${Math.round(days)} days for the ${feel} who need it: nothing presses. Size the common stock and what people carry for 4 to 10 days (about ${Math.round((7 / days) * 100)}% of what is there now).`);
    else if (days < 1.5) fix.push(`${what} would last about ${round(days)} days for the ${feel} who need it: the world starves before the story starts. Size it for 4 to 10 days.`);
    else notes.push(`${what}: about ${round(days)} days for the ${feel} who need it.`);
  }

  // Something should come due while people are still watching.
  const due = [
    ...(bible.countdowns ?? []).map((c) => ({ name: c.name, days: num(c.days) })),
    ...(bible.meters ?? []).flatMap((m) => {
      const drift = num(m.perDay);
      if (drift > 0 && m.atFull) return [{ name: m.name, days: (100 - num(m.start)) / drift }];
      if (drift < 0 && m.atEmpty) return [{ name: m.name, days: num(m.start) / -drift }];
      return [];
    }),
  ].sort((a, b) => a.days - b.days);
  if (!due.length) notes.push('Nothing in this world comes due: no countdown, and no meter drifting to an end.');
  else if (due[0].days > 10) notes.push(`The nearest thing to come due is ${due[0].name}, in ${Math.round(due[0].days)} days: nothing presses in the first 10.`);

  // The first two days with nobody doing anything.
  const dry = dryRun(bible);
  for (const d of dry.deaths) {
    const text = `With nobody doing anything, ${d.name} dies${d.cause ? ` of ${d.cause}` : ''} ${d.hour} hours in (${d.clock}).`;
    (d.hour <= 24 ? fix : notes).push(d.hour <= 24 ? `${text} That is before anyone can act: give it more time or a way out.` : text);
  }
  for (const s of dry.storesOut) notes.push(`With nobody doing anything, the common stock of ${s.resource} is gone ${s.hour} hours in.`);
  return { fix, notes, dry };
}

/** The kind of a recorded call, from its purpose. */
const kindOfCall = (purpose) => {
  const p = String(purpose ?? '');
  if (p === 'narrator') return 'narrator';
  if (p.startsWith('mind of')) return 'minds';
  if (p.startsWith('talk of')) return 'talk';
  if (p.startsWith('life of')) return 'lives';
  if (p.startsWith('chronicle')) return 'chronicle';
  if (p.startsWith('summaries')) return 'summaries';
  if (p.startsWith('bible')) return 'bible';
  if (p === 'map') return 'map';
  return 'pictures';
};

/**
 * How a running world is doing. `ticks`: its last hours, oldest first, as { n, summary, salience, detail };
 * `calls`: [{ purpose, n, usd }] for the whole world. Gives numbers for the admin page and `flags`: the few
 * things that want looking at, in words.
 */
export function healthOf({ bible, state, ticks, calls = [], hoursTotal = ticks.length }) {
  const told = ticks.filter((t) => Object.keys(t.detail?.decisions ?? {}).length || (t.detail?.gods?.events ?? []).length);
  const flags = [];

  // What the rules refused of what the narrator sent.
  let sent = 0;
  const whys = {};
  for (const t of told) {
    sent += (t.detail.applied ?? []).filter((a) => a.text !== 'eats along the way').length + (t.detail.rejected ?? []).length;
    for (const r of t.detail.rejected ?? []) {
      const why = String(r.why).replace(/^.* (has no|is not|is already|does not feel) .*$/, 'someone $1 …').replace(/^this feeling moved.*$/, 'the same feeling again too soon');
      whys[why] = (whys[why] ?? 0) + 1;
    }
  }
  const refused = Object.values(whys).reduce((a, b) => a + b, 0);
  const refusals = { sent, refused, share: sent ? round(refused / sent, 2) : 0, why: Object.entries(whys).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([why, n]) => ({ why, n })) };
  if (sent >= 20 && refusals.share > 0.12) flags.push(`The rules refuse ${Math.round(refusals.share * 100)}% of what the narrator sends (mostly: ${refusals.why[0].why}).`);

  // Standing still.
  let quietNow = 0;
  for (const t of [...told].reverse()) {
    if (!((t.salience ?? 0) < QUIET_SALIENCE)) break;
    quietNow++;
  }
  const quiet = told.filter((t) => (t.salience ?? 0) < QUIET_SALIENCE).length;
  const pacing = { quietNow, quietShare: told.length ? round(quiet / told.length, 2) : 0 };
  if (quietNow >= QUIET_HOURS) flags.push(`The last ${quietNow} told hours changed little: the narrator is being told to settle something.`);
  else if (told.length >= 12 && pacing.quietShare > 0.5) flags.push(`${Math.round(pacing.quietShare * 100)}% of the last ${told.length} told hours changed little.`);

  // Feelings.
  const moves = told.flatMap((t) => (t.detail.applied ?? []).filter((a) => a.type === 'feeling' && a.amount));
  const bySize = {};
  const byAspect = {};
  for (const m of moves) {
    bySize[Math.abs(m.amount)] = (bySize[Math.abs(m.amount)] ?? 0) + 1;
    byAspect[m.key] = (byAspect[m.key] ?? 0) + 1;
  }
  const feelings = { moves: moves.length, bySize, byAspect };
  const [topAspect, topN] = Object.entries(byAspect).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (told.length >= 12 && !moves.length) flags.push(`No feeling has changed in the last ${told.length} told hours.`);
  else if (moves.length >= 10 && topN / moves.length > 0.75) flags.push(`${Math.round((topN / moves.length) * 100)}% of the changes of feeling are ${topAspect}: the other feelings hardly move.`);
  if (moves.length >= 10 && !moves.some((m) => Math.abs(m.amount) >= 3)) flags.push(`No feeling has moved by 3 or more in the last ${told.length} told hours: nothing has been a turning point.`);

  // Getting about.
  const walked = told.reduce((n, t) => n + (t.detail.applied ?? []).filter((a) => a.type === 'move').length, 0);
  const alive = Object.values(state.characters).filter((c) => c.status !== 'dead');
  const where = {};
  for (const c of alive) where[c.location] = (where[c.location] ?? 0) + 1;
  const movement = { perToldHour: told.length ? round(walked / told.length) : 0, biggestGroup: Math.max(0, ...Object.values(where)), alive: alive.length, places: Object.keys(where).length };
  if (alive.length >= 3 && movement.biggestGroup === alive.length) flags.push('Everyone alive is in the same place.');

  // Bodies.
  const danger = [];
  const kinds = conditionDefs(bible);
  const harmful = harmfulNeeds(state, bible);
  for (const [name, c] of Object.entries(state.characters)) {
    if (c.status === 'dead') continue;
    const what = harmful.filter((h) => c.needs[h.name] >= FAMISHED).map((h) => `${h.name} ${c.needs[h.name]}`);
    if (c.needs.health <= 50) what.push(`health ${c.needs.health}`);
    for (const [k, held] of Object.entries(c.conditions ?? {})) if (kinds[k]?.then.toLowerCase() === 'dead' && held.left) what.push(`${k}, dead in ${held.left} hours`);
    if (what.length) danger.push(`${name}: ${what.join(', ')}`);
  }
  if (danger.length) flags.push(`In danger: ${danger.join('; ')}.`);
  const dead = Object.entries(state.characters).filter(([, c]) => c.status === 'dead').map(([name, c]) => `${name}${c.died?.cause ? ` (${c.died.cause})` : ''}`);
  const supplies = harmful
    .filter((h) => h.reliefs.length)
    .map((h) => ({ need: h.name, what: h.reliefs.join(' and '), days: daysOfSupply(bible, state, h) }))
    .filter((s) => s.days != null)
    .map((s) => ({ ...s, days: round(s.days) }));
  for (const s of supplies) if (s.days < 2) flags.push(`Only about ${s.days} days of ${s.what} left.`);

  // Talk: how much people say to each other, and how often it had to be cut short.
  const scenes = told.flatMap((t) => t.detail.talk ?? []);
  const spoken = scenes.reduce((n, sc) => n + sc.lines.length, 0);
  const talk = { scenes: scenes.length, lines: spoken, perToldHour: told.length ? round(spoken / told.length) : 0, cut: scenes.filter((sc) => sc.cut).length, longest: Math.max(0, ...scenes.map((sc) => sc.lines.length)) };
  if (scenes.length >= 10 && talk.cut / scenes.length > 0.5) flags.push(`${Math.round((talk.cut / scenes.length) * 100)}% of conversations were cut short by the limits: people have more to say than the hour lets them.`);

  // Things there is only one of: where each is now.
  const things = Object.entries(state.things ?? {}).map(([name, at]) => `${name}: ${at.holder ? `with ${at.holder}` : `at ${at.place}`}`);

  // Goals.
  const noPlan = Object.entries(state.characters).filter(([, c]) => c.status !== 'dead' && !String(c.goals?.today ?? '').trim()).map(([name]) => name);
  const goals = { noPlan, changed: bible.characters.filter((c) => state.characters[c.name] && state.characters[c.name].goals.long !== c.goal).map((c) => c.name) };

  // Money.
  const byKind = {};
  let total = 0;
  for (const c of calls) {
    const k = kindOfCall(c.purpose);
    byKind[k] = { n: (byKind[k]?.n ?? 0) + num(c.n), usd: round((byKind[k]?.usd ?? 0) + num(c.usd), 4) };
    total += num(c.usd);
  }
  const narrated = byKind.narrator?.n ?? 0;
  const cost = { total: round(total, 2), byKind, perToldHour: narrated ? round(((byKind.narrator?.usd ?? 0) + (byKind.minds?.usd ?? 0) + (byKind.talk?.usd ?? 0)) / narrated, 4) : 0 };

  return { hours: { total: hoursTotal, looked: ticks.length, told: told.length }, flags, refusals, pacing, feelings, movement, danger, dead, supplies, talk, things, goals, cost };
}
