// The narrator's side of a tick that doesn't touch the network: the world clock, the prompts sent to Claude,
// and a placeholder narrator that tells a tiny story for free (used until a Claude key is set).
import { hashText, randomFrom } from './rng.js';

/** Each tick moves the world on by one hour of its own time. Tick 1 is day 1, 8 in the morning. */
export function clockAt(tick) {
  const hours = 8 + (tick - 1);
  const day = 1 + Math.floor(hours / 24);
  const hour = hours % 24;
  const part = hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
  return { day, hour, part, label: `Day ${day}, ${String(hour).padStart(2, '0')}:00 (${part})` };
}

/** The ticks the narrator sees in full; older ones will be folded into chapters (step 3). */
export const RECENT_TICKS = 10;

/** The world bible as text, the fixed part of every narrator prompt. */
export function bibleText(bible) {
  const places = bible.places.map((p) => `- ${p.name}: ${p.description}`).join('\n');
  const people = bible.characters
    .map((c) => `- ${c.name}, ${c.role}. ${c.personality} Wants: ${c.goal} Secret: ${c.secret}`)
    .join('\n');
  return [
    `# ${bible.title}`,
    bible.premise,
    `## Setting\n${bible.setting}`,
    `## Tone\n${bible.tone}`,
    `## Places\n${places}`,
    `## Characters\n${people}`,
    `## How to run this world\n${bible.gameMasterStyle}`,
  ].join('\n\n');
}

export const NARRATOR_SYSTEM = `You are the narrator and game master of a small simulated world that runs on its own, one tick (one hour of world time) at a time. People watch it unfold on a website.

Your jobs:
- Referee: decide what actually happens this hour, fairly. Characters act from their personalities, goals and secrets; nothing is scripted.
- The world itself: weather, animals, crowds and minor people are yours to play.
- Director: watch the pacing. After quiet stretches, a small complication is welcome; when a lot is happening, let it play out.

Rules:
- Stay consistent with the world bible and with everything that already happened.
- The dice roll you are given is real and binding: low rolls mean things go badly for whoever is trying something risky this hour, high rolls mean they go well.
- Write each tick as 1 to 3 short paragraphs of vivid, concrete prose, in the present tense. No lists, no headings.
- Secrets come out slowly, through action and hints, not by announcing them.
- Give the hour a short headline of a few words.`;

/** The changing part of a narrator prompt: recent ticks, the clock, the dice. */
export function tickPrompt({ tick, recent, roll }) {
  const clock = clockAt(tick);
  const story = recent.length
    ? recent.map((t) => `### ${clockAt(t.n).label}: ${t.headline}\n${t.prose}`).join('\n\n')
    : 'Nothing has happened yet: this is the first hour of the world.';
  return [
    `## What happened recently\n${story}`,
    `## Now\nIt is ${clock.label}. Dice for this hour: ${roll} out of 20.`,
    'Write what happens in this hour.',
  ].join('\n\n');
}

export const BIBLE_SYSTEM = `You create small worlds for a simulation that runs on its own and is watched by people on a website. From a seed, write the world bible: the fixed facts the narrator will rely on for as long as the world runs.

Make it specific and alive: a handful of places, and 4 to 6 characters whose goals and secrets pull against each other, so that stories happen on their own. Every character has a secret. Keep each description to one or two sentences.`;

export const biblePrompt = (seed) => `The seed for this world:\n\n${seed}`;

// The placeholder narrator: no network, no cost, same seed and tick give the same story.

const NAMES = ['Ana', 'Bram', 'Cleo', 'Dov', 'Esme', 'Finn', 'Greta', 'Hugo', 'Ines', 'Jory'];
const ROLES = ['the baker', 'a fisher', 'the schoolteacher', 'a newcomer', 'the innkeeper', 'a retired sailor'];
const PLACE_NAMES = ['the harbour', 'the square', 'the old mill', 'the inn', 'the lighthouse path', 'the market'];

/** A small made-up bible for the placeholder narrator, from the seed's words. */
export function placeholderBible(seed) {
  const r = randomFrom(hashText(seed));
  const names = r.shuffle(NAMES).slice(0, 4);
  return {
    title: seed.length > 48 ? `${seed.slice(0, 45)}…` : seed,
    premise: `A placeholder world grown from the seed "${seed}". The real story begins once Claude is the narrator.`,
    setting: 'A small place where everyone knows everyone, and not everything is said aloud.',
    tone: 'Quiet, curious, a little mysterious.',
    places: PLACE_NAMES.slice(0, 4).map((name) => ({ name, description: `Where people pass by and notice things.` })),
    characters: names.map((name) => ({
      name,
      role: r.pick(ROLES),
      personality: 'Careful with words, quick to notice.',
      goal: 'To find out what the others are hiding.',
      secret: 'Something they have never told anyone.',
    })),
    gameMasterStyle: 'Gentle. Let small things happen.',
  };
}

const DOINGS = [
  (a, b, p) => `${a} walks to ${p} and finds ${b} already there, pretending not to wait for anyone.`,
  (a, b, p) => `At ${p}, ${a} drops something small and ${b} picks it up before anyone else can see what it was.`,
  (a, b, p) => `${a} and ${b} argue in low voices near ${p}, then stop the moment someone passes.`,
  (a, b, p) => `${a} spends the hour at ${p}, watching the door, and leaves just before ${b} arrives.`,
  (a, b, p) => `A letter with no name on it turns up at ${p}. ${a} reads it twice; ${b} pretends not to have seen.`,
  (a, b, p) => `${a} tells ${b} a story at ${p}. Half of it is true.`,
];
const WEATHER = ['A thin rain drifts in.', 'The wind turns.', 'The light goes gold and long.', 'Fog rolls up from the water.', 'It is very still.'];
// One headline per entry in DOINGS, in the same order.
const HEADLINES = ['An unexpected meeting', 'Something picked up', 'Words in low voices', 'Waiting at the door', 'An unsigned letter', 'Half a true story'];

/** One tick told by the placeholder narrator: deterministic from the world's seed number and the tick. */
export function placeholderTick({ bible, seedNumber, tick, roll }) {
  const r = randomFrom((seedNumber ^ Math.imul(tick, 0x9e3779b1)) >>> 0);
  const [a, b] = r.shuffle(bible.characters).map((c) => c.name);
  const place = r.pick(bible.places).name;
  const i = Math.floor(r.float() * DOINGS.length);
  const luck = roll >= 15 ? 'It goes better than anyone expected.' : roll <= 5 ? 'It goes badly.' : '';
  return {
    headline: HEADLINES[i],
    prose: [r.pick(WEATHER), DOINGS[i](a, b, place), luck].filter(Boolean).join(' '),
  };
}
