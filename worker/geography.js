// Distance, from the world's map (src/sim/plan.js): what the narrator and the characters are told about how far
// places are from each other, and who sees whom walk past. A world without a usable map has no distances, and
// everything here gives nothing.
import { distancesOf, readPlan } from '../src/sim/plan.js';

let last = { key: '', distances: null };
/** { from: { to: { gap, how, via } } } for the bible's map, or null. Kept for the next call: bibles rarely change. */
export function distancesIn(bible) {
  const names = (bible?.places ?? []).map((p) => p.name);
  const key = JSON.stringify([bible?.map ?? '', names]);
  if (last.key !== key) {
    const plan = bible?.map ? readPlan(bible.map, names) : null;
    last = { key, distances: plan?.ok ? distancesOf(plan) : null };
  }
  return last.distances;
}

const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const KINDS = [
  ['next door', 'next door to'],
  ['short', 'a short walk to'],
  ['long', 'a long walk to'],
];

/** The bible's section on distance, for the narrator and every character; '' without a map. */
export function geographyText(bible) {
  const distances = distancesIn(bible);
  if (!distances) return '';
  const lines = Object.entries(distances).map(([from, others]) => {
    const parts = KINDS.map(([how, words]) => {
      const there = Object.entries(others).filter(([, d]) => d.how === how);
      return there.length ? `${words} ${there.map(([to, d]) => `${to}${d.via.length ? ` (through ${list(d.via)})` : ''}`).join(', ')}` : '';
    }).filter(Boolean);
    return `- ${from}: ${parts.join('; ')}.`;
  });
  return `## How far things are
Next door is a few steps away, and a raised voice carries there. A short walk takes a few minutes. A long walk takes a good part of an hour, and what happens that far away is neither seen nor heard. A way "through" a place passes whoever is there.
${lines.join('\n')}`;
}

/** What a character knows of the places around them right now: what is near, and whether they hear anyone next door. */
export function nearbyText(bible, state, name) {
  const here = state.characters[name]?.location;
  const others = distancesIn(bible)?.[here];
  if (!others) return '';
  const awakeAt = (place) => Object.values(state.characters).filter((c) => c.location === place && c.status === 'awake').length;
  const at = (how) => Object.entries(others).filter(([, d]) => d.how === how).map(([to]) => to);
  const parts = [];
  const nextDoor = at('next door').map((place) => {
    const n = awakeAt(place);
    return `${place} (${n ? `you hear ${n === 1 ? 'someone' : `${n} people`} there` : 'quiet'})`;
  });
  if (nextDoor.length) parts.push(`Next door: ${nextDoor.join(', ')}.`);
  if (at('short').length) parts.push(`A short walk away: ${at('short').join(', ')}.`);
  if (at('long').length) parts.push(`A long walk away, out of sight and hearing: ${at('long').join(', ')}.`);
  return parts.join(' ');
}

/**
 * Who saw whom walk past this hour, as memories: someone whose way led through another place was seen by
 * whoever stayed there awake, and knows it. `before` and `after`: the world's state around the hour.
 */
export function sightings(bible, before, after) {
  const distances = distancesIn(bible);
  if (!distances) return [];
  const seenBy = {}; // watcher -> ["Idris on the way to The Bridge"]
  const sawMe = {}; // walker -> { place: [watchers] }
  for (const [walker, c] of Object.entries(after.characters)) {
    const from = before.characters[walker]?.location;
    if (!from || from === c.location || c.status === 'dead') continue;
    for (const place of distances[from]?.[c.location]?.via ?? []) {
      const watchers = Object.entries(after.characters)
        .filter(([name, o]) => name !== walker && o.status === 'awake' && o.location === place && before.characters[name]?.location === place)
        .map(([name]) => name);
      for (const watcher of watchers) (seenBy[watcher] ??= { place, who: [] }).who.push(`${walker} on the way from ${from} to ${c.location}`);
      if (watchers.length) (sawMe[walker] ??= []).push(`${list(watchers)} saw me pass through ${place}`);
    }
  }
  return [
    ...Object.entries(seenBy).map(([character, { place, who }]) => ({ character, memory: `I saw ${list(who)} pass through ${place}.` })),
    ...Object.entries(sawMe).map(([character, lines]) => ({ character, memory: `On my way to ${after.characters[character].location}, ${list(lines)}.` })),
  ];
}
