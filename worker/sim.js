// One hour of a world, as plain code: who acts, their dice, their minds, the narrator, the rules. No storage and
// no clock here; the Durable Object (world.js) loads the state, calls `runHour` and keeps what it returns.
import { sightings } from './geography.js';
import { actors, applyEffects, clockAt, eatAlongTheWay, passHour, remember } from './rules.js';

/** How many minds think at once: the free plan allows 6 open connections per invocation. */
export const PARALLEL_MINDS = 5;
/** Hours a world day that may get a picture (a moment). */
export const MOMENTS_PER_DAY = 4;

/**
 * Runs hour `tick`. Never changes `state`: gives the next state instead, or `error` (and no state) if the
 * narrator couldn't tell the hour, so a failed hour can simply be tried again. `records` are every call made.
 */
/** How many of their own recent tries a character sees. */
export const TRIES_KEPT = 4;

export async function runHour({ minds, bible, state, tick, recent, random, momentsLeft = 0, story = '', events = [], whispers = {} }) {
  const next = structuredClone(state);
  const records = [];
  const who = actors(next);
  const rolls = Object.fromEntries(who.map((name) => [name, random.roll(20)]));
  const worldRoll = random.roll(20);
  const notes = next.notes ?? [];
  // What only the narrator and the person concerned may know (a hidden condition turning).
  const unseen = next.unseen ?? [];

  // Each awake character decides, without seeing the others' minds.
  const minded = {};
  for (let i = 0; i < who.length; i += PARALLEL_MINDS) {
    await Promise.all(
      who.slice(i, i + PARALLEL_MINDS).map(async (name) => {
        const { record, result } = await minds.decide({ bible, state: next, name, tick, whisper: whispers[name] });
        records.push(record);
        minded[name] = result;
      }),
    );
  }
  // Same order every time, whatever order the answers came in. A mind that failed does nothing this hour.
  const decisions = {};
  for (const name of who) if (minded[name]) decisions[name] = { ...minded[name], roll: rolls[name] };

  // Nobody awake and nothing sent by the gods: the night passes without asking anyone (and costs nothing).
  let told;
  if (!who.length && !events.length) {
    told = { headline: 'The night passes', summary: 'Everyone sleeps.', prose: `${clockAt(tick).label.split(' (')[0]}. Everyone sleeps.`, effects: [], witnessed: [] };
  } else {
    const { record, result } = await minds.narrate({ bible, story, state: next, tick, recent, decisions, worldRoll, notes, unseen, momentsLeft, events });
    records.push(record);
    if (!result) return { error: record.error ?? 'the narrator gave no answer', records };
    told = result;
  }

  for (const [name, d] of Object.entries(decisions)) {
    const c = next.characters[name];
    c.mood = String(d.mood || c.mood).slice(0, 40);
    c.mind = { tick, thought: d.thought, intention: d.intention, say: d.say };
    // The last few things they tried, so they can see when they're going round in circles.
    c.tries = [...(c.tries ?? []), `${clockAt(tick).label}: ${d.intention}`].slice(-TRIES_KEPT);
  }
  const { applied, rejected } = applyEffects(next, bible, told.effects, { tick });
  applied.push(...eatAlongTheWay(next, bible, applied));
  // The narrator hears next hour what the rules refused, so it doesn't keep making the same mistake.
  next.refused = rejected.slice(0, 8).map((r) => `${[r.effect.type, r.effect.character, r.effect.target && `→ ${r.effect.target}`, r.effect.key].filter(Boolean).join(' ')}: ${r.why}`);
  const moment = momentOf(told.moment, momentsLeft, next);
  remember(next, told.witnessed, clockAt(tick).label);
  // Where the world has a map, someone whose way led through another place was seen there.
  const seen = sightings(bible, state, next);
  remember(next, seen, clockAt(tick).label);
  // A whisper reached whoever decided this hour; they keep it as their own thought.
  const whispered = Object.fromEntries(Object.entries(whispers).filter(([name]) => decisions[name]));
  remember(next, Object.entries(whispered).map(([character, text]) => ({ character, memory: `A thought came to me, from nowhere: ${text}` })), clockAt(tick).label);
  next.notes = passHour(next, tick + 1, bible);

  return {
    state: next,
    records,
    tick: {
      n: tick,
      clock: clockAt(tick).label,
      roll: worldRoll,
      headline: String(told.headline ?? '').slice(0, 120),
      summary: String(told.summary ?? '').trim().slice(0, 400),
      prose: String(told.prose ?? ''),
      detail: { decisions, worldRoll, notes, ...(unseen.length ? { unseen } : {}), applied, rejected, witnessed: [...(told.witnessed ?? []), ...seen], moment, gods: { events, whispers: whispered } },
    },
  };
}

/**
 * The narrator's picture for this hour, if it asked for one and the day has pictures left: the scene, the
 * people in it (known names only, at most 4) and where it happens (where the first of them is).
 */
function momentOf(asked, momentsLeft, state) {
  const scene = String(asked?.scene ?? '').trim();
  if (!asked?.picture || momentsLeft <= 0 || !scene) return null;
  const names = Object.keys(state.characters);
  const people = [...new Set((asked.people ?? []).map((p) => names.find((n) => n.toLowerCase() === String(p).trim().toLowerCase())).filter(Boolean))].slice(0, 4);
  return { scene: scene.slice(0, 1000), people, place: people.length ? state.characters[people[0]].location : '' };
}
