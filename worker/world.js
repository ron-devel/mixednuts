// One world: a Durable Object with its own SQLite database. It keeps the bible, the world's state, every tick
// (with what everyone thought and what changed), and a flight recorder of every Claude call; its alarm is the
// clock; watchers get each tick over a WebSocket (with hibernation, so idle watchers cost nothing).
import { DurableObject } from 'cloudflare:workers';
import { claudeMinds } from './claude.js';
import { addSpend, dayOf, overBudget } from './cost.js';
import { firstSentence, placeholderMinds } from './placeholder.js';
import { checkBible, healthOf } from './check.js';
import { RECENT_TICKS, storySoFar } from './prompts.js';
import { randomFrom } from './rng.js';
import { MAX_EDGE, MEMORIES_AFTER_DAY, applyEffects, clockAt, initialState, match, thingDefs } from './rules.js';
import { MOMENTS_PER_DAY, PARALLEL_MINDS, runHour } from './sim.js';
import { changesOf, publicSnapshot, replayHour, salienceOf, snapshotOf, talkOf, voicesOf } from './timeline.js';

/** What an admin can do to a world, as a minor god. Events and whispers wait for the next hour; the rest is at once. */
const INTERVENTIONS = ['event', 'whisper', 'stores', 'countdown', 'thing'];
/** Older hours summarised per call. */
const SUMMARY_BATCH = 15;
import { readPlan } from '../src/sim/plan.js';
import { unzipStream, zipWriter } from '../src/sim/zip.js';
import { scrubEmails } from './scrub.js';
import { DEFAULT_EDIT_MODEL, DEFAULT_IMAGE_MODEL, PARALLEL_PICTURES, failureOf, paint, paintMoment, picturesWanted } from './venice.js';

/** Seconds between painting rounds while pictures are waiting (instead of waiting for the next hour). */
const PAINT_AGAIN_MS = 20_000;

/**
 * Cloudflare's free plan, per day (UTC) unless said: Durable Object requests, duration (GB-seconds at 128 MB
 * a Durable Object) and SQLite storage (in all). From developers.cloudflare.com/durable-objects/platform/pricing.
 */
export const FREE_LIMITS = { requestsPerDay: 100_000, gbSecondsPerDay: 13_000, storageBytes: 5 * 1024 ** 3 };
/** A Durable Object stays awake (and counts duration) about 10 s after its last event before it hibernates. */
const AWAKE_AFTER_S = 10;

/** The world that starts by itself when nobody has seeded one yet (placeholder minds, free). */
export const DEMO_SEED = 'A fishing village the winter the lighthouse went dark';
const DEMO_TICK_MINUTES = 5;

const json = (v) => JSON.stringify(v);
const parse = (s) => (s == null ? null : JSON.parse(s));
/** A tick without what happened inside it (minds and books), for everyone. */
const publicTick = ({ detail, ...tick }) => tick;

/**
 * What a world keeps besides its tables and takes along in a whole-world file. Left behind: what belongs to the
 * site it ran on (today's spending, the Cloudflare meter, the clock's next alarm, a seed being written).
 */
const CARRIED = [
  'seed', 'seedNumber', 'rngState', 'bible', 'state', 'narrator', 'pictures', 'pictureFailures', 'momentQueue', 'momentsByDay',
  'chronicleDue', 'livesDue', 'replay', 'mapTries', 'check', 'tickMinutes', 'createdAt', 'repaintFrom',
];
/** The tables of a world, and how many rows of each go in one file of a whole-world file. */
const TABLES = { ticks: 40, calls: 20, chronicle: 100, interventions: 200, events: 500, pictures: 1 };
const PICTURE_FILE = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' };

/** Hours the health panel looks back over. */
const HEALTH_HOURS = 72;
/** The same sentence, give or take case, spaces and the full stop. */
const sameWords = (a, b) => String(a ?? '').toLowerCase().replace(/[\s.]+/g, ' ').trim() === String(b ?? '').toLowerCase().replace(/[\s.]+/g, ' ').trim();

export class World extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.busy = false;
    // Requests and alarm time since the last save to `usage` (saved at each alarm, not on every request).
    this.meter = { requests: 0, alarms: 0, alarmMs: 0 };
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS ticks (n INTEGER PRIMARY KEY, at TEXT, clock TEXT, roll INTEGER, headline TEXT, prose TEXT);
      CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, tick INTEGER, purpose TEXT,
        model TEXT, ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
        cache_write_tokens INTEGER, cost_usd REAL, stop_reason TEXT, error TEXT, request TEXT, reply TEXT);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, detail TEXT);
      CREATE TABLE IF NOT EXISTS pictures (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, subject TEXT,
        model TEXT, prompt TEXT, mime TEXT, bytes BLOB);
      CREATE TABLE IF NOT EXISTS chronicle (day INTEGER PRIMARY KEY, at TEXT, title TEXT, text TEXT);
      CREATE TABLE IF NOT EXISTS interventions (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, by TEXT, kind TEXT,
        target TEXT, amount INTEGER, text TEXT, status TEXT, tick INTEGER);
    `);
    // Columns added since a world was first made: added in place, so a running world carries on.
    this.addColumn('ticks', 'detail', 'TEXT'); // step 2: what happened inside each hour
    this.addColumn('pictures', 'tick', 'INTEGER'); // moments: the hour a picture belongs to
    this.addColumn('chronicle', 'memo', 'TEXT'); // memory: the narrator's private notes on each day
    this.addColumn('ticks', 'snapshot', 'TEXT'); // timeline: the world after each hour
    this.addColumn('ticks', 'salience', 'REAL'); // timeline: how much the hour mattered
    this.addColumn('ticks', 'summary', 'TEXT'); // one or two sentences per hour (older hours: retrofitted)
  }

  /**
   * Gives hours from before the timeline existed their snapshot and salience, by replaying them from the
   * bible's starting state, `limit` hours at a time (the replay's state is kept in between). Gives how many.
   */
  backfillTimeline(limit = 100) {
    const missing = this.sql.exec('SELECT n, detail FROM ticks WHERE snapshot IS NULL OR salience IS NULL ORDER BY n LIMIT ?', limit).toArray();
    const bible = this.get('bible');
    if (!missing.length || !bible) return 0;
    let replay = this.get('replay');
    if (replay?.n !== missing[0].n - 1) replay = missing[0].n === 1 ? { n: 0, state: initialState(bible) } : null;
    let done = 0;
    for (const row of missing) {
      const detail = parse(row.detail);
      let snapshot = null;
      if (replay && detail && row.n === replay.n + 1) {
        replayHour(replay.state, bible, row.n, detail);
        replay.n = row.n;
        snapshot = json(snapshotOf(replay.state, bible));
      } else {
        replay = null; // a gap (an hour without its workings): later hours get their salience, not a snapshot
        snapshot = 'null';
      }
      this.sql.exec('UPDATE ticks SET snapshot = COALESCE(snapshot, ?), salience = ? WHERE n = ?', snapshot, salienceOf(detail), row.n);
      done++;
    }
    // Reached the present, or the hours that kept their own snapshot: check the replay arrives where the world
    // really was (the next hour played on it should give that hour's snapshot).
    if (replay) {
      const next = this.sql.exec('SELECT n, detail, snapshot FROM ticks WHERE n = ?', replay.n + 1).toArray()[0];
      const people = (s) => json(Object.entries(s.characters).map(([k, c]) => [k, c.location, c.status, c.feelings]));
      let real = null;
      let replayed = null;
      if (!next) [real, replayed] = [snapshotOf(this.get('state'), bible), snapshotOf(replay.state, bible)];
      else if (next.snapshot && next.snapshot !== 'null') {
        real = parse(next.snapshot);
        replayed = snapshotOf(replayHour(structuredClone(replay.state), bible, next.n, parse(next.detail)), bible);
      }
      if (real) {
        this.event('timeline', people(real) === people(replayed) ? `history rebuilt up to hour ${replay.n}` : `history rebuilt up to hour ${replay.n}, but it differs from the real world there`);
        replay = null;
      }
    }
    this.set('replay', replay);
    return done;
  }

  /** What the gods did in each hour: { tick: [{ kind, target, amount, text }] }; whispers only for admins. */
  godsByTick({ admin = false, after = 0 } = {}) {
    const byTick = {};
    for (const g of this.sql.exec("SELECT tick, kind, target, amount, text FROM interventions WHERE status = 'done' AND tick > ? ORDER BY id", after).toArray()) {
      if (g.kind === 'whisper' && !admin) continue;
      (byTick[g.tick] ??= []).push({ kind: g.kind, target: g.target, amount: g.amount, text: g.text });
    }
    return byTick;
  }

  /** The timeline: every hour after `after`, with its salience and the world's snapshot (feelings for admins). */
  timeline({ admin = false, after = 0 } = {}) {
    this.count();
    // Hours from before the timeline are rebuilt on the first look (a few hundred take milliseconds).
    for (let i = 0; i < 10 && this.backfillTimeline(100) > 0; i++);
    const moments = this.pictureIndex().moment;
    const gods = this.godsByTick({ admin, after: Number(after) || 0 });
    return this.sql
      .exec('SELECT n, clock, headline, summary, salience, snapshot, detail FROM ticks WHERE n > ? ORDER BY n', Number(after) || 0)
      .toArray()
      .map((t) => {
        const snapshot = parse(t.snapshot);
        return {
          n: t.n,
          clock: t.clock,
          headline: t.headline,
          summary: t.summary ?? '',
          salience: t.salience ?? 0,
          moment: moments[t.n] ?? null,
          snapshot: admin ? snapshot : publicSnapshot(snapshot),
          voices: voicesOf(parse(t.detail), { admin }),
          talk: talkOf(parse(t.detail), { admin }),
          changes: changesOf(parse(t.detail), { admin }),
          gods: gods[t.n] ?? [],
        };
      });
  }

  /** One hour as told (and its workings, for admins). */
  hour(n, { admin = false } = {}) {
    this.count();
    const t = this.sql.exec('SELECT n, at, clock, roll, headline, summary, prose, detail FROM ticks WHERE n = ?', Number(n)).toArray()[0];
    if (!t) return null;
    const { detail, ...rest } = t;
    return admin ? { ...rest, detail: parse(detail) } : rest;
  }

  /** Counts a request to this Durable Object, for the resources meter. */
  count() {
    this.meter.requests++;
  }

  /** Adds the counted requests and alarm time to today's totals (kept in `usage`). */
  saveMeter() {
    const day = dayOf(new Date());
    const before = this.get('usage');
    const usage = before?.day === day ? before : { day, requests: 0, alarms: 0, alarmMs: 0 };
    for (const k of Object.keys(this.meter)) usage[k] = (usage[k] ?? 0) + this.meter[k];
    this.meter = { requests: 0, alarms: 0, alarmMs: 0 };
    this.set('usage', usage);
    return usage;
  }

  /**
   * A feeling for what this world uses of Cloudflare's free plan today: requests and alarm time counted here
   * (at least: counts not yet saved are lost when the object is evicted), duration estimated from them, and
   * storage measured. Cloudflare's dashboard has the exact numbers.
   */
  resources() {
    const usage = this.saveMeter();
    const pictures = this.sql.exec('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(bytes)), 0) AS bytes FROM pictures').one();
    const awakeS = usage.alarmMs / 1000 + (usage.alarms + usage.requests) * AWAKE_AFTER_S;
    return {
      day: usage.day,
      requests: Math.round(usage.requests + usage.alarms),
      alarms: usage.alarms,
      alarmSeconds: Math.round(usage.alarmMs / 1000),
      gbSecondsEstimate: Math.round(awakeS * 0.125),
      databaseBytes: this.sql.databaseSize,
      pictures: pictures.n,
      pictureBytes: pictures.bytes,
      limits: FREE_LIMITS,
    };
  }

  addColumn(table, column, type) {
    if (!this.sql.exec(`PRAGMA table_info(${table})`).toArray().some((c) => c.name === column)) {
      this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  /** The minds that play this world: Claude, or the free placeholder. */
  minds() {
    if (this.get('narrator') !== 'claude') return placeholderMinds();
    return claudeMinds({ apiKey: this.env.ANTHROPIC_API_KEY, baseURL: this.env.ANTHROPIC_BASE_URL || undefined });
  }

  // Small helpers over the tables.
  get(key) {
    const rows = this.sql.exec('SELECT value FROM meta WHERE key = ?', key).toArray();
    return rows.length ? parse(rows[0].value) : null;
  }
  set(key, value) {
    this.sql.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, json(value));
  }
  event(kind, detail = '') {
    this.sql.exec('INSERT INTO events (at, kind, detail) VALUES (?, ?, ?)', new Date().toISOString(), kind, String(detail));
  }
  lastTick() {
    return this.sql.exec('SELECT COALESCE(MAX(n), 0) AS n FROM ticks').one().n;
  }
  /** The last hours, oldest first, with what the narrator rereads of them. */
  recentTicks(limit) {
    return this.sql.exec('SELECT n, clock, headline, summary, prose, salience FROM ticks ORDER BY n DESC LIMIT ?', limit).toArray().reverse();
  }
  budgetUsd() {
    const b = Number(this.env.DAILY_BUDGET_USD);
    return Number.isFinite(b) ? b : 1;
  }
  /** Keeps a call in the flight recorder and adds its cost to today's spend (`spendKey`: Claude's or pictures'). */
  recordCall(record, tick, spendKey = 'spend') {
    const u = record.usage ?? {};
    this.sql.exec(
      `INSERT INTO calls (at, tick, purpose, model, ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        cost_usd, stop_reason, error, request, reply) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      new Date().toISOString(), tick, record.purpose, record.model, record.ms ?? null,
      u.input_tokens ?? 0, u.output_tokens ?? 0, u.cache_read_input_tokens ?? 0, u.cache_creation_input_tokens ?? 0,
      record.costUsd ?? 0, record.stopReason ?? null, record.error ?? null, json(record.request), json(record.reply ?? null),
    );
    if (record.costUsd) this.set(spendKey, addSpend(this.get(spendKey), record.costUsd, new Date()));
  }
  broadcast(message) {
    const text = json(message);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // A watcher that went away; the runtime closes it.
      }
    }
  }

  /** Whether a Claude call may be made now: a key is set and today's budget isn't spent. Gives the reason if not. */
  claudeBlocked() {
    if (!this.env.ANTHROPIC_API_KEY) return 'no Claude API key is set';
    if (overBudget(this.get('spend'), this.budgetUsd(), new Date())) return `today's budget ($${this.budgetUsd()}) is spent`;
    return '';
  }

  pictureBudgetUsd() {
    const b = Number(this.env.DAILY_PICTURE_BUDGET_USD);
    return Number.isFinite(b) ? b : 0.5;
  }

  /** Whether pictures may be painted now. Gives the reason if not. */
  picturesBlocked() {
    if (!this.env.VENICE_API_KEY) return 'no Venice API key is set';
    if (overBudget(this.get('pictureSpend'), this.pictureBudgetUsd(), new Date())) return `today's picture budget ($${this.pictureBudgetUsd()}) is spent`;
    return '';
  }

  /**
   * Pictures Venice declined: { 'portrait:Pip': 'why' }. Kept until an admin presses Paint. (Worlds from before
   * this kept a count of failures instead: two or more counts as declined.)
   */
  picturesDeclined() {
    const declined = {};
    for (const [key, f] of Object.entries(this.get('pictureFailures') ?? {})) {
      if (typeof f === 'number' ? f >= 2 : f?.declined) declined[key] = typeof f === 'number' ? 'failed twice' : f.why;
    }
    return declined;
  }

  /** Pictures the world wants and doesn't have yet, leaving out the ones Venice declined. */
  picturesMissing() {
    const bible = this.get('bible');
    if (!bible) return [];
    // After "Repaint", only pictures painted since then count: the older ones stay shown until replaced.
    const have = new Set(
      this.sql.exec('SELECT kind, subject FROM pictures WHERE id > ?', Number(this.get('repaintFrom') ?? 0)).toArray().map((p) => `${p.kind}:${p.subject}`),
    );
    const declined = this.picturesDeclined();
    return picturesWanted(bible).filter((w) => !have.has(`${w.kind}:${w.subject}`) && !declined[`${w.kind}:${w.subject}`]);
  }

  /** Whether pictures are waiting to be painted (and may be, now). */
  picturesWaiting() {
    if (!this.get('pictures') || this.picturesBlocked()) return false;
    return this.picturesMissing().length > 0 || (this.get('momentQueue') ?? []).length > 0;
  }

  venice() {
    return {
      apiKey: this.env.VENICE_API_KEY,
      baseURL: this.env.VENICE_BASE_URL || undefined,
      model: this.env.VENICE_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
      editModel: this.env.VENICE_EDIT_MODEL || DEFAULT_EDIT_MODEL,
    };
  }

  /**
   * Paints what's waiting, if this world has pictures on: portraits and places first (moments are drawn from
   * them), then the moments the narrator chose. Gives how many were painted.
   */
  async paintSome({ retryFailed = false } = {}) {
    this.paintProgress = 0;
    if (!this.get('pictures') || this.painting) return 0;
    if (retryFailed) this.set('pictureFailures', {});
    const missing = this.picturesMissing().slice(0, PARALLEL_PICTURES);
    if (!missing.length) return this.paintMoments();
    const blocked = this.picturesBlocked();
    if (blocked) {
      this.event('pictures', `not painted: ${blocked}`);
      return 0;
    }
    this.painting = true;
    try {
      const bible = this.get('bible');
      const venice = this.venice();
      const results = await Promise.all(missing.map((want) => paint(venice, bible, want)));
      // The world may have been replaced while the pictures were being painted.
      if (this.get('bible')?.title !== bible.title) return 0;
      const failures = this.get('pictureFailures') ?? {};
      let painted = 0;
      let declined = 0;
      for (const [i, { record, picture }] of results.entries()) {
        this.recordCall(record, this.lastTick(), 'pictureSpend');
        const key = `${missing[i].kind}:${missing[i].subject}`;
        if (!picture) {
          // A declined subject isn't asked for again; anything else is tried again in a later round.
          const failure = failureOf(record);
          if (failure === 'declined') {
            failures[key] = { declined: true, why: record.error };
            declined++;
            this.event('pictures', `Venice declined the ${missing[i].kind} of ${missing[i].subject}: ${record.error}`);
          } else this.event('pictures', `${missing[i].kind} of ${missing[i].subject} not painted (${failure}, will try again): ${record.error}`);
          continue;
        }
        this.sql.exec(
          'INSERT INTO pictures (at, kind, subject, model, prompt, mime, bytes) VALUES (?, ?, ?, ?, ?, ?, ?)',
          new Date().toISOString(), picture.kind, picture.subject, picture.model, picture.prompt, picture.mime, picture.bytes,
        );
        painted++;
      }
      this.set('pictureFailures', failures);
      if (painted) this.broadcast({ type: 'pictures' });
      this.paintProgress = painted + declined;
      return painted;
    } finally {
      this.painting = false;
    }
  }

  /** One picture's bytes, for the Worker to serve. */
  picture(id) {
    this.count();
    const rows = this.sql.exec('SELECT mime, bytes FROM pictures WHERE id = ?', Number(id)).toArray();
    return rows.length ? { mime: rows[0].mime, bytes: new Uint8Array(rows[0].bytes) } : null;
  }

  /** Which picture shows what: { portrait: { name: id }, place: { name: id } }, the latest of each. */
  pictureIndex() {
    const index = { portrait: {}, place: {}, moment: {} };
    for (const p of this.sql.exec('SELECT id, kind, subject, tick FROM pictures ORDER BY id').toArray()) {
      if (p.kind === 'moment') index.moment[p.tick] = p.id;
      else (index[p.kind] ??= {})[p.subject] = p.id;
    }
    return index;
  }

  /** Paints the moments waiting in the queue, a few at a time, from the pictures of their place and people. */
  async paintMoments() {
    const queue = this.get('momentQueue') ?? [];
    if (!queue.length) return 0;
    const blocked = this.picturesBlocked();
    if (blocked) {
      this.event('pictures', `moments not painted: ${blocked}`);
      return 0;
    }
    this.painting = true;
    try {
      const bible = this.get('bible');
      const venice = this.venice();
      const batch = queue.slice(0, PARALLEL_PICTURES);
      const results = await Promise.all(batch.map((m) => paintMoment(venice, bible, m, this.referencesFor(m), `hour ${m.tick}`)));
      if (this.get('bible')?.title !== bible.title) return 0;
      let painted = 0;
      let declined = 0;
      const retry = [];
      for (const [i, { record, picture }] of results.entries()) {
        const m = batch[i];
        this.recordCall(record, m.tick, 'pictureSpend');
        if (picture) {
          this.sql.exec(
            'INSERT INTO pictures (at, kind, subject, tick, model, prompt, mime, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            new Date().toISOString(), 'moment', picture.subject, m.tick, picture.model, picture.prompt, picture.mime, picture.bytes,
          );
          painted++;
        } else if (failureOf(record) === 'declined') {
          declined++;
          this.event('pictures', `Venice declined the moment of hour ${m.tick}: ${record.error}`);
        } else retry.push(m);
      }
      // The queue may have grown while painting: keep what came in, then the ones to try once more.
      const latest = this.get('momentQueue') ?? [];
      this.set('momentQueue', [...latest.filter((m) => !batch.some((b) => b.tick === m.tick)), ...retry]);
      if (painted) this.broadcast({ type: 'pictures' });
      this.paintProgress = painted + declined;
      return painted;
    } finally {
      this.painting = false;
    }
  }

  /** The reference pictures for a moment: its place, then the portraits of the people in it, as far as painted. */
  referencesFor(moment) {
    const find = (kind, subject) => this.sql.exec('SELECT mime, bytes FROM pictures WHERE kind = ? AND subject = ? ORDER BY id DESC LIMIT 1', kind, subject).toArray()[0];
    const refs = [];
    const place = moment.place && find('place', moment.place);
    if (place) refs.push({ label: `the place: ${moment.place}`, mime: place.mime, bytes: new Uint8Array(place.bytes) });
    for (const name of moment.people) {
      const portrait = find('portrait', name);
      if (portrait) refs.push({ label: `portrait of ${name}`, mime: portrait.mime, bytes: new Uint8Array(portrait.bytes) });
    }
    return refs;
  }

  /** Pictures a world day may still have: none without pictures on, else MOMENTS_PER_DAY minus those taken. */
  momentsLeft(tick) {
    if (!this.get('pictures')) return 0;
    const day = clockAt(tick).day;
    return Math.max(0, MOMENTS_PER_DAY - ((this.get('momentsByDay') ?? {})[day] ?? 0));
  }

  /** The story so far, for the narrator: the chronicle, oldest day first. */
  storySoFar() {
    return storySoFar(this.sql.exec('SELECT day, title, text, memo FROM chronicle ORDER BY day').toArray());
  }

  /** When a world day has ended, the narrator writes it up for the chronicle (tried twice at most). */
  async writeChronicle() {
    const due = this.get('chronicleDue');
    if (!due || this.busy) return;
    const minds = this.minds();
    if (minds.kind === 'claude' && this.claudeBlocked()) return;
    const ticks = this.sql.exec('SELECT clock, headline, prose FROM ticks WHERE clock LIKE ? ORDER BY n', `Day ${due.day},%`).toArray()
      .filter((t) => t.headline !== 'The night passes');
    if (!ticks.length) {
      this.set('chronicleDue', null);
      return;
    }
    this.busy = true;
    try {
      const story = storySoFar(this.sql.exec('SELECT day, title, text, memo FROM chronicle WHERE day < ? ORDER BY day', due.day).toArray());
      const { record, result } = await minds.writeChronicle({ bible: this.get('bible'), day: due.day, ticks, story });
      if (minds.kind === 'claude') this.recordCall(record, this.lastTick());
      if (result) {
        this.sql.exec(
          `INSERT INTO chronicle (day, at, title, text, memo) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(day) DO UPDATE SET at = excluded.at, title = excluded.title, text = excluded.text, memo = excluded.memo`,
          due.day, new Date().toISOString(), String(result.title).slice(0, 200), String(result.text), String(result.memo ?? ''),
        );
        this.set('chronicleDue', null);
        this.broadcast({ type: 'chronicle', day: due.day });
      } else if ((due.tries ?? 0) >= 1) {
        this.set('chronicleDue', null);
        this.event('error', `no chronicle for day ${due.day}: ${record.error}`);
      } else this.set('chronicleDue', { ...due, tries: 1 });
    } finally {
      this.busy = false;
    }
  }

  /**
   * When a world day has ended, each character folds the day's memories into their life so far (Haiku, from
   * their own memories only), and keeps only the last few memories word for word. A character whose call fails
   * is tried once more; then their memories simply wait for the next day.
   */
  /**
   * A world without a map it can use gets one drawn (worlds from before maps, or a bible whose map can't be
   * read): one small call to the bible's author, and once more with the reader's complaints if the first drawing
   * has any. Tried on two alarms at most; `force` (an admin asking) draws a new one whatever is there.
   */
  async ensureMap({ force = false } = {}) {
    const bible = this.get('bible');
    if (this.busy || !bible) return null;
    const names = bible.places.map((p) => p.name);
    if (!force && readPlan(bible.map, names).ok) return bible.map;
    const tries = this.get('mapTries') ?? 0;
    if (!force && tries >= 2) return null;
    const minds = this.minds();
    if (minds.kind === 'claude') {
      const blocked = this.claudeBlocked();
      if (blocked && force) throw new Error(`No map drawn: ${blocked}.`);
      if (blocked) return null;
    }
    if (!force) this.set('mapTries', tries + 1);
    let best = null;
    let problems = [];
    let previous = '';
    for (let round = 0; round < 2; round++) {
      const { record, result } = await minds.drawMap({ bible, problems, previous });
      if (minds.kind === 'claude') this.recordCall(record, this.lastTick());
      if (!result) {
        this.event('error', `map not drawn: ${record.error ?? 'no answer'}`);
        break;
      }
      const plan = readPlan(result.map, names);
      if (plan.ok && (!best || !plan.problems.length)) best = { map: String(result.map), plan };
      if (!plan.problems.length) break;
      ({ problems } = plan);
      previous = String(result.map);
    }
    // The world may have been replaced while the map was being drawn.
    if (this.get('bible')?.title !== bible.title) return null;
    if (!best) {
      this.event('error', `no usable map: ${problems.join(' ') || 'nothing drawn'}`);
      if (force) throw new Error(`No usable map came back: ${problems.join(' ') || 'nothing drawn'}`);
      return null;
    }
    this.set('bible', { ...bible, map: best.map });
    this.event('map', `drawn, ${best.plan.cols} by ${best.plan.rows}${best.plan.problems.length ? ` (${best.plan.problems.join(' ')})` : ''}`);
    this.broadcast({ type: 'world' });
    return best.map;
  }

  /** Draws the map again (by hand). */
  async drawMapNow() {
    this.count();
    const map = await this.ensureMap({ force: true });
    if (!map) throw new Error('The world is busy; try again in a moment.');
    return { map, status: this.status() };
  }

  /**
   * Hours told before the narrator wrote summaries get one, a batch at a time (Haiku, a fraction of a cent):
   * nights need no call. An hour the summariser skips gets the first sentence of its prose instead.
   */
  async summarizeHours({ batches = 3 } = {}) {
    if (this.busy || !this.get('bible')) return;
    const missing = this.sql
      .exec('SELECT n, clock, headline, prose FROM ticks WHERE summary IS NULL ORDER BY n LIMIT ?', SUMMARY_BATCH * batches)
      .toArray();
    if (!missing.length) return;
    const nights = missing.filter((t) => t.headline === 'The night passes');
    for (const t of nights) this.sql.exec("UPDATE ticks SET summary = 'Everyone sleeps.' WHERE n = ?", t.n);
    const told = missing.filter((t) => t.headline !== 'The night passes');
    const minds = this.minds();
    if (!told.length || (minds.kind === 'claude' && this.claudeBlocked())) return;
    const groups = [];
    for (let i = 0; i < told.length; i += SUMMARY_BATCH) groups.push(told.slice(i, i + SUMMARY_BATCH));
    const results = await Promise.all(groups.map((hours) => minds.summarize({ title: this.get('bible').title, hours })));
    let done = 0;
    results.forEach(({ record, result }, i) => {
      if (minds.kind === 'claude') this.recordCall(record, this.lastTick());
      if (!result) return this.event('error', `summaries not written: ${record.error ?? 'no answer'}`);
      const byN = new Map((result.summaries ?? []).map((s) => [Number(s.n), String(s.summary ?? '').trim()]));
      for (const t of groups[i]) {
        this.sql.exec('UPDATE ticks SET summary = ? WHERE n = ?', (byN.get(t.n) || firstSentence(t.prose)).slice(0, 400), t.n);
        done++;
      }
    });
    if (done) this.event('summaries', `${done} older hours summarised`);
  }

  async writeLives() {
    const due = this.get('livesDue');
    if (!due || this.busy) return;
    const minds = this.minds();
    if (minds.kind === 'claude' && this.claudeBlocked()) return;
    const bible = this.get('bible');
    const state = this.get('state');
    const tries = due.tries ?? {};
    // The dead keep their last life; everyone else with a day to look back on writes theirs.
    const waiting = (done) => Object.keys(state.characters).filter((n) => !done.includes(n) && state.characters[n].status !== 'dead' && state.characters[n].memories.length > 0 && (tries[n] ?? 0) < 2);
    const names = waiting(due.done ?? []);
    if (!names.length) {
      this.set('livesDue', null);
      return;
    }
    this.busy = true;
    try {
      const done = [...(due.done ?? [])];
      for (let i = 0; i < names.length; i += PARALLEL_MINDS) {
        await Promise.all(
          names.slice(i, i + PARALLEL_MINDS).map(async (name) => {
            const c = state.characters[name];
            const { record, result } = await minds.recallLife({ bible, name, day: due.day, life: c.life ?? '', memories: c.memories, goal: c.goals.long });
            if (minds.kind === 'claude') this.recordCall(record, this.lastTick());
            if (result?.life) {
              c.life = String(result.life).slice(0, 3000);
              c.memories = c.memories.slice(-MEMORIES_AFTER_DAY);
              // Looking back, they also say what they want now: a goal reached or given up is replaced.
              const goal = String(result.goal ?? '').trim().slice(0, 300);
              if (goal && !sameWords(goal, c.goals.long)) {
                this.event('goal', `${name}, after day ${due.day}: "${goal}" (was: "${c.goals.long}")`);
                c.goals.long = goal;
              }
              const tomorrow = String(result.tomorrow ?? '').trim().slice(0, 300);
              if (tomorrow) c.goals.today = tomorrow;
              done.push(name);
            } else tries[name] = (tries[name] ?? 0) + 1;
          }),
        );
      }
      // Nothing else changes the state meanwhile: ticks wait while the world is busy.
      this.set('state', state);
      const left = waiting(done);
      this.set('livesDue', left.length ? { ...due, done, tries } : null);
    } finally {
      this.busy = false;
    }
  }

  // The clock.
  schedule(delayMs) {
    if (this.get('pendingSeed')) {
      this.ctx.storage.setAlarm(Date.now() + 1_000);
      return;
    }
    if (this.get('status') !== 'running') {
      this.ctx.storage.deleteAlarm();
      this.set('nextTickAt', null);
      return;
    }
    const at = Date.now() + (delayMs ?? this.get('tickMinutes') * 60_000);
    this.ctx.storage.setAlarm(at);
    this.set('nextTickAt', new Date(at).toISOString());
  }

  async alarm() {
    const started = Date.now();
    this.meter.alarms++;
    this.ringing = true;
    try {
      await this.ring();
    } finally {
      this.ringing = false;
      this.meter.alarmMs += Date.now() - started;
      this.saveMeter();
    }
  }

  async ring() {
    const pending = this.get('pendingSeed');
    if (pending) {
      // A new world is waiting for its bible (Opus can take minutes; an alarm may run for 15).
      this.set('pendingSeed', null);
      try {
        await this.makeWorld(pending);
      } catch (error) {
        this.set('seedError', String(error?.message ?? error));
        this.event('error', `world not made: ${error?.message ?? error}`);
        this.schedule();
      }
      this.broadcast({ type: 'world' });
      return;
    }
    // The alarm also wakes the world between hours to paint; an hour runs only when it's due.
    const nextTickAt = this.get('nextTickAt');
    const due = !nextTickAt || Date.now() >= Date.parse(nextTickAt) - 2_000;
    try {
      if (this.get('status') === 'running' && due) await this.runTick('clock');
      await this.paintSome();
      await this.writeChronicle();
      await this.writeLives();
      await this.summarizeHours();
      await this.ensureMap();
      this.backfillTimeline();
    } catch (error) {
      this.event('error', `tick failed: ${error?.message ?? error}`);
    } finally {
      // Always set the next alarm ourselves: the runtime retries a failed alarm only 6 times.
      if (due || this.get('status') !== 'running') this.schedule();
      else this.ctx.storage.setAlarm(Date.parse(nextTickAt));
      // Pictures still waiting, and this round got somewhere: another round soon, not at the next hour.
      const next = this.get('nextTickAt');
      if (next && this.paintProgress > 0 && this.picturesWaiting() && Date.parse(next) > Date.now() + PAINT_AGAIN_MS) {
        this.ctx.storage.setAlarm(Date.now() + PAINT_AGAIN_MS);
      }
      this.broadcast({ type: 'status', status: this.status() });
    }
  }

  /** One hour: every awake mind decides, the narrator tells what happens, the rules keep the books. */
  async runTick(cause) {
    if (this.busy) return null;
    const bible = this.get('bible');
    const state = this.get('state');
    if (!bible || !state) return null;
    this.busy = true;
    try {
      const minds = this.minds();
      if (minds.kind === 'claude') {
        const blocked = this.claudeBlocked();
        if (blocked) {
          this.set('status', 'paused');
          this.event('paused', `The world paused itself: ${blocked}.`);
          return null;
        }
      }
      const n = this.lastTick() + 1;
      // What the gods sent: every waiting event, and whispers to whoever is awake to hear them.
      const waiting = this.sql.exec("SELECT id, kind, target, text FROM interventions WHERE status = 'waiting' ORDER BY id").toArray();
      const events = waiting.filter((w) => w.kind === 'event');
      const whispers = {};
      for (const w of waiting.filter((x) => x.kind === 'whisper' && state.characters[x.target]?.status === 'awake')) {
        whispers[w.target] = whispers[w.target] ? `${whispers[w.target]} ${w.text}` : w.text;
      }
      const random = randomFrom(this.get('rngState'));
      const hour = await runHour({
        minds,
        bible,
        state,
        tick: n,
        recent: this.recentTicks(RECENT_TICKS),
        random,
        momentsLeft: this.momentsLeft(n),
        story: this.storySoFar(),
        events: events.map((e) => e.text),
        whispers,
      });
      this.set('rngState', random.state);
      // The placeholder's calls cost nothing and would only fill the recorder.
      if (minds.kind === 'claude') for (const record of hour.records) this.recordCall(record, n);
      if (hour.error) {
        this.event('error', `hour ${n} not told: ${hour.error}`);
        return null;
      }

      const tick = { ...hour.tick, at: new Date().toISOString() };
      this.sql.exec(
        'INSERT INTO ticks (n, at, clock, roll, headline, summary, prose, detail, snapshot, salience) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        tick.n, tick.at, tick.clock, tick.roll, tick.headline, tick.summary || null, tick.prose, json(tick.detail), json(snapshotOf(hour.state, bible)), salienceOf(tick.detail),
      );
      this.set('state', hour.state);
      // Delivered: the events, and the whispers of those who thought this hour (the others wait).
      const heard = tick.detail.gods?.whispers ?? {};
      for (const w of waiting) {
        if (w.kind === 'event' || (w.kind === 'whisper' && heard[w.target])) {
          this.sql.exec("UPDATE interventions SET status = 'done', tick = ? WHERE id = ?", n, w.id);
        }
      }
      const moment = tick.detail.moment;
      if (moment) {
        const day = clockAt(n).day;
        const byDay = this.get('momentsByDay') ?? {};
        this.set('momentsByDay', { [day]: (byDay[day] ?? 0) + 1 });
        this.set('momentQueue', [...(this.get('momentQueue') ?? []), { tick: n, ...moment }]);
      }
      // The last hour of a world day: the narrator writes the day up next, and everyone folds it into their life.
      if (clockAt(n + 1).day > clockAt(n).day) {
        this.set('chronicleDue', { day: clockAt(n).day });
        this.set('livesDue', { day: clockAt(n).day });
      }
      if (cause !== 'clock') this.event('tick', `tick ${n} run by hand`);
      // Watchers get the public part; admins reload the full view when a tick arrives.
      this.broadcast({ type: 'tick', tick: publicTick(tick) });
      return tick;
    } finally {
      this.busy = false;
    }
  }

  // What the Worker calls (RPC).

  /**
   * The world as watchers see it: what anyone could see from outside (where people are, how they look, what
   * they carry). Minds, secrets, feelings and goals only for `admin`. Starts the demo world if there is none,
   * or if the world was made before step 2.
   */
  async view({ admin = false, ticks = 30 } = {}) {
    this.count();
    if (!this.get('bible') && this.get('pendingSeed')) {
      // The very first world is still being written.
      return { bible: null, state: null, status: this.status(), ticks: [], pictures: {}, chronicle: [] };
    }
    if (!this.get('bible') || !this.get('state')) {
      await this.start({ seed: DEMO_SEED, narrator: 'placeholder', tickMinutes: DEMO_TICK_MINUTES, by: 'demo' });
    }
    const bible = this.get('bible');
    const state = this.get('state');
    const recent = this.sql.exec('SELECT * FROM ticks ORDER BY n DESC LIMIT ?', ticks).toArray();
    if (!admin) {
      const hiddenKinds = new Set((bible.conditions ?? []).filter((c) => c.hidden).map((c) => c.name));
      const hiddenThings = new Set((bible.things ?? []).filter((t) => t.hidden).map((t) => String(t.name ?? '').trim()));
      const view = {
        // Who starts with which condition stays out (some are hidden); the kinds of condition are common knowledge.
        bible: {
          ...bible,
          characters: bible.characters.map(({ secret, goal, drives, conditions, ...rest }) => rest),
          // Things in plain sight, without who started with them; those the bible hides are left out altogether.
          things: (bible.things ?? []).filter((t) => !t.hidden).map(({ heldBy, place, ...rest }) => rest),
          gameMasterStyle: undefined,
          bonds: undefined,
        },
        state: {
          needs: state.needs,
          things: Object.fromEntries(Object.entries(state.things ?? {}).filter(([name]) => !hiddenThings.has(name))),
          stock: state.stock,
          countdowns: state.countdowns,
          meters: (state.meters ?? []).map(({ name, value }) => ({ name, value })),
          characters: Object.fromEntries(
            Object.entries(state.characters).map(([name, c]) => [
              name,
              { status: c.status, location: c.location, mood: c.mood, needs: c.needs, holdings: c.holdings, conditions: Object.keys(c.conditions ?? {}).filter((k) => !hiddenKinds.has(k)) },
            ]),
          ),
        },
        status: this.status(),
        ticks: recent.map(publicTick),
        pictures: this.pictureIndex(),
        chronicle: this.chronicle(),
      };
      return view;
    }
    const view = {
      bible,
      state,
      status: this.status(),
      ticks: recent.map((t) => ({ ...t, detail: parse(t.detail) })),
      pictures: this.pictureIndex(),
      chronicle: this.chronicle({ admin: true }),
      resources: this.resources(),
      interventions: this.interventions(),
    };
    if (admin) {
      view.recentCalls = this.sql
        .exec('SELECT id, at, tick, purpose, model, ms, input_tokens, output_tokens, cost_usd, error FROM calls ORDER BY id DESC LIMIT 10')
        .toArray();
      view.recentEvents = this.sql.exec('SELECT * FROM events ORDER BY id DESC LIMIT 10').toArray();
    }
    return view;
  }

  /**
   * How the world is doing, for admins: its last hours looked over (refusals, standstill, feelings, danger),
   * what it has cost by kind of call, and the bible checked against the rules (as at seeding, and now).
   */
  health({ hours = HEALTH_HOURS } = {}) {
    this.count();
    const bible = this.get('bible');
    const state = this.get('state');
    if (!bible || !state) return null;
    const ticks = this.sql
      .exec('SELECT n, summary, salience, detail FROM ticks ORDER BY n DESC LIMIT ?', hours)
      .toArray()
      .reverse()
      .map((t) => ({ ...t, detail: parse(t.detail) ?? {} }));
    const calls = this.sql.exec('SELECT purpose, COUNT(*) AS n, SUM(cost_usd) AS usd FROM calls GROUP BY purpose').toArray();
    const { fix, notes, dry } = checkBible(bible);
    return { ...healthOf({ bible, state, ticks, calls, hoursTotal: this.lastTick() }), check: { fix, notes, dry, atSeeding: this.get('check') ?? null } };
  }

  /** The chronicle, newest day first; the narrator's private notes only for admins. */
  chronicle({ admin = false, limit = 14 } = {}) {
    return this.sql.exec(`SELECT day, title, text${admin ? ', memo' : ''} FROM chronicle ORDER BY day DESC LIMIT ?`, limit).toArray();
  }

  status() {
    const spend = this.get('spend');
    const pictureSpend = this.get('pictureSpend');
    return {
      seed: this.get('seed'),
      narrator: this.get('narrator'),
      state: this.get('status'),
      tickMinutes: this.get('tickMinutes'),
      nextTickAt: this.get('nextTickAt'),
      ticks: this.lastTick(),
      spentTodayUsd: spend?.day === dayOf(new Date()) ? spend.usd : 0,
      budgetUsd: this.budgetUsd(),
      claudeReady: !!this.env.ANTHROPIC_API_KEY,
      pictures: !!this.get('pictures'),
      picturesReady: !!this.env.VENICE_API_KEY,
      picturesMissing: this.get('pictures') ? this.picturesMissing().length : 0,
      pictureSpentTodayUsd: pictureSpend?.day === dayOf(new Date()) ? pictureSpend.usd : 0,
      pictureBudgetUsd: this.pictureBudgetUsd(),
      momentsWaiting: (this.get('momentQueue') ?? []).length,
      picturesDeclined: this.picturesDeclined(),
      seeding: this.get('pendingSeed')?.seed ?? null,
      seedError: this.get('seedError'),
    };
  }

  /**
   * A new world from a seed, replacing the current one. The placeholder's world is made at once. With Claude,
   * Opus writes the bible in the background (it can take minutes) and the new world replaces this one when it's
   * done; if that fails, the current world carries on and the status says why.
   */
  async start({ seed, narrator = 'placeholder', tickMinutes, seedNumber, pictures = false, by = 'admin' }) {
    this.count();
    seed = String(seed ?? '').trim().slice(0, 2000);
    if (!seed) throw new Error('A seed is needed.');
    if (!['placeholder', 'claude'].includes(narrator)) throw new Error('Unknown narrator.');
    const minutes = Math.round(Number(tickMinutes ?? this.env.TICK_MINUTES ?? 20));
    if (!(minutes >= 1 && minutes <= 1440)) throw new Error('Tick every 1 to 1440 minutes.');
    if (this.busy) throw new Error('The world is busy; try again in a moment.');
    if (pictures && !this.env.VENICE_API_KEY) throw new Error('Pictures need a Venice API key (VENICE_API_KEY).');
    if (this.get('pendingSeed')) throw new Error('A world is already being written; wait for it.');
    const order = { seed, narrator, tickMinutes: minutes, seedNumber, pictures, by };
    if (narrator === 'placeholder') return this.makeWorld(order);

    const blocked = this.claudeBlocked();
    if (blocked) throw new Error(`Claude can't play this world: ${blocked}.`);
    this.set('pendingSeed', order);
    this.set('seedError', null);
    this.event('seeding', `${by}: "${seed}" (the bible is being written)`);
    this.ctx.storage.setAlarm(Date.now() + 100);
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  /** Writes the bible and replaces the current world with the new one. */
  async makeWorld({ seed, narrator, tickMinutes: minutes, seedNumber, pictures, by }) {
    if (this.busy) throw new Error('The world is busy; try again in a moment.');
    this.busy = true;
    let bible;
    let check;
    const written = [];
    try {
      const minds = narrator === 'claude' ? claudeMinds({ apiKey: this.env.ANTHROPIC_API_KEY, baseURL: this.env.ANTHROPIC_BASE_URL || undefined }) : placeholderMinds();
      if (narrator === 'claude') {
        const blocked = this.claudeBlocked();
        if (blocked) throw new Error(`Claude can't play this world: ${blocked}.`);
      }
      const { record, result } = await minds.writeBible(seed);
      if (narrator === 'claude') written.push(record);
      if (!result) throw new Error(`Claude didn't write the bible: ${record.error}`);
      bible = result;
      // Checked against the rules before it runs: what is worth putting right goes back to the author, once.
      check = checkBible(bible);
      if (check.fix.length && minds.reviseBible) {
        const again = await minds.reviseBible({ seed, bible, problems: check.fix });
        written.push(again.record);
        const rechecked = again.result ? checkBible(again.result) : null;
        if (rechecked && rechecked.fix.length < check.fix.length) {
          check = { ...rechecked, revised: check.fix };
          bible = again.result;
        } else check.revised = [];
      }
    } catch (error) {
      // A bible that failed still cost what it cost.
      for (const record of written) this.recordCall(record, 0);
      throw error;
    } finally {
      this.busy = false;
    }

    // The previous world's ticks and calls go; today's spending is kept, so a new world can't reset the budget.
    this.sql.exec('DELETE FROM ticks; DELETE FROM calls; DELETE FROM pictures; DELETE FROM chronicle; DELETE FROM interventions;');
    // The new world's first calls: its bible (they used to go with the old world's, so a world never showed what its bible cost).
    for (const record of written) this.recordCall(record, 0);
    const number = Number.isInteger(seedNumber) ? seedNumber >>> 0 : crypto.getRandomValues(new Uint32Array(1))[0];
    this.set('seed', seed);
    this.set('seedNumber', number);
    this.set('rngState', number);
    this.set('bible', bible);
    this.set('state', initialState(bible));
    this.set('narrator', narrator);
    this.set('pictures', !!pictures);
    this.set('pictureFailures', {});
    this.set('momentQueue', []);
    this.set('momentsByDay', {});
    this.set('chronicleDue', null);
    this.set('livesDue', null);
    this.set('replay', null);
    this.set('seedError', null);
    this.set('mapTries', 0);
    this.set('check', { at: new Date().toISOString(), fix: check.fix, notes: check.notes, revised: check.revised ?? null });
    this.set('tickMinutes', minutes);
    this.set('status', 'running');
    this.set('createdAt', new Date().toISOString());
    this.event('seeded', `${by}: "${seed}" (${narrator}${pictures ? ', with pictures' : ''}, every ${minutes} min, seed number ${number})`);
    if (check.revised?.length) this.event('check', `The bible was sent back to its author once, for: ${check.revised.join(' ')}`);
    if (check.fix.length) this.event('check', `Still worth putting right: ${check.fix.join(' ')}`);
    this.schedule(5_000); // the first hour starts in a few seconds
    this.broadcast({ type: 'world' });
    return this.status();
  }

  pause() {
    this.count();
    this.set('status', 'paused');
    this.event('paused', 'by an admin');
    this.schedule();
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  resume() {
    this.count();
    if (!this.get('bible')) throw new Error('There is no world yet.');
    this.set('status', 'running');
    this.event('resumed', 'by an admin');
    this.schedule(5_000);
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  setSpeed(tickMinutes) {
    this.count();
    const minutes = Math.round(Number(tickMinutes));
    if (!(minutes >= 1 && minutes <= 1440)) throw new Error('Tick every 1 to 1440 minutes.');
    this.set('tickMinutes', minutes);
    this.event('speed', `every ${minutes} min`);
    this.schedule();
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  /**
   * The gods intervene: an event the narrator brings into the next hour, a whisper in one person's mind (heard
   * the next hour they're awake), or a change to the common stores or a deadline, at once (and the narrator is
   * told). With `now`, the next hour runs straight away.
   */
  async intervene({ kind, target = '', amount = 0, text = '', now = false, opens = '', keeps = '', hidden = false }, by = 'admin') {
    this.count();
    const bible = this.get('bible');
    const state = this.get('state');
    if (!bible || !state) throw new Error('There is no world yet.');
    if (!INTERVENTIONS.includes(kind)) throw new Error('Unknown intervention.');
    text = String(text ?? '').trim().slice(0, 600);
    amount = Math.round(Number(amount) || 0);
    let status = 'waiting';
    if (kind === 'event' && !text) throw new Error('Say what happens.');
    if (kind === 'whisper') {
      if (!state.characters[target]) throw new Error('Whisper to whom?');
      if (!text) throw new Error('Say what they think.');
    }
    if (kind === 'thing') {
      // Something there is only one of comes into a running world: "Name: what it gives whoever holds it".
      const [first, ...rest] = text.split(':');
      const name = first.trim().slice(0, 60);
      const gives = rest.join(':').trim();
      const people = Object.keys(state.characters);
      const places = bible.places.map((p) => p.name);
      const holder = match(people, target);
      const place = holder ? '' : match(places, target);
      if (!name || !gives) throw new Error('Write its name, a colon, and what it gives whoever holds it.');
      if (thingDefs(bible)[name] || match(bible.resources.map((r) => r.name), name)) throw new Error(`There is already something called ${name}.`);
      if (!holder && !place) throw new Error('Who has it, or where does it lie?');
      if (holder && state.characters[holder].status === 'dead') throw new Error(`${holder} is dead.`);
      const door = match(places, opens);
      if (String(opens).trim() && !door) throw new Error(`"${opens}" is not one of the places.`);
      const kept = door ? match(bible.resources.map((r) => r.name), keeps) : '';
      amount = Math.min(MAX_EDGE, Math.max(-MAX_EDGE, amount));
      bible.things = [...(bible.things ?? []), { name, description: gives, gives, edge: amount, opens: door, heldBy: '', place: '', hidden: !!hidden, madeAt: this.lastTick() + 1 }];
      if (kept) bible.resources = bible.resources.map((r) => (r.name === kept ? { ...r, keptAt: door } : r));
      state.things = { ...(state.things ?? {}), [name]: holder ? { holder } : { place } };
      const news = `Something new matters in this world: ${name}. ${holder ? `${holder} has it` : `It lies at ${place}`}. ${gives}${door ? ` It opens ${door}, which is now closed to anyone without it${kept ? `, and the common stock of ${kept} is kept there` : ''}.` : ''}`;
      // Hidden: only the narrator and whoever has it learn of it.
      if (hidden) state.unseen = [...(state.unseen ?? []), news];
      else state.notes = [...(state.notes ?? []), news];
      this.set('bible', bible);
      this.set('state', state);
      [target, status] = [holder || place, 'done'];
      text = `${name}: ${gives}${door ? ` (opens ${door}${kept ? `, where the stock of ${kept} is kept` : ''})` : ''}`;
    }
    if (kind === 'stores' || kind === 'countdown') {
      if (!amount) throw new Error('By how much?');
      const effect = kind === 'stores' ? { type: 'world', key: target, amount, text: text || 'sent by the gods' } : { type: 'countdown', key: target, amount, text: text || 'sent by the gods' };
      const { applied, rejected } = applyEffects(state, bible, [effect]);
      if (!applied.length) throw new Error(`Not possible: ${rejected[0]?.why ?? 'unknown'}.`);
      const a = applied[0];
      const change = kind === 'stores' ? `The common stores of ${a.key} ${a.amount >= 0 ? 'grow' : 'shrink'} by ${Math.abs(a.amount)}` : `${a.key} moves ${Math.abs(a.amount)} day${Math.abs(a.amount) === 1 ? '' : 's'} ${a.amount >= 0 ? 'later' : 'sooner'}`;
      state.notes = [...(state.notes ?? []), `${change}${text ? ` (${text})` : ', and nobody knows why'}.`];
      this.set('state', state);
      [target, amount, status] = [a.key, a.amount, 'done'];
    }
    this.sql.exec(
      'INSERT INTO interventions (at, by, kind, target, amount, text, status, tick) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      new Date().toISOString(), by, kind, target, amount, text, status, status === 'done' ? this.lastTick() + 1 : null,
    );
    this.event('gods', `${kind}${target ? ` ${target}` : ''}${amount ? ` ${amount > 0 ? '+' : ''}${amount}` : ''}${text ? `: ${text}` : ''}`);
    if (now) return this.tickNow();
    this.broadcast({ type: 'world' });
    return { interventions: this.interventions(), status: this.status() };
  }

  /** Takes back an intervention that hasn't happened yet. */
  cancelIntervention(id) {
    this.count();
    this.sql.exec("DELETE FROM interventions WHERE id = ? AND status = 'waiting'", Number(id));
    return { interventions: this.interventions(), status: this.status() };
  }

  /** Interventions waiting, then the latest done (admins). */
  interventions() {
    return this.sql.exec("SELECT * FROM interventions ORDER BY status = 'waiting' DESC, id DESC LIMIT 30").toArray();
  }

  /** Runs a tick now (by hand); the clock starts counting again from here. */
  async tickNow() {
    this.count();
    const tick = await this.runTick('hand');
    await this.writeChronicle();
    await this.writeLives();
    this.schedule();
    this.broadcast({ type: 'status', status: this.status() });
    return { tick, status: this.status() };
  }

  /** Paints missing pictures now (by hand), trying again the ones that failed. */
  async paintNow() {
    this.count();
    if (!this.get('pictures')) {
      if (!this.env.VENICE_API_KEY) throw new Error('Pictures need a Venice API key (VENICE_API_KEY).');
      this.set('pictures', true);
      this.event('pictures', 'turned on by an admin');
    }
    const painted = await this.paintSome({ retryFailed: true });
    this.broadcast({ type: 'status', status: this.status() });
    return { painted, status: this.status() };
  }

  /**
   * Paints every portrait and place again, in today's style and model (by hand, after either changed). The old
   * pictures stay in place until their replacements arrive, and the moments already painted stay as they are.
   * Subjects Venice declined before are not asked for again; "Paint" does that.
   */
  async repaint() {
    this.count();
    if (!this.get('pictures')) throw new Error('This world has no pictures yet; press Paint first.');
    if (this.painting) throw new Error('Pictures are being painted; try again in a moment.');
    const blocked = this.picturesBlocked();
    if (blocked) throw new Error(`Not repainted: ${blocked}.`);
    // Pressed again while a round is still going: carry on with it, not from the start.
    if (!this.picturesMissing().length) {
      this.set('repaintFrom', this.sql.exec('SELECT COALESCE(MAX(id), 0) AS id FROM pictures').one().id);
      this.event('pictures', `an admin asked for every portrait and place again (${this.picturesMissing().length} pictures)`);
    }
    const painted = await this.paintSome();
    this.broadcast({ type: 'status', status: this.status() });
    return { painted, status: this.status() };
  }

  /** The start of a download's file name: which world this is. */
  fileStem() {
    return `mixednuts-world-${this.get('seedNumber') ?? 'unknown'}`;
  }

  /**
   * Sends what `parts` yields (bytes, one piece at a time) as a stream, so a download is never held whole in
   * memory or in one message between the Worker and the world.
   */
  streamOf(parts) {
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();
    this.ctx.waitUntil(
      (async () => {
        try {
          for await (const part of parts) if (part.length) await writer.write(part);
          await writer.close();
        } catch (error) {
          // The download was dropped, or something broke on the way: the file ends there.
          await writer.abort(error).catch(() => {});
        }
      })(),
    );
    return readable;
  }

  /**
   * Everything, for download as one JSON file: the flight recorder included (every prompt and reply), which is
   * most of it. Sent row by row. Email addresses are taken out.
   */
  exportAll() {
    this.count();
    const sql = this.sql;
    const meta = Object.fromEntries(sql.exec('SELECT key, value FROM meta').toArray().map((r) => [r.key, parse(r.value)]));
    const text = new TextEncoder();
    const out = (s) => text.encode(scrubEmails(s));
    /** A table's rows as the inside of a JSON list, a few at a time, in the order of their key. */
    function* rowsOf(table, key, each = (row) => row, batch = 40) {
      let after = -1;
      let first = true;
      for (;;) {
        const rows = sql.exec(`SELECT * FROM ${table} WHERE ${key} > ? ORDER BY ${key} LIMIT ?`, after, batch).toArray();
        if (!rows.length) return;
        after = rows.at(-1)[key];
        yield out((first ? '' : ',') + rows.map((row) => json(each(row))).join(','));
        first = false;
      }
    }
    const pictures = sql.exec('SELECT id, at, kind, subject, tick, model, prompt, mime FROM pictures ORDER BY id').toArray();
    // Who sent what as a god is their login: it stays here.
    const interventions = sql.exec('SELECT id, at, kind, target, amount, text, status, tick FROM interventions ORDER BY id').toArray();
    return this.streamOf(
      (function* () {
        yield out(`{"exportedAt":${json(new Date().toISOString())},"meta":${json(meta)},"ticks":[`);
        yield* rowsOf('ticks', 'n', (t) => ({ ...t, detail: parse(t.detail) }));
        yield out(`],"chronicle":${json(sql.exec('SELECT * FROM chronicle ORDER BY day').toArray())},"pictures":${json(pictures)},"interventions":${json(interventions)},"calls":[`);
        yield* rowsOf('calls', 'id', (c) => ({ ...c, request: parse(c.request), reply: parse(c.reply) }));
        yield out(`],"events":${json(sql.exec('SELECT * FROM events ORDER BY id').toArray())}}`);
      })(),
    );
  }

  /**
   * A world to watch again anywhere: a zip with the world, every hour (the timeline and the story as told), the
   * chronicle and the pictures, which the replay page plays back without a server. The public pack holds what
   * any visitor is shown; the one "with secrets" what an admin is (thoughts, feelings, secrets, the dice).
   * Neither has the flight recorder, the admins' logins or what the world cost.
   */
  async replayPack({ secrets = false } = {}) {
    this.count();
    if (!this.get('bible') || !this.get('state')) throw new Error('There is no world to pack yet.');
    const savedAt = new Date();
    const view = await this.view({ admin: secrets, ticks: 0 });
    const status = view.status;
    const world = {
      bible: view.bible,
      state: view.state,
      pictures: view.pictures,
      chronicle: this.chronicle({ admin: secrets, limit: 100_000 }),
      status: { seed: status.seed, narrator: status.narrator, ticks: status.ticks, tickMinutes: status.tickMinutes, state: 'replay' },
    };
    const timeline = this.timeline({ admin: secrets });
    const wanted = new Set([...Object.values(view.pictures.portrait ?? {}), ...Object.values(view.pictures.place ?? {}), ...Object.values(view.pictures.moment ?? {})]);
    const pictures = this.sql
      .exec('SELECT id, kind, subject, tick, mime FROM pictures ORDER BY id')
      .toArray()
      .filter((p) => wanted.has(p.id))
      .map((p) => ({ ...p, file: `pictures/${p.id}.${{ 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }[p.mime] ?? 'img'}` }));
    const about = {
      format: 'mixednuts-replay',
      version: 1,
      savedAt: savedAt.toISOString(),
      view: secrets ? 'secrets' : 'public',
      title: view.bible.title,
      hours: timeline.length,
      pictures,
    };
    const readme = [
      `${view.bible.title}: a replay of a mixednuts world, ${timeline.length} hours, saved ${savedAt.toISOString().slice(0, 10)}.`,
      secrets ? 'This pack has the secrets in it: what everyone thought and felt, and what the author hid.' : 'This pack holds what any visitor of the world could see.',
      'To watch it: on the mixednuts site, open /sim/?replay and choose this file.',
      '',
    ].join('\n');
    const sql = this.sql;
    const zip = zipWriter(savedAt);
    return this.streamOf(
      (async function* () {
        yield* await zip.add('README.txt', readme);
        yield* await zip.add('replay.json', json(about));
        yield* await zip.add('world.json', scrubEmails(json(world)));
        yield* await zip.add('timeline.json', scrubEmails(json(timeline)));
        // The story as told, a day or so at a time: "hours.json" is one JSON list, written in pieces.
        const hours = [];
        let after = 0;
        for (;;) {
          const rows = sql.exec(`SELECT n, at, clock, roll, headline, summary, prose${secrets ? ', detail' : ''} FROM ticks WHERE n > ? ORDER BY n LIMIT 200`, after).toArray();
          if (!rows.length) break;
          after = rows.at(-1).n;
          hours.push(...rows.map((t) => (secrets ? { ...t, detail: parse(t.detail) } : t)));
        }
        yield* await zip.add('hours.json', scrubEmails(json(hours)));
        hours.length = 0;
        for (const p of pictures) {
          const row = sql.exec('SELECT bytes FROM pictures WHERE id = ?', p.id).toArray()[0];
          if (row) yield* await zip.add(p.file, new Uint8Array(row.bytes));
        }
        yield zip.end();
      })(),
    );
  }

  /**
   * The whole world as one zip, to carry on from elsewhere (another site, a computer) or to keep as a backup:
   * the bible, where everything stands now with everyone's memories, every hour, the chronicle, the gods'
   * doings, the log and the pictures themselves; with `recorder`, every prompt and reply too. Hours told after
   * the download began are not in it. Email addresses are taken out. `importWorld` reads it back.
   */
  wholeWorld({ recorder = false } = {}) {
    this.count();
    const bible = this.get('bible');
    if (!bible || !this.get('state')) throw new Error('There is no world to save yet.');
    const savedAt = new Date();
    const sql = this.sql;
    // Taken now, in one go, so the file is the world at one moment even if an hour is told while it is sent.
    const meta = Object.fromEntries(CARRIED.map((key) => [key, this.get(key)]).filter(([, value]) => value !== null));
    const small = Object.fromEntries(['chronicle', 'interventions', 'events'].map((t) => [t, sql.exec(`SELECT * FROM ${t} ORDER BY ${t === 'chronicle' ? 'day' : 'id'}`).toArray()]));
    const pictures = sql.exec('SELECT id FROM pictures ORDER BY id').toArray().map((p) => p.id);
    const last = { ticks: this.lastTick(), calls: recorder ? sql.exec('SELECT COALESCE(MAX(id), 0) AS id FROM calls').one().id : 0 };
    const rows = {
      ticks: sql.exec('SELECT COUNT(*) AS n FROM ticks').one().n,
      calls: recorder ? sql.exec('SELECT COUNT(*) AS n FROM calls').one().n : 0,
      chronicle: small.chronicle.length,
      interventions: small.interventions.length,
      events: small.events.length,
    };
    const about = { format: 'mixednuts-world', version: 1, savedAt: savedAt.toISOString(), title: bible.title, seed: meta.seed, hours: last.ticks, recorder, rows };
    const readme = [
      `${bible.title}: a whole mixednuts world, ${last.ticks} hours, saved ${savedAt.toISOString().slice(0, 10)}.`,
      'It holds everything the world needs to carry on: the secrets, what everyone remembers, every hour and the pictures.',
      recorder ? 'The flight recorder is in it too: every prompt sent to the models and every reply.' : 'The flight recorder (every prompt and reply) is left out.',
      'To carry on from it: on a mixednuts site, as an admin, "Continue a world from a file" on the Gods and admin tab. It replaces the world running there.',
      '',
    ].join('\n');
    const text = (value) => scrubEmails(json(value));
    const zip = zipWriter(savedAt);
    return this.streamOf(
      (async function* () {
        yield* await zip.add('README.txt', readme);
        yield* await zip.add('world.json', text(about));
        yield* await zip.add('meta.json', text(meta));
        for (const [table, all] of Object.entries(small)) {
          for (let at = 0; at < all.length || at === 0; at += TABLES[table]) yield* await zip.add(`${table}/${String(at + 1).padStart(6, '0')}.json`, text(all.slice(at, at + TABLES[table])));
        }
        for (const [table, key] of [['ticks', 'n'], ['calls', 'id']]) {
          let after = 0;
          for (;;) {
            const batch = sql.exec(`SELECT * FROM ${table} WHERE ${key} > ? AND ${key} <= ? ORDER BY ${key} LIMIT ?`, after, last[table], TABLES[table]).toArray();
            if (!batch.length) break;
            after = batch.at(-1)[key];
            yield* await zip.add(`${table}/${String(batch[0][key]).padStart(6, '0')}.json`, text(batch));
          }
        }
        // Each picture: what it is, then the picture itself. One that has gone since (painted again) is left out.
        for (const id of pictures) {
          const row = sql.exec('SELECT * FROM pictures WHERE id = ?', id).toArray()[0];
          if (!row?.bytes) continue;
          const { bytes, ...what } = row;
          const file = `pictures/files/${id}.${PICTURE_FILE[row.mime] ?? 'img'}`;
          yield* await zip.add(`pictures/${String(id).padStart(6, '0')}.json`, text([{ ...what, file }]));
          yield* await zip.add(file, new Uint8Array(bytes));
        }
        yield zip.end();
      })(),
    );
  }

  /**
   * Carries on a world from a whole-world file (`wholeWorld`), replacing the one here. The file is read as it
   * arrives into tables of its own, and only when all of it is there and adds up does it take the world's
   * place, in one step: a file that is cut short, damaged or something else leaves this world as it was. The
   * world arrives paused. Today's spending stays, so loading a file can't reset the budget; pictures get new
   * numbers above any this site has used, because browsers keep a picture by its number for a year.
   */
  async importWorld(stream, by = 'an admin') {
    this.count();
    if (!stream) throw new Error('Send the file.');
    if (this.get('pendingSeed')) throw new Error('A world is being written; wait for it.');
    if (this.busy || this.painting || this.ringing) throw new Error('The world is in the middle of something (an hour, a picture); try again in a moment, or pause it first.');
    const sql = this.sql;
    const tables = Object.keys(TABLES);
    const drop = () => tables.forEach((t) => sql.exec(`DROP TABLE IF EXISTS incoming_${t}`));
    const columns = Object.fromEntries(tables.map((t) => [t, sql.exec(`PRAGMA table_info(${t})`).toArray().map((c) => c.name)]));
    // Nothing else may touch the world while the file comes in: no hour, no picture.
    this.busy = true;
    this.painting = true;
    try {
      drop();
      for (const t of tables) sql.exec(`CREATE TABLE incoming_${t} AS SELECT * FROM ${t} WHERE 0`);
      const put = (table, row) => {
        const named = columns[table].filter((c) => row[c] !== undefined);
        const values = named.map((c) => (row[c] !== null && typeof row[c] === 'object' && !(row[c] instanceof Uint8Array) ? json(row[c]) : row[c]));
        sql.exec(`INSERT INTO incoming_${table} (${named.join(', ')}) VALUES (${named.map(() => '?').join(', ')})`, ...values);
      };
      let about = null;
      let meta = null;
      const waiting = new Map(); // picture files still to come: their name -> the picture's row
      const got = Object.fromEntries(tables.map((t) => [t, 0]));
      for await (const file of unzipStream(stream)) {
        if (file.name === 'README.txt') continue;
        if (file.name === 'replay.json') throw new Error('This is a replay pack: it can be watched (Open a replay), but a world can\'t carry on from it. Download "The whole world" instead.');
        if (!about) {
          if (file.name !== 'world.json') throw new Error('This zip is not a whole-world file.');
          about = JSON.parse(file.text());
          if (about?.format !== 'mixednuts-world') throw new Error('This zip is not a whole-world file.');
          if (about.version !== 1) throw new Error(`This file is of a newer kind (version ${about.version}) than this site reads.`);
          continue;
        }
        if (file.name === 'meta.json') {
          meta = JSON.parse(file.text());
          continue;
        }
        const row = waiting.get(file.name);
        if (row) {
          waiting.delete(file.name);
          put('pictures', { ...row, bytes: file.bytes });
          got.pictures++;
          continue;
        }
        const table = file.name.match(/^([a-z]+)\/\d+\.json$/)?.[1];
        if (!table || !columns[table]) continue; // something a later version added: not needed here
        const rows = JSON.parse(file.text());
        if (!Array.isArray(rows)) throw new Error(`${file.name} is not a list of rows.`);
        for (const r of rows) {
          if (table === 'pictures') waiting.set(String(r.file), r);
          else (put(table, r), got[table]++);
        }
      }
      if (!about || !meta) throw new Error('This zip is not a whole-world file.');
      if (!meta.bible?.title || !Array.isArray(meta.bible.characters) || !meta.state?.characters) throw new Error('The file has no world in it (no bible, or nowhere things stand).');
      if (waiting.size) throw new Error(`The file is incomplete: ${waiting.size} of its pictures are missing.`);
      for (const [t, n] of Object.entries(about.rows ?? {})) {
        if (t in got && got[t] !== n) throw new Error(`The file is incomplete: ${got[t]} of ${n} ${t === 'ticks' ? 'hours' : t}.`);
      }
      const hours = sql.exec('SELECT COUNT(*) AS n, COALESCE(MAX(n), 0) AS last FROM incoming_ticks').one();
      if (hours.last !== (about.hours ?? hours.last)) throw new Error(`The file is incomplete: it ends at hour ${hours.last}, not ${about.hours}.`);

      // Pictures get numbers this site has never used.
      let used = sql.exec('SELECT COALESCE(MAX(id), 0) AS id FROM pictures').one().id;
      try {
        used = Math.max(used, sql.exec("SELECT COALESCE(MAX(seq), 0) AS id FROM sqlite_sequence WHERE name = 'pictures'").one().id);
      } catch {
        // No counter to read: the highest number in use will do.
      }
      // All of it is here and adds up: it takes the world's place in one step, or not at all.
      this.ctx.storage.transactionSync(() => {
        if (used) sql.exec('UPDATE incoming_pictures SET id = id + ?', used);
        for (const t of tables) {
          sql.exec(`DELETE FROM ${t}`);
          sql.exec(`INSERT INTO ${t} (${columns[t].join(', ')}) SELECT ${columns[t].join(', ')} FROM incoming_${t}`);
        }
        for (const key of CARRIED) this.set(key, meta[key] ?? null);
        if (used && meta.repaintFrom) this.set('repaintFrom', meta.repaintFrom + used);
        this.set('status', 'paused');
        this.set('nextTickAt', null);
        this.set('seedError', null);
        this.event('loaded', `${by}: "${meta.bible.title}" at hour ${hours.last}, from a file saved ${String(about.savedAt ?? '').slice(0, 10) || 'at an unknown time'} (${got.pictures} pictures${about.recorder ? ', with its flight recorder' : ''}). It arrives paused.`);
      });
      drop();
      this.busy = false;
      this.painting = false;
      this.schedule();
      this.broadcast({ type: 'world' });
      return { loaded: { title: meta.bible.title, hours: hours.last, pictures: got.pictures, recorder: !!about.recorder, savedAt: about.savedAt ?? null }, status: this.status() };
    } catch (error) {
      drop();
      throw error;
    } finally {
      this.busy = false;
      this.painting = false;
    }
  }

  // Live watchers.
  async fetch(request) {
    this.count();
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.send(json({ type: 'status', status: this.status() }));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
    // Cloudflare bills incoming WebSocket messages as a twentieth of a request each.
    this.meter.requests += 1 / 20;
    if (message === 'ping') ws.send(json({ type: 'pong' }));
  }

  webSocketClose(ws, code) {
    try {
      ws.close(code === 1005 ? 1000 : code, 'bye');
    } catch {
      // Already closed.
    }
  }
}
