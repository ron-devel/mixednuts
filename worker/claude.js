// Claude as the world's minds: writing the bible from a seed (Opus), each character deciding what to try
// this hour and keeping their life so far (Haiku), and the narrator refereeing the hour and writing the
// chronicle (Sonnet). Every call returns what the flight recorder
// needs (model, usage, cost, time, request, reply, error) and never throws.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { costOf } from './cost.js';
import { BIBLE_SYSTEM, MAP_SYSTEM, biblePrompt, revisePrompt, mapPrompt, characterSystem, chroniclePrompt, chronicleSystem, lifePrompt, narratorPrompt, narratorSystem, perceptionPrompt, replyPrompt, SUMMARY_SYSTEM, summaryPrompt } from './prompts.js';
import { ASPECTS, EFFECT_TYPES, NEEDS } from './rules.js';

/** Opus writes the bible once per world (people, motives, secrets: everything else grows from it). */
export const BIBLE_MODEL = 'claude-opus-5-5';
export const NARRATOR_MODEL = 'claude-sonnet-5-5';
export const CHARACTER_MODEL = 'claude-haiku-5-5';

const Bible = z.object({
  title: z.string().describe('A short, evocative title for the world'),
  premise: z.string().describe('The situation in one or two sentences'),
  setting: z.string(),
  tone: z.string(),
  gameMasterStyle: z.string().describe('How the narrator should run this world: how gentle or harsh, how often to stir things up'),
  artStyle: z.string().describe('One art direction for every picture of this world: medium, palette, light, era'),
  places: z.array(z.object({ name: z.string(), description: z.string() })),
  map: z.string().describe('The plan of the world in text: lines of letters (A for the first place, B the second...), dots, tildes and spaces'),
  needs: z.array(z.enum(NEEDS)).describe('Bodily needs to track; empty unless survival is central'),
  worldNeeds: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().describe('What it is and how it feels at its worst, in one sentence'),
        perHour: z.number().describe('How fast it grows while awake, per hour (hunger: 4)'),
        start: z.number().describe('0 to 100'),
        harm: z.number().describe('Health lost per hour at 100; 0 if it never kills (hunger: 2)'),
        onlyWith: z.string().describe('A condition name if only people in that condition feel it, else ""'),
      }),
    )
    .describe("Needs of this world's own that build up in a person (0 to 100, worse when high); usually none"),
  conditions: z
    .array(
      z.object({
        name: z.string().describe('As in "she is ...": bitten, wounded, a vampire, crowned'),
        description: z.string().describe('What it means for whoever is in it, in one or two sentences'),
        hidden: z.boolean().describe("True if others can't see it"),
        healthPerHour: z.number().describe('Change to health each hour while it lasts; 0 for most'),
        hours: z.number().describe('How long it lasts; 0 if it lasts until something ends it'),
        then: z.string().describe('What follows when the hours are up: another condition name, "dead" or ""'),
      }),
    )
    .describe('States a person can be in that can be gained and lost; none unless the seed needs them'),
  meters: z
    .array(
      z.object({
        name: z.string(),
        description: z.string(),
        start: z.number().describe('0 to 100'),
        perDay: z.number().describe('How it drifts by itself each day, plus or minus'),
        atFull: z.string().describe('What happens when it reaches 100, or ""'),
        atEmpty: z.string().describe('What happens when it reaches 0, or ""'),
      }),
    )
    .describe('Things about the whole world that rise and fall in plain sight (0 to 100); usually none or one'),
  resources: z.array(
    z.object({
      name: z.string(),
      unit: z.string().describe('What one unit is, e.g. "loaf", "bundle", "coin"'),
      description: z.string(),
      worldStock: z.number().describe('Units in common stores at the start'),
      relieves: z.string().describe('"hunger", "energy", "health", the exact name of one of the worldNeeds, or "none"'),
      perUnit: z.number().describe('How much of that need one unit relieves (0 if none)'),
      keptAt: z.string().describe('The place where the common stock is kept, by exact name, or "" if it is not in one place'),
    }),
  ),
  things: z
    .array(
      z.object({
        name: z.string().describe('With its article, as in "she has ...": the Master Key, the Captain\'s Pistol'),
        description: z.string().describe('What it is, in one sentence'),
        gives: z.string().describe('What whoever holds it can do or suffers, in one sentence'),
        edge: z.number().describe('Added to its holder\'s dice each hour, -3 to 3; 0 if it matters in another way'),
        opens: z.string().describe('A place closed to everyone who does not hold it, by exact name, or ""'),
        heldBy: z.string().describe('The character who starts with it, by exact name, or "" if it lies somewhere'),
        place: z.string().describe('The place where it lies at the start if nobody holds it, by exact name, else ""'),
        hidden: z.boolean().describe("True if the others can't see who has it"),
      }),
    )
    .describe('Things there is only one of, which give whoever holds one an advantage or a burden; none unless the seed has room for them'),
  drives: z.array(z.string()).describe('4 to 6 drives that matter in this world'),
  countdowns: z.array(z.object({ name: z.string(), days: z.number(), description: z.string() })),
  characters: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
      personality: z.string(),
      looks: z.string().describe('How they look, for portraits: age, face, hair, build, clothes. Nothing secret'),
      goal: z.string().describe('Long-term goal'),
      secret: z.string(),
      location: z.string().describe('One of the places, by exact name'),
      conditions: z.array(z.string()).describe('The conditions they start in, by exact name; usually none'),
      holdings: z.array(z.object({ resource: z.string(), amount: z.number() })),
      drives: z.array(z.object({ name: z.string(), value: z.number().describe('0 to 10') })),
    }),
  ),
  bonds: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      aspect: z.enum(ASPECTS),
      value: z.number().describe('-10 to 10'),
      why: z.string(),
    }),
  ),
});

const Decision = z.object({
  thought: z.string(),
  intention: z.string(),
  say: z.string(),
  mood: z.string(),
});

// A turn in the hour's talk: what someone says back to the people they are with.
const Reply = z.object({
  say: z.string().describe('What you say out loud, one to three sentences; "" to keep quiet'),
  thought: z.string().describe('What you think as you say it, privately, in one sentence'),
  act: z.string().describe('What you do now, if the talk changed it, in one sentence; else ""'),
  done: z.boolean().describe('True when you have said your piece or the talk is going in circles'),
});

const Narration = z.object({
  headline: z.string().describe('A few words'),
  summary: z.string().describe('One or two plain sentences: what happened this hour that matters, and to whom'),
  prose: z.string().describe('1 to 3 short paragraphs, present tense, no dice'),
  effects: z.array(
    z.object({
      type: z.enum(EFFECT_TYPES),
      character: z.string(),
      target: z.string(),
      key: z.string(),
      amount: z.number(),
      text: z.string(),
    }),
  ),
  witnessed: z.array(z.object({ character: z.string(), memory: z.string() })),
  moment: z.object({
    picture: z.boolean().describe('True only for one of the few hours a day worth a picture'),
    scene: z.string().describe('If so, what the picture shows: who, where, doing what, the light; "" if not'),
    people: z.array(z.string()).describe('Names of the characters in the picture (at most 4)'),
  }),
});

// The notes come first: asked for after a long entry, they sometimes came back as a placeholder ("x").
const Chronicle = z.object({
  memo: z.string().describe('Your private notes on the day, never published: 2 to 4 full sentences (who knows what, debts, alliances, grudges, open threads). Never a placeholder.'),
  title: z.string(),
  text: z.string().describe('The day as a short blog post: 2 to 5 paragraphs'),
});

const Summaries = z.object({
  summaries: z.array(z.object({ n: z.number(), summary: z.string() })),
});

const Life = z.object({
  life: z.string().describe('Your life so far, in the first person: 4 to 8 sentences'),
  goal: z.string().describe('Your long-term goal now, in one sentence: the same words as before if it still stands, a new one if you reached it, gave it up or it no longer makes sense'),
  tomorrow: z.string().describe('What you mean to do tomorrow, in one sentence'),
});

const WorldMap = z.object({
  map: z.string().describe('The plan of the world in text: lines of letters, dots, tildes and spaces, nothing else'),
});

// Built once: turning a schema into the API's format takes CPU time, and a Worker's tick has little.
const FORMATS = {
  bible: betaZodOutputFormat(Bible),
  decision: betaZodOutputFormat(Decision),
  reply: betaZodOutputFormat(Reply),
  narration: betaZodOutputFormat(Narration),
  chronicle: betaZodOutputFormat(Chronicle),
  life: betaZodOutputFormat(Life),
  summaries: betaZodOutputFormat(Summaries),
  map: betaZodOutputFormat(WorldMap),
};

/**
 * Prompt caching: each part of a system is a cache breakpoint (at most 4 a request; we use 2). Hours are
 * usually more than 5 minutes apart, so entries are kept for an hour (writing costs twice the input price,
 * reading a twentieth to a tenth). Parts under the model's minimum (512 tokens) are simply not cached.
 */
const CACHE = { type: 'ephemeral', ttl: '1h' };
const systemBlocks = (parts) =>
  (Array.isArray(parts) ? parts : [parts]).filter(Boolean).map((text) => ({ type: 'text', text, cache_control: CACHE }));

/**
 * One structured call. On Opus and Sonnet, refusal fallbacks are on: if the model declines, the API retries on
 * a fallback model it picks, and `response.model` says which model answered. Haiku has no server-side fallback.
 */
async function call(client, { purpose, model, system, prompt, format, effort, maxTokens = 16000, timeoutMs = 180_000 }) {
  const request = {
    model,
    max_tokens: maxTokens,
    output_config: { effort, format },
    system: systemBlocks(system),
    messages: [{ role: 'user', content: prompt }],
  };
  if (model !== CHARACTER_MODEL) Object.assign(request, { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  const record = { purpose, model, request: { system, prompt, effort } };
  const started = Date.now();
  try {
    const response = await client.beta.messages.parse(request, { timeout: timeoutMs });
    record.ms = Date.now() - started;
    record.model = response.model;
    record.usage = response.usage;
    record.costUsd = costOf(response.model, response.usage);
    record.stopReason = response.stop_reason;
    if (response.stop_reason === 'refusal') {
      record.error = `Declined: ${response.stop_details?.category ?? 'no category'} ${response.stop_details?.explanation ?? ''}`.trim();
      return { record, result: null };
    }
    record.reply = response.parsed_output;
    if (!response.parsed_output) record.error = `No usable reply (stopped: ${response.stop_reason})`;
    return { record, result: response.parsed_output ?? null };
  } catch (error) {
    record.ms = Date.now() - started;
    record.error = error instanceof Anthropic.APIError ? `API error ${error.status}: ${error.message}` : String(error?.message ?? error);
    return { record, result: null };
  }
}

/** The world's minds, played by Claude. `baseURL` points the calls elsewhere (the fake Claude, in tests). */
export function claudeMinds({ apiKey, baseURL }) {
  const client = new Anthropic({ apiKey, ...(baseURL ? { baseURL } : {}) });
  return {
    kind: 'claude',
    // Opus thinking hard can take minutes: the world writes its bible in the background (an alarm may run 15).
    writeBible: (seed) =>
      call(client, {
        purpose: 'bible',
        model: BIBLE_MODEL,
        system: BIBLE_SYSTEM,
        prompt: biblePrompt(seed),
        format: FORMATS.bible,
        effort: 'high',
        maxTokens: 32000,
        timeoutMs: 600_000,
      }),
    // The bible again, with what the check found put right (once, before the world starts).
    reviseBible: ({ seed, bible, problems }) =>
      call(client, {
        purpose: 'bible, revised',
        model: BIBLE_MODEL,
        system: BIBLE_SYSTEM,
        prompt: revisePrompt({ seed, bible, problems }),
        format: FORMATS.bible,
        effort: 'medium',
        maxTokens: 32000,
        timeoutMs: 600_000,
      }),
    // A map for a world without one (or whose map couldn't be read): the bible's author again, a small call.
    drawMap: ({ bible, problems, previous }) =>
      call(client, {
        purpose: 'map',
        model: BIBLE_MODEL,
        system: MAP_SYSTEM,
        prompt: mapPrompt({ bible, problems, previous }),
        format: FORMATS.map,
        effort: 'medium',
        maxTokens: 8000,
      }),
    decide: ({ bible, state, name, tick, whisper }) =>
      call(client, {
        purpose: `mind of ${name}`,
        model: CHARACTER_MODEL,
        system: characterSystem(bible, name, state.characters[name].life),
        prompt: perceptionPrompt({ bible, state, name, tick, whisper }),
        format: FORMATS.decision,
        effort: 'low',
      }),
    // Their turn to speak, within the hour: the same system as their decision (read from the cache), a short answer.
    reply: ({ bible, state, name, tick, place, lines, decision, meant }) =>
      call(client, {
        purpose: `talk of ${name}`,
        model: CHARACTER_MODEL,
        system: characterSystem(bible, name, state.characters[name].life),
        prompt: replyPrompt({ bible, state, name, tick, place, lines, decision, meant }),
        format: FORMATS.reply,
        effort: 'low',
        maxTokens: 2000,
        timeoutMs: 60_000,
      }),
    narrate: ({ bible, story, ...hour }) =>
      call(client, {
        purpose: 'narrator',
        model: NARRATOR_MODEL,
        system: narratorSystem(bible, story),
        prompt: narratorPrompt(hour),
        format: FORMATS.narration,
        effort: 'medium',
      }),
    writeChronicle: ({ bible, day, ticks, story }) =>
      call(client, {
        purpose: `chronicle of day ${day}`,
        model: NARRATOR_MODEL,
        system: chronicleSystem(bible, story),
        prompt: chroniclePrompt({ day, ticks }),
        format: FORMATS.chronicle,
        effort: 'medium',
      }),
    // Retrofitting summaries for hours told before there were any: cheap, a batch at a time.
    summarize: ({ title, hours }) =>
      call(client, {
        purpose: `summaries of hours ${hours[0].n} to ${hours.at(-1).n}`,
        model: CHARACTER_MODEL,
        system: [SUMMARY_SYSTEM],
        prompt: summaryPrompt({ title, hours }),
        format: FORMATS.summaries,
        effort: 'low',
      }),
    // Same system as the character's hours (so it's read from the cache), their own memories only.
    recallLife: ({ bible, name, day, life, memories, goal }) =>
      call(client, {
        purpose: `life of ${name}, day ${day}`,
        model: CHARACTER_MODEL,
        system: characterSystem(bible, name, life),
        prompt: lifePrompt({ day, life, memories, goal }),
        format: FORMATS.life,
        effort: 'low',
      }),
  };
}
