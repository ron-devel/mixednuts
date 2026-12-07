// The world's history, hour by hour: a snapshot of where everyone was and how things stood after each hour,
// and how much that hour mattered (salience), for the timeline you can scrub. Hours from before snapshots were
// kept are rebuilt by replaying what each hour changed, from the bible's starting state.
import { applyEffects, passHour } from './rules.js';

/** What the timeline shows of a world after an hour: places, states, belongings, needs, conditions, feelings, stores, meters. */
export function snapshotOf(state, bible) {
  // Conditions the bible calls hidden are marked, so that only admins are shown them.
  const hidden = new Set((bible?.conditions ?? []).filter((c) => c.hidden).map((c) => c.name));
  const characters = {};
  for (const [name, c] of Object.entries(state.characters)) {
    const feelings = {};
    for (const [other, f] of Object.entries(c.feelings ?? {})) {
      const strong = Object.fromEntries(Object.entries(f).filter(([, v]) => v));
      if (Object.keys(strong).length) feelings[other] = strong;
    }
    characters[name] = { location: c.location, status: c.status, mood: c.mood, holdings: c.holdings, needs: c.needs, feelings };
    const kinds = Object.keys(c.conditions ?? {});
    if (kinds.length) characters[name].conditions = kinds.map((k) => ({ name: k, ...(hidden?.has(k) ? { hidden: true } : {}) }));
  }
  const meters = (state.meters ?? []).map(({ name, value }) => ({ name, value }));
  // Things there is only one of: who has each, or where it lies (those the bible hides are marked, for admins only).
  const secret = new Set((bible?.things ?? []).filter((t) => t.hidden).map((t) => String(t.name ?? '').trim()));
  const things = Object.entries(state.things ?? {}).map(([name, at]) => ({ name, ...(at.holder ? { holder: at.holder } : { place: at.place }), ...(secret.has(name) ? { hidden: true } : {}) }));
  return {
    characters,
    stock: state.stock,
    countdowns: state.countdowns.map(({ name, days }) => ({ name, days })),
    ...(meters.length ? { meters } : {}),
    ...(things.length ? { things } : {}),
  };
}

/** Who said what in an hour (for everyone: it was said out loud) and, for admins, what they thought and tried. */
export function voicesOf(detail, { admin = false } = {}) {
  const voices = {};
  for (const [name, d] of Object.entries(detail?.decisions ?? {})) {
    const v = d.say ? { say: d.say } : {};
    if (admin) Object.assign(v, { thought: d.thought, intention: d.intention, ...(d.act ? { act: d.act } : {}), whisper: detail.gods?.whispers?.[name] });
    if (Object.values(v).some(Boolean)) voices[name] = v;
  }
  return voices;
}

/**
 * The talk of an hour, place by place, in the order it was said (anyone there could hear it); for admins, also
 * what each speaker thought as they said it. [] for hours without talk, and for all hours from before there was any.
 */
export function talkOf(detail, { admin = false } = {}) {
  return (detail?.talk ?? [])
    .filter((t) => t.lines?.length > 1)
    .map((t) => ({ place: t.place, lines: t.lines.map((l) => ({ who: l.who, say: l.say, ...(admin && l.thought ? { thought: l.thought } : {}) })), ...(t.cut ? { cut: t.cut } : {}) }));
}

/**
 * What changed in an hour, as short lines for the page: who went where, what changed hands, the stores, bodies
 * and deadlines (anyone could see those); for admins also feelings, drives and goals, with the narrator's why.
 * Each is { kind, text, who: [names] }, kind one of move, thing, prize (a thing there is only one of), world, body,
 * feeling, mind, note.
 */
export function changesOf(detail, { admin = false } = {}) {
  const out = [];
  const signed = (n) => (n > 0 ? `+${n}` : String(n));
  const why = (a) => (a.text ? ` (${a.text})` : '');
  for (const a of detail?.applied ?? []) {
    const n = Math.abs(Number(a.amount) || 0);
    const who = [a.character, a.target].filter(Boolean);
    const add = (kind, text, secret = false) => (!secret || admin) && out.push({ kind, text, who });
    if (a.type === 'move') add('move', `${a.character} goes to ${a.target}`);
    // A thing there is only one of changing hands is news (unless the bible hides who has it).
    else if (a.thing && a.type === 'give') add('prize', a.left ? `${a.character} leaves ${a.key} at ${a.target}${why(a)}` : `${a.key} passes from ${a.character} to ${a.target}${why(a)}`, !!a.hidden);
    else if (a.thing && a.type === 'take') add('prize', `${a.character} picks up ${a.key}${a.target ? ` at ${a.target}` : ''}${why(a)}`, !!a.hidden);
    else if (a.type === 'give') add('thing', `${a.character} gives ${n} × ${a.key} to ${a.target}`);
    else if (a.type === 'take') add('thing', `${a.character} takes ${n} × ${a.key} from the stores`);
    else if (a.type === 'use') add('thing', `${a.character} ${a.text === 'eats along the way' ? 'eats' : 'uses'} ${n} × ${a.key}`);
    else if (a.type === 'world' && a.amount) add('world', `Stores: ${a.key} ${signed(a.amount)}${why(a)}`);
    else if (a.type === 'countdown' && a.amount) add('world', `${a.key}: ${n} day${n === 1 ? '' : 's'} ${a.amount > 0 ? 'later' : 'sooner'}${why(a)}`);
    else if (a.type === 'meter' && a.amount) add('world', `${a.key} ${signed(a.amount)}${why(a)}`);
    else if (a.type === 'condition') add('body', `${a.character} is ${a.amount < 0 ? 'no longer' : 'now'} ${a.key}${admin ? why(a) : ''}`, !!a.hidden);
    else if (a.type === 'need' && a.amount) add('body', `${a.character}: ${a.key} ${signed(a.amount)}${admin ? why(a) : ''}`);
    else if (a.type === 'wake') add('body', `${a.character} wakes`);
    else if (a.type === 'sleep') add('body', `${a.character} falls asleep`);
    else if (a.type === 'feeling' && a.amount) add('feeling', `${a.character} → ${a.target}: ${a.key} ${signed(a.amount)}${why(a)}`, true);
    else if (a.type === 'drive' && a.amount) add('mind', `${a.character}: ${a.key} ${signed(a.amount)}${why(a)}`, true);
    else if (a.type === 'goal') add('mind', `${a.character}'s ${a.key === 'long' ? 'long-term goal' : 'goal today'}: ${a.text}`, true);
  }
  for (const note of detail?.notes ?? []) out.push({ kind: 'note', text: note, who: [] });
  if (admin) for (const note of detail?.unseen ?? []) out.push({ kind: 'note', text: `(hidden) ${note}`, who: [] });
  return out;
}

/** A snapshot for everyone: feelings are private, and so are hidden conditions. */
export function publicSnapshot(snapshot) {
  if (!snapshot) return null;
  return {
    ...snapshot,
    characters: Object.fromEntries(
      Object.entries(snapshot.characters).map(([name, { feelings, conditions, ...rest }]) => {
        const seen = (conditions ?? []).filter((c) => !c.hidden);
        return [name, seen.length ? { ...rest, conditions: seen } : rest];
      }),
    ),
    ...(snapshot.things ? { things: snapshot.things.filter((t) => !t.hidden) } : {}),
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
        give: a.thing ? 5 : 2,
        take: a.thing ? 4 : 1,
        use: 0.5,
        move: 0.5,
        goal: a.key === 'long' ? 3 : 0.5,
        countdown: 3,
        meter: Math.min(3, size / 5),
        condition: 4,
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
  state.notes = passHour(state, tick + 1, bible);
  return state;
}
