// One hour of a world, as plain code: who acts, their dice, their minds, the narrator, the rules. No storage and
// no clock here; the Durable Object (world.js) loads the state, calls `runHour` and keeps what it returns.
import { sightings } from './geography.js';
import { actors, applyEffects, clockAt, eatAlongTheWay, edgeOf, passHour, remember } from './rules.js';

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
/**
 * Talk within an hour, between people in the same place: how many lines one person may say, how many a place
 * may hear, and how many times minds are asked to answer in the whole hour (each is a small call). The caps are
 * what keeps two polite minds from talking for ever.
 */
export const TALK = { each: 3, place: 10, calls: 12 };

export async function runHour({ minds, bible, state, tick, recent, random, momentsLeft = 0, story = '', events = [], whispers = {} }) {
  const next = structuredClone(state);
  const records = [];
  const who = actors(next);
  // Their dice for the hour, with the edge of what they alone hold (a weapon, a seal, a curse).
  const edges = Object.fromEntries(who.map((name) => [name, edgeOf(next, bible, name)]));
  const rolls = Object.fromEntries(who.map((name) => [name, Math.min(20, Math.max(1, random.roll(20) + edges[name]))]));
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
  for (const name of who) if (minded[name]) decisions[name] = { ...minded[name], roll: rolls[name], ...(edges[name] ? { edge: edges[name] } : {}) };
  // People in the same place answer each other, in their own words, before the narrator tells the hour.
  const talk = await talkOf({ minds, bible, state: next, tick, decisions, records });

  // Nobody awake and nothing sent by the gods: the night passes without asking anyone (and costs nothing).
  let told;
  if (!who.length && !events.length) {
    told = { headline: 'The night passes', summary: 'Everyone sleeps.', prose: `${clockAt(tick).label.split(' (')[0]}. Everyone sleeps.`, effects: [], witnessed: [] };
  } else {
    const { record, result } = await minds.narrate({ bible, story, state: next, tick, recent, decisions, talk, worldRoll, notes, unseen, momentsLeft, events });
    records.push(record);
    if (!result) return { error: record.error ?? 'the narrator gave no answer', records };
    told = result;
  }

  for (const [name, d] of Object.entries(decisions)) {
    const c = next.characters[name];
    c.mood = String(d.mood || c.mood).slice(0, 40);
    c.mind = { tick, thought: d.thought, intention: d.act || d.intention, say: d.say };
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
      detail: { decisions, ...(talk.length ? { talk } : {}), worldRoll, notes, ...(unseen.length ? { unseen } : {}), applied, rejected, witnessed: [...(told.witnessed ?? []), ...seen], moment, gods: { events, whispers: whispered } },
    },
  };
}

const wordsIn = (text) => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []);
/** Whether a line says again what was already said here (most of its words are in one earlier line). */
function saidBefore(say, lines) {
  const mine = wordsIn(say);
  if (mine.size < 4) return lines.some((l) => l.say.trim().toLowerCase() === say.trim().toLowerCase());
  return lines.some((l) => {
    const theirs = wordsIn(l.say);
    const shared = [...mine].filter((w) => theirs.has(w)).length;
    return shared / Math.min(mine.size, theirs.size) >= 0.8;
  });
}
const firstName = (name) => name.replace(/^(Dr|Mr|Mrs|Ms|Miss|Sir|Dame|Prof|Captain|Capt)\.? /i, '').split(/\s+/)[0];

/**
 * The talk of the hour, place by place: wherever two or more are awake together and someone speaks, the others
 * may answer, one at a time, each hearing what was said before them. Gives [{ place, lines: [{ who, say,
 * thought }], cut }] and changes `decisions` to match (what each really said first; what they now do, if the
 * talk changed it). It ends when nobody has more to say, and at the caps in TALK at the latest (`cut` says so).
 * Minds that can't answer (the placeholder) have no talk.
 */
export async function talkOf({ minds, bible, state, tick, decisions, records = [] }) {
  if (!minds.reply) return [];
  const byPlace = {};
  for (const name of Object.keys(decisions)) (byPlace[state.characters[name].location] ??= []).push(name);
  const scenes = Object.entries(byPlace)
    .filter(([, people]) => people.length > 1 && people.some((n) => String(decisions[n].say ?? '').trim()))
    // Whoever rolled best speaks first and is asked first.
    .map(([place, people]) => ({ place, people: [...people].sort((a, b) => decisions[b].roll - decisions[a].roll), lines: [] }));
  let callsLeft = TALK.calls;

  await Promise.all(
    scenes.map(async (scene) => {
      const { people, lines } = scene;
      const meant = Object.fromEntries(people.map((n) => [n, String(decisions[n].say ?? '').trim()]));
      const said = Object.fromEntries(people.map((n) => [n, 0]));
      const passes = Object.fromEntries(people.map((n) => [n, 0]));
      const out = new Set();
      const first = people.find((n) => meant[n]);
      lines.push({ who: first, say: meant[first], thought: decisions[first].thought });
      said[first] = 1;
      const asked = new Set([first]);
      let waiting = new Set(); // who has let the last line pass
      for (;;) {
        if (lines.length >= TALK.place) {
          scene.cut = 'long';
          break;
        }
        const last = lines.at(-1);
        const can = (n) => n !== last.who && !out.has(n) && !waiting.has(n) && said[n] < TALK.each;
        // Whoever was spoken to by name answers first; otherwise the next in turn after the speaker.
        const turn = [...people.slice(people.indexOf(last.who) + 1), ...people.slice(0, people.indexOf(last.who))];
        const next = turn.find((n) => can(n) && new RegExp(`\\b${firstName(n).replace(/[^\p{L}\p{N}]/gu, '')}\\b`, 'iu').test(last.say)) ?? turn.find(can);
        if (!next) break;
        if (callsLeft <= 0) {
          scene.cut = 'budget';
          break;
        }
        callsLeft--;
        asked.add(next);
        const { record, result } = await minds.reply({ bible, state, name: next, tick, place: scene.place, lines, decision: decisions[next], meant: said[next] ? '' : meant[next] });
        records.push(record);
        const say = String(result?.say ?? '').trim().slice(0, 600);
        if (result?.act) decisions[next].act = String(result.act).trim().slice(0, 300);
        if (!say || saidBefore(say, lines.filter((l) => l.who === next))) {
          // Silence, or the same thing again: they let it pass; twice, and they are out of it.
          waiting.add(next);
          if (!result || result.done || ++passes[next] >= 2 || say) out.add(next);
          continue;
        }
        lines.push({ who: next, say, thought: String(result.thought ?? '') });
        said[next]++;
        waiting = new Set();
        if (result.done) out.add(next);
      }
      // Cut short before someone was asked at all: what they had meant to say stands, as it did before there was talk.
      if (scene.cut === 'budget') for (const n of people) if (!asked.has(n) && meant[n]) lines.push({ who: n, say: meant[n], thought: decisions[n].thought });
      // What each really said first (planned words that were dropped on hearing the others were not said).
      for (const n of people) decisions[n].say = lines.find((l) => l.who === n)?.say ?? '';
    }),
  );
  return scenes.map(({ place, lines, cut }) => ({ place, lines, ...(cut ? { cut } : {}) }));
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
