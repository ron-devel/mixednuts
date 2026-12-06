// Tests for the parts of a world that don't need Cloudflare: dice, clock, prompts, the placeholder narrator,
// costs and the daily budget, and who counts as an admin.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emailsFrom, issuerOf, whoIs } from './admin.js';
import { addSpend, costOf, overBudget } from './cost.js';
import { bibleText, clockAt, placeholderBible, placeholderTick, tickPrompt } from './narrator.js';
import { hashText, randomFrom } from './rng.js';

test('the same seed gives the same dice, and rolls stay in range', () => {
  const a = randomFrom(hashText('lighthouse'));
  const b = randomFrom(hashText('lighthouse'));
  const rollsA = Array.from({ length: 200 }, () => a.roll(20));
  const rollsB = Array.from({ length: 200 }, () => b.roll(20));
  assert.deepEqual(rollsA, rollsB);
  assert.ok(rollsA.every((r) => r >= 1 && r <= 20));
  assert.equal(new Set(rollsA).size, 20, 'all faces come up in 200 rolls');
});

test('dice carry on from a saved state after a restart', () => {
  const r = randomFrom(42);
  r.roll(20);
  const saved = r.state;
  const expected = r.roll(20);
  assert.equal(randomFrom(saved).roll(20), expected);
});

test('shuffle keeps every item', () => {
  const r = randomFrom(7);
  assert.deepEqual(r.shuffle([1, 2, 3, 4, 5]).sort(), [1, 2, 3, 4, 5]);
});

test('the world clock: one hour per tick, starting at 8 in the morning on day 1', () => {
  assert.equal(clockAt(1).label, 'Day 1, 08:00 (morning)');
  assert.equal(clockAt(17).label, 'Day 2, 00:00 (night)');
  assert.equal(clockAt(26).label, 'Day 2, 09:00 (morning)');
});

test('the placeholder narrator is free and repeatable', () => {
  const bible = placeholderBible('A fishing village the winter the lighthouse went dark');
  assert.equal(bible.characters.length, 4);
  const one = placeholderTick({ bible, seedNumber: 123, tick: 5, roll: 18 });
  const again = placeholderTick({ bible, seedNumber: 123, tick: 5, roll: 18 });
  assert.deepEqual(one, again);
  assert.match(one.prose, /better than anyone expected/);
  assert.ok(one.headline.length > 0);
});

test('placeholder headlines match their stories', () => {
  const bible = placeholderBible('island');
  for (let tick = 1; tick <= 40; tick++) {
    const { headline, prose } = placeholderTick({ bible, seedNumber: 9, tick, roll: 10 });
    const expected = { 'Something picked up': /picks it up/, 'An unsigned letter': /letter/, 'Half a true story': /story/,
      'Words in low voices': /argue/, 'Waiting at the door': /watching the door/, 'An unexpected meeting': /already there/ }[headline];
    assert.ok(expected, `known headline: ${headline}`);
    assert.match(prose, expected);
  }
});

test('the narrator prompt has the bible in the fixed part and the dice in the changing part', () => {
  const bible = placeholderBible('island');
  const fixed = bibleText(bible);
  assert.match(fixed, /## Characters/);
  assert.match(fixed, /Secret:/);
  const first = tickPrompt({ tick: 1, recent: [], roll: 7 });
  assert.match(first, /first hour of the world/);
  assert.match(first, /7 out of 20/);
  const later = tickPrompt({ tick: 3, recent: [{ n: 2, headline: 'Fog', prose: 'Fog rolls in.' }], roll: 12 });
  assert.match(later, /Day 1, 09:00.*Fog/);
});

test('costs follow the price list', () => {
  const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
  assert.equal(costOf('claude-haiku-5-5', usage), 0.6);
  assert.equal(costOf('claude-sonnet-5-5', usage), 12);
  assert.equal(costOf('some-new-model', usage), 12, 'unknown models are priced as Sonnet');
  assert.equal(costOf('claude-sonnet-5-5', { cache_read_input_tokens: 1_000_000 }), 0.1);
});

test('the daily budget counts today only', () => {
  const morning = new Date('2026-12-06T08:00:00Z');
  const night = new Date('2026-12-06T23:00:00Z');
  const tomorrow = new Date('2026-12-07T01:00:00Z');
  let spend = addSpend(null, 0.4, morning);
  spend = addSpend(spend, 0.7, night);
  assert.equal(spend.usd.toFixed(2), '1.10');
  assert.equal(overBudget(spend, 1, night), true);
  assert.equal(overBudget(spend, 1, tomorrow), false);
  assert.equal(addSpend(spend, 0.1, tomorrow).usd, 0.1);
  assert.equal(overBudget(null, 0, morning), true, 'a budget of 0 allows nothing');
});

test('approved emails and the Access issuer are read leniently', () => {
  assert.deepEqual([...emailsFrom(' A@x.org, b@y.org ,,')], ['a@x.org', 'b@y.org']);
  assert.equal(issuerOf('team'), 'https://team.cloudflareaccess.com');
  assert.equal(issuerOf('https://team.cloudflareaccess.com/'), 'https://team.cloudflareaccess.com');
  assert.equal(issuerOf(''), '');
});

const request = (url, token) => new Request(url, { headers: token ? { 'Cf-Access-Jwt-Assertion': token } : {} });
const configured = { ACCESS_TEAM_DOMAIN: 'team', ACCESS_AUD: 'aud', ADMIN_EMAILS: 'boss@example.com' };
const verifyAs = (email) => async () => email;

test('admin needs a valid Access login with an approved email', async () => {
  const site = 'https://mixednuts.example.com/api/world';
  assert.equal((await whoIs(request(site), configured, verifyAs('boss@example.com'))).admin, false, 'no token');
  assert.equal((await whoIs(request(site, 't'), configured, verifyAs('boss@example.com'))).admin, true);
  assert.equal((await whoIs(request(site, 't'), configured, verifyAs('someone@example.com'))).admin, false);
  const failing = async () => {
    throw new Error('bad signature');
  };
  assert.equal((await whoIs(request(site, 't'), configured, failing)).why, 'login not valid');
  assert.equal(
    (await whoIs(request(site, 't'), {}, verifyAs('boss@example.com'))).why,
    'login not configured: ACCESS_TEAM_DOMAIN, ACCESS_AUD, ADMIN_EMAILS not set',
  );
  assert.equal(
    (await whoIs(request(site, 't'), { ...configured, ACCESS_AUD: '' }, verifyAs('boss@example.com'))).why,
    'login not configured: ACCESS_AUD not set',
  );
});

test('the development shortcut works on localhost only', async () => {
  const dev = { DEV_ADMIN_EMAIL: 'dev@localhost' };
  assert.equal((await whoIs(request('http://localhost:8787/api/me'), dev)).admin, true);
  assert.equal((await whoIs(request('https://mixednuts.example.com/api/me'), dev)).admin, false);
});
