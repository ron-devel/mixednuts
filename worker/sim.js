// One hour of a world, as plain code: who acts, their dice, their minds, the narrator, the rules. No storage and
// no clock here; the Durable Object (world.js) loads the state, calls `runHour` and keeps what it returns.
import { actors, applyEffects, clockAt, passHour, remember } from './rules.js';

/** How many minds think at once: the free plan allows 6 open connections per invocation. */
export const PARALLEL_MINDS = 5;

/**
 * Runs hour `tick`. Never changes `state`: gives the next state instead, or `error` (and no state) if the
 * narrator couldn't tell the hour, so a failed hour can simply be tried again. `records` are every call made.
 */
export async function runHour({ minds, bible, state, tick, recent, random }) {
  const next = structuredClone(state);
  const records = [];
  const who = actors(next);
  const rolls = Object.fromEntries(who.map((name) => [name, random.roll(20)]));
  const worldRoll = random.roll(20);
  const notes = next.notes ?? [];

  // Each awake character decides, without seeing the others' minds.
  const minded = {};
  for (let i = 0; i < who.length; i += PARALLEL_MINDS) {
    await Promise.all(
      who.slice(i, i + PARALLEL_MINDS).map(async (name) => {
        const { record, result } = await minds.decide({ bible, state: next, name, tick });
        records.push(record);
        minded[name] = result;
      }),
    );
  }
  // Same order every time, whatever order the answers came in. A mind that failed does nothing this hour.
  const decisions = {};
  for (const name of who) if (minded[name]) decisions[name] = { ...minded[name], roll: rolls[name] };

  // Nobody awake: the night passes without asking anyone (and costs nothing).
  let told;
  if (!who.length) {
    told = { headline: 'The night passes', prose: `${clockAt(tick).label.split(' (')[0]}. Everyone sleeps.`, effects: [], witnessed: [] };
  } else {
    const { record, result } = await minds.narrate({ bible, state: next, tick, recent, decisions, worldRoll, notes });
    records.push(record);
    if (!result) return { error: record.error ?? 'the narrator gave no answer', records };
    told = result;
  }

  for (const [name, d] of Object.entries(decisions)) {
    const c = next.characters[name];
    c.mood = String(d.mood || c.mood).slice(0, 40);
    c.mind = { tick, thought: d.thought, intention: d.intention, say: d.say };
  }
  const { applied, rejected } = applyEffects(next, bible, told.effects);
  remember(next, told.witnessed, clockAt(tick).label);
  next.notes = passHour(next, tick + 1);

  return {
    state: next,
    records,
    tick: {
      n: tick,
      clock: clockAt(tick).label,
      roll: worldRoll,
      headline: String(told.headline ?? '').slice(0, 120),
      prose: String(told.prose ?? ''),
      detail: { decisions, worldRoll, notes, applied, rejected, witnessed: told.witnessed ?? [] },
    },
  };
}
