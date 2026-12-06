// What a Claude call costs, from the usage the API reports. Prices in US dollars per million tokens,
// from Anthropic's pricing page (December 2026). A model not listed is priced as Sonnet, to err high.

export const PRICES = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
};
/** Writing to the prompt cache costs more than plain input: 1.25 times for 5 minutes, twice for an hour. */
export const CACHE_WRITE = { '5m': 1.25, '1h': 2 };

/**
 * Dollars for one call: `usage` as the API returns it (input_tokens, output_tokens, cache_read_input_tokens,
 * cache_creation_input_tokens and, split by how long the cache keeps them, cache_creation.ephemeral_*).
 */
export function costOf(model, usage = {}) {
  const p = PRICES[model] ?? PRICES['claude-sonnet-5-5'];
  const split = usage.cache_creation;
  const hour = split?.ephemeral_1h_input_tokens ?? 0;
  const minutes = split ? (split.ephemeral_5m_input_tokens ?? 0) : (usage.cache_creation_input_tokens ?? 0);
  return (
    ((usage.input_tokens ?? 0) * p.input +
      (usage.output_tokens ?? 0) * p.output +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
      minutes * p.input * CACHE_WRITE['5m'] +
      hour * p.input * CACHE_WRITE['1h']) /
    1_000_000
  );
}

/** The day a spend counts towards (UTC, like Anthropic's and Cloudflare's own limits). */
export const dayOf = (date) => date.toISOString().slice(0, 10);

/** Adds a cost to a running daily total, starting again on a new day. */
export function addSpend(spend, usd, now) {
  const day = dayOf(now);
  return { day, usd: (spend?.day === day ? spend.usd : 0) + usd };
}

/** Whether today's spending has reached the budget (a budget of 0 or less means none may be spent). */
export function overBudget(spend, budgetUsd, now) {
  const today = spend?.day === dayOf(now) ? spend.usd : 0;
  return today >= budgetUsd;
}
