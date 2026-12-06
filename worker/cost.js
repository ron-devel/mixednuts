// What a Claude call costs, from the usage the API reports. Prices in US dollars per million tokens,
// from Anthropic's pricing page (December 2026). A model not listed is priced as Sonnet, to err high.

export const PRICES = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

/** Dollars for one call: `usage` as the API returns it (input_tokens, output_tokens, cache_*_input_tokens). */
export function costOf(model, usage = {}) {
  const p = PRICES[model] ?? PRICES['claude-sonnet-5-5'];
  const million = 1_000_000;
  return (
    ((usage.input_tokens ?? 0) * p.input +
      (usage.output_tokens ?? 0) * p.output +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite) /
    million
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
