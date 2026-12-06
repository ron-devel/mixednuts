// Claude calls for the world: writing the bible from a seed, and narrating a tick.
// Every call returns what the flight recorder needs (model, usage, cost, time, request, reply, error).
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { costOf } from './cost.js';
import { BIBLE_SYSTEM, NARRATOR_SYSTEM, bibleText, biblePrompt, tickPrompt } from './narrator.js';

export const NARRATOR_MODEL = 'claude-sonnet-5-5';

const Bible = z.object({
  title: z.string().describe('A short, evocative title for the world'),
  premise: z.string().describe('The situation in one or two sentences'),
  setting: z.string(),
  tone: z.string(),
  places: z.array(z.object({ name: z.string(), description: z.string() })),
  characters: z.array(
    z.object({
      name: z.string(),
      role: z.string(),
      personality: z.string(),
      goal: z.string(),
      secret: z.string(),
    }),
  ),
  gameMasterStyle: z.string().describe('How the narrator should run this world: how gentle or harsh, how often to stir things up'),
});

const Tick = z.object({
  headline: z.string().describe('A few words'),
  prose: z.string().describe('1 to 3 short paragraphs, present tense'),
});

/**
 * One structured call to the narrator model. Refusal fallbacks are on: if the model declines, the API
 * retries on a fallback model it picks, and `response.model` says which model answered.
 */
async function call(apiKey, { purpose, system, prompt, schema, effort }) {
  const request = {
    model: NARRATOR_MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: 'user', content: prompt }],
  };
  const record = { purpose, model: NARRATOR_MODEL, request: { system, prompt, effort } };
  const started = Date.now();
  try {
    const client = new Anthropic({ apiKey });
    const response = await client.beta.messages.parse(request);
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

/** Claude writes the world bible from the seed. */
export const writeBible = (apiKey, seed) =>
  call(apiKey, { purpose: 'bible', system: BIBLE_SYSTEM, prompt: biblePrompt(seed), schema: Bible, effort: 'medium' });

/** Claude narrates one tick. The bible goes in the system prompt, which stays the same tick after tick. */
export const narrateTick = (apiKey, { bible, tick, recent, roll }) =>
  call(apiKey, {
    purpose: 'tick',
    system: `${NARRATOR_SYSTEM}\n\n${bibleText(bible)}`,
    prompt: tickPrompt({ tick, recent, roll }),
    schema: Tick,
    effort: 'medium',
  });
