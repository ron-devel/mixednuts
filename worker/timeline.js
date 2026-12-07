// The world's history, hour by hour: a snapshot of where everyone was and how things stood after each hour,
// and how much that hour mattered (salience), for the timeline you can scrub. Hours from before snapshots were
// kept are rebuilt by replaying what each hour changed, from the bible's starting state.
import { applyEffects, passHour } from './rules.js';

/** What the timeline shows of a world after an hour: places, states, belongings, needs, feelings, stores. */
export function snapshotOf(state) {
  const characters = {};
  for (const [name, c] of Object.entries(state.characters)) {
    const feelings = {};
    for (const [other, f] of Object.entries(c.feelings ?? {})) {
      const strong = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
      if (Object.keys(strong).length) feelings[other] = strong;
    }
    characters[name] = { location: c.location, status: c.status, mood: c.mood, holdings: c.holdings, needs: c.needs, feelings };
  }
  return { characters, stock: state.stock, countdowns: state.countdowns.map(({ name, days }) => ({ name, days })) };
}

/** Who said what in an hour (for everyone: it was said out loud) and, for admins, what they thought and tried. */
export function voicesOf(detail, { admin = false } = {}) {
  const voices = {};
  for (const [name, d] of Object.entries(detail?.decisions ?? {})) {
    const v = d.say ? { say: d.say } : {};
    if (admin) Object.assign(v, { thought: d.thought, intention: d.intention, whisper: detail.gods?.whispers?.[name] });
    if (Object.values(v).some(Boolean)) voices[name] = v;
  }
  return voices;
}

/** A snapshot for everyone: feelings are private. */
export function publicSnapshot(snapshot) {
  if (!snapshot) return null;
  return {
    ...snapshot,
    characters: Object.fromEntries(Object.entries(snapshot.characters).map(([name, { feelings, ...rest }]) => [name, rest])),
  };
}

/**
 * How much an hour mattered, from what changed in it: feelings and drives by how far they moved, things
 * changing hands, new long-term goals, deadlines moving, deaths, and hours the narrator chose to picture.
 */
export function salienceOf(detail) {
  if (!detail) return 0;
  let score = detail.moment ? 6 : 0;
  for (const a of detail.applied ?? []) {
    const size = Math.abs(Number(a.amount) || 0);
    score +=
      {
        feeling: size,
        drive: size,
        give: 2,
        take: 1,
        use: 0.5,
        move: 0.5,
        goal: a.key === 'long' ? 3 : 0.5,
        countdown: 3,
        world: Math.min(3, size),
        need: size / 10,
      }[a.type] ?? 0;
  }
  for (const note of detail.notes ?? []) if (/has died/.test(note)) score += 10;
  score += 2 * (detail.gods?.events?.length ?? 0) + Object.keys(detail.gods?.whispers ?? {}).length;
  return Math.round(score * 10) / 10;
}

/**
 * Plays hour `tick` again on `state` (changed in place) from what was recorded: the moods, the narrator's
 * applied effects (already checked, so they apply as they did), and the hour passing. Same steps as runHour.
 */
export function replayHour(state, bible, tick, detail) {
  for (const [name, d] of Object.entries(detail.decisions ?? {})) {
    const c = state.characters[name];
    if (c) c.mood = String(d.mood || c.mood).slice(0, 40);
  }
  applyEffects(state, bible, detail.applied ?? []);
  state.notes = passHour(state, tick + 1);
  return state;
}
