// One world: a Durable Object with its own SQLite database. It keeps the bible, the world's state, every tick
// (with what everyone thought and what changed), and a flight recorder of every Claude call; its alarm is the
// clock; watchers get each tick over a WebSocket (with hibernation, so idle watchers cost nothing).
import { DurableObject } from 'cloudflare:workers';
import { claudeMinds } from './claude.js';
import { addSpend, dayOf, overBudget } from './cost.js';
import { placeholderMinds } from './placeholder.js';
import { RECENT_TICKS } from './prompts.js';
import { randomFrom } from './rng.js';
import { initialState } from './rules.js';
import { runHour } from './sim.js';
import { DEFAULT_IMAGE_MODEL, PARALLEL_PICTURES, paint, picturesWanted } from './venice.js';

/** The world that starts by itself when nobody has seeded one yet (placeholder minds, free). */
export const DEMO_SEED = 'A fishing village the winter the lighthouse went dark';
const DEMO_TICK_MINUTES = 5;

const json = (v) => JSON.stringify(v);
const parse = (s) => (s == null ? null : JSON.parse(s));
/** A tick without what happened inside it (minds and books), for everyone. */
const publicTick = ({ detail, ...tick }) => tick;

export class World extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.busy = false;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS ticks (n INTEGER PRIMARY KEY, at TEXT, clock TEXT, roll INTEGER, headline TEXT, prose TEXT);
      CREATE TABLE IF NOT EXISTS calls (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, tick INTEGER, purpose TEXT,
        model TEXT, ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
        cache_write_tokens INTEGER, cost_usd REAL, stop_reason TEXT, error TEXT, request TEXT, reply TEXT);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, detail TEXT);
      CREATE TABLE IF NOT EXISTS pictures (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, subject TEXT,
        model TEXT, prompt TEXT, mime TEXT, bytes BLOB);
    `);
    // Step 2 added what happened inside each hour.
    if (!this.sql.exec('PRAGMA table_info(ticks)').toArray().some((c) => c.name === 'detail')) {
      this.sql.exec('ALTER TABLE ticks ADD COLUMN detail TEXT');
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
  recentTicks(limit) {
    return this.sql.exec('SELECT * FROM ticks ORDER BY n DESC LIMIT ?', limit).toArray().reverse();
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

  /** Pictures the world wants and doesn't have yet (a subject that failed twice is skipped until asked again). */
  picturesMissing() {
    const bible = this.get('bible');
    if (!bible) return [];
    const have = new Set(this.sql.exec('SELECT kind, subject FROM pictures').toArray().map((p) => `${p.kind}:${p.subject}`));
    const failures = this.get('pictureFailures') ?? {};
    return picturesWanted(bible).filter((w) => !have.has(`${w.kind}:${w.subject}`) && (failures[`${w.kind}:${w.subject}`] ?? 0) < 2);
  }

  /** Paints a few missing pictures, if this world has pictures on. Gives how many were painted. */
  async paintSome({ retryFailed = false } = {}) {
    if (!this.get('pictures') || this.painting) return 0;
    if (retryFailed) this.set('pictureFailures', {});
    const missing = this.picturesMissing().slice(0, PARALLEL_PICTURES);
    if (!missing.length) return 0;
    const blocked = this.picturesBlocked();
    if (blocked) {
      this.event('pictures', `not painted: ${blocked}`);
      return 0;
    }
    this.painting = true;
    try {
      const bible = this.get('bible');
      const venice = {
        apiKey: this.env.VENICE_API_KEY,
        baseURL: this.env.VENICE_BASE_URL || undefined,
        model: this.env.VENICE_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
      };
      const results = await Promise.all(missing.map((want) => paint(venice, bible, want)));
      // The world may have been replaced while the pictures were being painted.
      if (this.get('bible')?.title !== bible.title) return 0;
      const failures = this.get('pictureFailures') ?? {};
      let painted = 0;
      for (const [i, { record, picture }] of results.entries()) {
        this.recordCall(record, this.lastTick(), 'pictureSpend');
        const key = `${missing[i].kind}:${missing[i].subject}`;
        if (!picture) {
          failures[key] = (failures[key] ?? 0) + 1;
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
      return painted;
    } finally {
      this.painting = false;
    }
  }

  /** One picture's bytes, for the Worker to serve. */
  picture(id) {
    const rows = this.sql.exec('SELECT mime, bytes FROM pictures WHERE id = ?', Number(id)).toArray();
    return rows.length ? { mime: rows[0].mime, bytes: new Uint8Array(rows[0].bytes) } : null;
  }

  /** Which picture shows what: { portrait: { name: id }, place: { name: id } }, the latest of each. */
  pictureIndex() {
    const index = { portrait: {}, place: {} };
    for (const p of this.sql.exec('SELECT id, kind, subject FROM pictures ORDER BY id').toArray()) (index[p.kind] ??= {})[p.subject] = p.id;
    return index;
  }

  // The clock.
  schedule(delayMs) {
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
    try {
      if (this.get('status') === 'running') await this.runTick('clock');
      await this.paintSome();
    } catch (error) {
      this.event('error', `tick failed: ${error?.message ?? error}`);
    } finally {
      // Always set the next alarm ourselves: the runtime retries a failed alarm only 6 times.
      this.schedule();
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
      const random = randomFrom(this.get('rngState'));
      const hour = await runHour({ minds, bible, state, tick: n, recent: this.recentTicks(RECENT_TICKS), random });
      this.set('rngState', random.state);
      // The placeholder's calls cost nothing and would only fill the recorder.
      if (minds.kind === 'claude') for (const record of hour.records) this.recordCall(record, n);
      if (hour.error) {
        this.event('error', `hour ${n} not told: ${hour.error}`);
        return null;
      }

      const tick = { ...hour.tick, at: new Date().toISOString() };
      this.sql.exec(
        'INSERT INTO ticks (n, at, clock, roll, headline, prose, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
        tick.n, tick.at, tick.clock, tick.roll, tick.headline, tick.prose, json(tick.detail),
      );
      this.set('state', hour.state);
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
    if (!this.get('bible') || !this.get('state')) {
      await this.start({ seed: DEMO_SEED, narrator: 'placeholder', tickMinutes: DEMO_TICK_MINUTES, by: 'demo' });
    }
    const bible = this.get('bible');
    const state = this.get('state');
    const recent = this.sql.exec('SELECT * FROM ticks ORDER BY n DESC LIMIT ?', ticks).toArray();
    if (!admin) {
      const view = {
        bible: { ...bible, characters: bible.characters.map(({ secret, goal, drives, ...rest }) => rest), gameMasterStyle: undefined, bonds: undefined },
        state: {
          needs: state.needs,
          stock: state.stock,
          countdowns: state.countdowns,
          characters: Object.fromEntries(
            Object.entries(state.characters).map(([name, c]) => [name, { status: c.status, location: c.location, mood: c.mood, needs: c.needs, holdings: c.holdings }]),
          ),
        },
        status: this.status(),
        ticks: recent.map(publicTick),
        pictures: this.pictureIndex(),
      };
      return view;
    }
    const view = { bible, state, status: this.status(), ticks: recent.map((t) => ({ ...t, detail: parse(t.detail) })), pictures: this.pictureIndex() };
    if (admin) {
      view.recentCalls = this.sql
        .exec('SELECT id, at, tick, purpose, model, ms, input_tokens, output_tokens, cost_usd, error FROM calls ORDER BY id DESC LIMIT 10')
        .toArray();
      view.recentEvents = this.sql.exec('SELECT * FROM events ORDER BY id DESC LIMIT 10').toArray();
    }
    return view;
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
    };
  }

  /**
   * A new world from a seed, replacing the current one. With the Claude narrator, Claude writes the bible
   * first; if that fails, the current world is left as it was.
   */
  async start({ seed, narrator = 'placeholder', tickMinutes, seedNumber, pictures = false, by = 'admin' }) {
    seed = String(seed ?? '').trim().slice(0, 2000);
    if (!seed) throw new Error('A seed is needed.');
    if (!['placeholder', 'claude'].includes(narrator)) throw new Error('Unknown narrator.');
    const minutes = Math.round(Number(tickMinutes ?? this.env.TICK_MINUTES ?? 20));
    if (!(minutes >= 1 && minutes <= 1440)) throw new Error('Tick every 1 to 1440 minutes.');
    if (this.busy) throw new Error('The world is busy; try again in a moment.');
    if (pictures && !this.env.VENICE_API_KEY) throw new Error('Pictures need a Venice API key (VENICE_API_KEY).');

    this.busy = true;
    let bible;
    try {
      const minds = narrator === 'claude' ? claudeMinds({ apiKey: this.env.ANTHROPIC_API_KEY, baseURL: this.env.ANTHROPIC_BASE_URL || undefined }) : placeholderMinds();
      if (narrator === 'claude') {
        const blocked = this.claudeBlocked();
        if (blocked) throw new Error(`Claude can't play this world: ${blocked}.`);
      }
      const { record, result } = await minds.writeBible(seed);
      if (narrator === 'claude') this.recordCall(record, 0);
      if (!result) throw new Error(`Claude didn't write the bible: ${record.error}`);
      bible = result;
    } finally {
      this.busy = false;
    }

    // The previous world's ticks and calls go; today's spending is kept, so a new world can't reset the budget.
    this.sql.exec('DELETE FROM ticks; DELETE FROM calls; DELETE FROM pictures;');
    const number = Number.isInteger(seedNumber) ? seedNumber >>> 0 : crypto.getRandomValues(new Uint32Array(1))[0];
    this.set('seed', seed);
    this.set('seedNumber', number);
    this.set('rngState', number);
    this.set('bible', bible);
    this.set('state', initialState(bible));
    this.set('narrator', narrator);
    this.set('pictures', !!pictures);
    this.set('pictureFailures', {});
    this.set('tickMinutes', minutes);
    this.set('status', 'running');
    this.set('createdAt', new Date().toISOString());
    this.event('seeded', `${by}: "${seed}" (${narrator}${pictures ? ', with pictures' : ''}, every ${minutes} min, seed number ${number})`);
    this.schedule(5_000); // the first hour starts in a few seconds
    this.broadcast({ type: 'world' });
    return this.status();
  }

  pause() {
    this.set('status', 'paused');
    this.event('paused', 'by an admin');
    this.schedule();
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  resume() {
    if (!this.get('bible')) throw new Error('There is no world yet.');
    this.set('status', 'running');
    this.event('resumed', 'by an admin');
    this.schedule(5_000);
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  setSpeed(tickMinutes) {
    const minutes = Math.round(Number(tickMinutes));
    if (!(minutes >= 1 && minutes <= 1440)) throw new Error('Tick every 1 to 1440 minutes.');
    this.set('tickMinutes', minutes);
    this.event('speed', `every ${minutes} min`);
    this.schedule();
    this.broadcast({ type: 'status', status: this.status() });
    return this.status();
  }

  /** Runs a tick now (by hand); the clock starts counting again from here. */
  async tickNow() {
    const tick = await this.runTick('hand');
    this.schedule();
    this.broadcast({ type: 'status', status: this.status() });
    return { tick, status: this.status() };
  }

  /** Paints missing pictures now (by hand), trying again the ones that failed. */
  async paintNow() {
    if (!this.get('pictures')) {
      if (!this.env.VENICE_API_KEY) throw new Error('Pictures need a Venice API key (VENICE_API_KEY).');
      this.set('pictures', true);
      this.event('pictures', 'turned on by an admin');
    }
    const painted = await this.paintSome({ retryFailed: true });
    this.broadcast({ type: 'status', status: this.status() });
    return { painted, status: this.status() };
  }

  /** Everything, for download: the flight recorder included. */
  exportAll() {
    const meta = Object.fromEntries(this.sql.exec('SELECT key, value FROM meta').toArray().map((r) => [r.key, parse(r.value)]));
    const calls = this.sql.exec('SELECT * FROM calls ORDER BY id').toArray().map((c) => ({ ...c, request: parse(c.request), reply: parse(c.reply) }));
    return {
      exportedAt: new Date().toISOString(),
      meta,
      ticks: this.sql.exec('SELECT * FROM ticks ORDER BY n').toArray().map((t) => ({ ...t, detail: parse(t.detail) })),
      calls,
      events: this.sql.exec('SELECT * FROM events ORDER BY id').toArray(),
    };
  }

  // Live watchers.
  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.send(json({ type: 'status', status: this.status() }));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, message) {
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
