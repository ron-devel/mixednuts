// The simulation viewer: shows the world and its ticks, and new ticks live as they happen.
// Text from the world (written by Claude) is always set as text, never as HTML.
// The same page is the public viewer at /sim/ and, with admin controls, the admin page at /admin/.
const $ = (id) => document.getElementById(id);
const ADMIN = location.pathname.startsWith('/admin');
const API = ADMIN ? '/admin/api/world' : '/api/world';
let state = null;

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

const details = (summary, ...children) => {
  const d = el('details');
  d.append(el('summary', summary), ...children);
  return d;
};
const list = (items, className) => {
  const ul = el('ul', null, className);
  ul.append(...items.map((text) => el('li', text)));
  return ul;
};
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const amounts = (things) =>
  Object.entries(things ?? {})
    .filter(([, n]) => n > 0)
    .map(([what, n]) => `${n} ${what}`)
    .join(', ') || 'nothing';

/** For admins: what happened inside an hour (who tried what, the dice, what changed and what the rules refused). */
function hourDetail(detail) {
  const minds = Object.entries(detail.decisions ?? {}).map(
    ([name, d]) => `${name} (dice ${d.roll}) tries: ${d.intention}${d.say ? ` Says: “${d.say}”` : ''} Thinks: ${d.thought}`,
  );
  const changes = (detail.applied ?? []).map((a) =>
    [a.type, a.character, a.target && `→ ${a.target}`, a.key, a.amount ? signed(a.amount) : '', a.text && `(${a.text})`].filter(Boolean).join(' '),
  );
  const refused = (detail.rejected ?? []).map((r) => `${r.effect.type} ${r.effect.character ?? ''} ${r.effect.key ?? ''}: ${r.why}`);
  const parts = [list(minds.length ? minds : ['Nobody awake.'])];
  const gods = [...(detail.gods?.events ?? []).map((e) => `Event: ${e}`), ...Object.entries(detail.gods?.whispers ?? {}).map(([n, w]) => `Whispered to ${n}: ${w}`)];
  if (gods.length) parts.push(el('h4', 'Sent by the gods'), list(gods));
  if (detail.notes?.length) parts.push(el('h4', 'Also this hour'), list(detail.notes));
  parts.push(el('h4', 'Changes'), list(changes.length ? changes : ['None.']));
  if (refused.length) parts.push(el('h4', 'Refused by the rules'), list(refused, 'refused'));
  return details('Inside this hour', ...parts);
}

function tickItem(tick, isNew = false) {
  const li = el('li', null, isNew ? 'new' : '');
  li.dataset.n = tick.n;
  li.append(el('div', `${tick.clock}${state?.me?.admin ? ` · world dice ${tick.roll}/20` : ''}`, 'when'), el('h3', tick.headline));
  if (tick.summary) li.append(el('p', tick.summary, 'summary'));
  const moment = state?.pictures?.moment?.[tick.n];
  if (moment) li.append(pictureOf(moment, tick.headline, 'moment'));
  for (const paragraph of String(tick.prose).split(/\n\s*\n/)) li.append(el('p', paragraph.trim()));
  if (tick.detail) li.append(hourDetail(tick.detail));
  return li;
}

/** A need as a small bar. Hunger is worse when full, the others when empty. */
function needBar(need, value) {
  const bad = need === 'hunger' ? value : 100 - value;
  const row = el('div', null, 'need');
  const bar = el('span', null, 'bar');
  const fill = el('span', null, bad >= 70 ? 'fill bad' : bad >= 45 ? 'fill warn' : 'fill');
  fill.style.width = `${value}%`;
  bar.append(fill);
  row.append(el('span', need), bar, el('span', String(value)));
  return row;
}

/** One card per character: what anyone could see; for admins, their mind too. */
function pictureOf(id, alt, className) {
  const img = el('img', null, className);
  img.src = `/api/world/pictures/${id}`;
  img.alt = alt;
  img.loading = 'lazy';
  return img;
}

/** The chronicle: one short post per world day, newest first, with that day's pictures. */
function renderChronicle(view) {
  const entries = view.chronicle ?? [];
  $('chronicle-section').hidden = !entries.length;
  $('chronicle').replaceChildren(
    ...entries.map((entry) => {
      const article = el('article');
      article.append(el('div', `Day ${entry.day}`, 'when'), el('h3', entry.title));
      for (const paragraph of String(entry.text).split(/\n\s*\n/)) article.append(el('p', paragraph.trim()));
      if (entry.memo) article.append(el('p', `Narrator's notes: ${entry.memo}`, 'secret small'));
      return article;
    }),
  );
}

function card(name, c, sheet, admin, portrait) {
  const div = el('div', null, `card ${c.status}`);
  div.dataset.name = name;
  if (portrait) div.append(pictureOf(portrait, `Portrait of ${name}`, 'portrait'));
  const declined = admin && state?.status?.picturesDeclined?.[`portrait:${name}`];
  if (declined) div.append(el('div', `No portrait: ${declined}`, 'small declined'));
  div.append(el('h3', name), el('div', `${sheet?.role ?? ''} · ${c.status === 'awake' ? c.mood : c.status}`, 'small'));
  div.append(el('div', `at ${c.location}`), el('div', `carries ${amounts(c.holdings)}`, 'small'));
  for (const [need, value] of Object.entries(c.needs ?? {})) div.append(needBar(need, value));
  if (!admin) return div;

  const mind = [];
  if (c.mind) {
    mind.push(el('p', `“${c.mind.thought}”`, 'thought'));
    mind.push(el('p', `Tries: ${c.mind.intention}`, 'small'));
  }
  mind.push(el('p', `Wants: ${c.goals.long}${c.goals.today ? ` Today: ${c.goals.today}` : ''}`, 'small'));
  if (sheet?.secret) mind.push(el('p', `Secret: ${sheet.secret}`, 'secret small'));
  mind.push(el('p', `Drives: ${Object.entries(c.drives).map(([d, v]) => `${d} ${v}`).join(', ')}`, 'small'));
  const feelings = Object.entries(c.feelings).map(
    ([other, f]) => `${other}: ${Object.entries(f).filter(([, v]) => v).map(([a, v]) => `${a} ${signed(v)}`).join(', ') || 'neutral'}`,
  );
  if (feelings.length) mind.push(list(feelings, 'small'));
  if (c.life) mind.push(el('p', `Life so far: ${c.life}`, 'small'));
  if (c.memories.length) mind.push(details(`Remembers lately (${c.memories.length})`, list([...c.memories].reverse(), 'small')));
  div.append(details('Mind', ...mind));
  return div;
}

function renderPeople(view) {
  const { state: world, bible } = view;
  if (!world) return;
  const deadlines = (world.countdowns ?? []).map((cd) => `${cd.name}: ${cd.days} day${cd.days === 1 ? '' : 's'}`);
  $('stores').textContent = [`In common stores: ${amounts(world.stock)}`, ...deadlines].join(' · ');
  $('cards').replaceChildren(
    ...Object.entries(world.characters).map(([name, c]) =>
      card(name, c, bible.characters.find((x) => x.name === name), view.me.admin, view.pictures?.portrait?.[name]),
    ),
  );
}

function inMinutes(iso) {
  if (!iso) return '';
  const s = Math.max(0, Math.round((new Date(iso) - Date.now()) / 1000));
  return s < 60 ? `${s}s` : `${Math.round(s / 60)} min`;
}

function showStatus(status) {
  if (!status) return;
  if (state) state.status = status;
  const parts = [
    status.seeding ? `Writing a new world from "${status.seeding}" (Opus takes a few minutes)` : '',
    status.state === 'running' ? `Running, next hour in ${inMinutes(status.nextTickAt)}` : 'Paused',
    `${status.ticks} hours so far`,
    status.narrator === 'claude' ? 'minds by Claude' : 'placeholder minds',
  ];
  if (state?.me?.admin) {
    parts.push(`today $${status.spentTodayUsd.toFixed(3)} of $${status.budgetUsd}`);
    if (status.pictures) {
      const waiting = status.picturesMissing + (status.momentsWaiting ?? 0);
      parts.push(`pictures $${status.pictureSpentTodayUsd.toFixed(2)} of $${status.pictureBudgetUsd}${waiting ? `, ${waiting} to paint` : ''}`);
    }
  }
  if (state?.me?.admin && status.seedError) parts.push(`last new world failed: ${status.seedError}`);
  $('status').textContent = parts.filter(Boolean).join(' · ');
  if (state?.me?.admin && document.activeElement !== $('speed')) $('speed').value = status.tickMinutes;
}

function render(view) {
  state = view;
  const { bible } = view;
  $('admin').hidden = !view.me.admin;
  if (!bible) {
    $('title').textContent = 'A world is being written…';
    showStatus(view.status);
    return;
  }
  document.title = `${bible.title} · ${document.title.replace(/^.*· /, '')}`;
  $('title').textContent = bible.title;
  $('premise').textContent = bible.premise;
  $('places').replaceChildren(...bible.places.map((p) => el('li', `${p.name}: ${p.description}`)));
  const placePictures = bible.places.filter((p) => view.pictures?.place?.[p.name]);
  $('place-pictures').replaceChildren(
    ...placePictures.map((p) => {
      const figure = el('figure');
      figure.append(pictureOf(view.pictures.place[p.name], p.name), el('figcaption', p.name));
      return figure;
    }),
  );
  $('people').replaceChildren(
    ...bible.characters.map((c) => {
      const li = el('li', `${c.name}, ${c.role}. ${c.personality ?? ''}${c.goal ? ` Wants: ${c.goal}` : ''}`);
      if (c.secret) li.append(el('span', ` Secret: ${c.secret}`, 'secret'));
      return li;
    }),
  );
  renderPeople(view);
  renderScene();
  followTimeline(view);
  renderChronicle(view);
  $('ticks').replaceChildren(...view.ticks.map((t) => tickItem(t)));
  if (view.me.admin) {
    $('calls').replaceChildren(
      ...(view.recentCalls ?? []).map((c) =>
        el('li', `${c.at.slice(11, 19)} ${c.purpose} t${c.tick} ${c.model} ${c.ms ?? '?'}ms in ${c.input_tokens} out ${c.output_tokens} $${(c.cost_usd ?? 0).toFixed(4)}${c.error ? ` ERROR ${c.error}` : ''}`),
      ),
    );
    $('events').replaceChildren(...(view.recentEvents ?? []).map((e) => el('li', `${e.at.slice(11, 19)} ${e.kind}: ${e.detail}`)));
    renderResources(view.resources);
    renderGods(view);
  }
  showStatus(view.status);
}

// The scene (2D map or 3D) and the web of feelings show the world now, or as it was at the hour chosen on the
// timeline (from that hour's snapshot).
const TIMELINE = ADMIN ? '/admin/api/world/timeline' : '/api/world/timeline';
const timeline = SimTimeline.create($('timeline'), {
  onSelect: (n) => {
    renderScene();
    showHour(n);
  },
});
let timelineWorld = null;
let feelingsMode = localStorage.getItem('feelings') ?? 'web';
document.querySelectorAll('[data-feelings]').forEach((b) =>
  b.addEventListener('click', () => {
    feelingsMode = b.dataset.feelings;
    localStorage.setItem('feelings', feelingsMode);
    renderScene();
  }),
);
let scene3d = null;
let sceneMode = localStorage.getItem('scene') ?? (window.innerWidth >= 700 ? '3d' : 'map');

/** The view to draw: now, or the chosen hour's snapshot over it. */
function sceneView() {
  if (!state?.state) return null;
  const row = timeline.rowOf(timeline.viewing);
  if (!row?.snapshot) return state;
  return { ...state, state: { ...state.state, ...row.snapshot } };
}
const hourOf = (clock) => Number(clock?.match(/(\d\d):00/)?.[1] ?? 12);

function renderScene() {
  const view = sceneView();
  if (!view) return;
  const clock = timeline.rowOf(timeline.viewing)?.clock ?? state.ticks?.[0]?.clock;
  SimViews.map($('map'), view, pick);
  const feelings = view.me.admin && Object.values(view.state.characters).some((c) => c.feelings);
  $('web-section').hidden = !feelings;
  if (feelings) {
    SimViews.web($('web'), $('web-list'), $('web-legend'), view);
    SimViews.matrix($('matrix'), view);
    $('web').hidden = feelingsMode !== 'web';
    $('matrix').hidden = feelingsMode !== 'matrix';
    for (const b of document.querySelectorAll('[data-feelings]')) b.setAttribute('aria-pressed', String(b.dataset.feelings === feelingsMode));
  }
  // The snapshot is the world after that hour: the light of the hour after.
  scene3d?.update(view, { hour: (hourOf(clock) + 1) % 24 });
  drawBubbles();
}

// Bubbles over the scene: click someone to see their mood and what they said this hour (and, for admins, what
// they thought, tried and were whispered); "Voices" shows everyone who spoke.
let picked = null;
let voicesOn = localStorage.getItem('voices') === 'on';
function pick(name) {
  picked = name && name !== picked ? name : null;
  drawBubbles();
}
/** The hour shown: its row on the timeline (the latest when watching now). */
const shownRow = () => timeline.rowOf(timeline.viewing) ?? timeline.rowOf(timeline.last);

function bubbleFor(name, { full }) {
  const view = sceneView();
  const c = view?.state.characters[name];
  if (!c) return null;
  const voice = shownRow()?.voices?.[name] ?? {};
  // Watching now, admins also have the latest mind on the card.
  const mind = timeline.viewing == null && state.me.admin && c.mind ? { thought: c.mind.thought, intention: c.mind.intention, ...voice } : voice;
  const b = el('div', null, `bubble${full ? ' full' : ''}${c.status !== 'awake' ? ' quiet' : ''}`);
  b.dataset.name = name;
  if (full) b.append(el('div', `${name} · ${c.status === 'awake' ? c.mood : c.status === 'asleep' ? 'asleep' : c.status}`, 'bubble-head'));
  if (mind.say) b.append(el('p', `“${mind.say}”`, 'say'));
  if (full) {
    // How they are: needs (health and the rest, when the world tracks them) and what they carry.
    const needs = Object.entries(c.needs ?? {});
    if (needs.length) {
      const box = el('div', null, 'mini-needs');
      box.append(...needs.map(([need, value]) => needBar(need, value)));
      b.append(box);
    }
    b.append(el('p', `at ${c.location} · carries ${amounts(c.holdings)}`, 'small'));
    if (mind.thought) b.append(el('p', mind.thought, 'thinks'));
    if (mind.intention) b.append(el('p', `Tries: ${mind.intention}`, 'small'));
    if (mind.whisper) b.append(el('p', `Whispered: ${mind.whisper}`, 'small secret'));
    if (!mind.say && !mind.thought) b.append(el('p', c.status === 'awake' ? 'Says nothing this hour.' : c.status === 'asleep' ? 'Zzz…' : 'Gone.', 'small'));
    const buttons = el('div', null, 'row');
    const cardButton = el('button', 'Card');
    cardButton.type = 'button';
    cardButton.addEventListener('click', () => showCard(name));
    buttons.append(cardButton);
    if (state.me.admin && c.status !== 'dead') {
      const whisper = el('button', 'Whisper');
      whisper.type = 'button';
      whisper.addEventListener('click', () => godAim('whisper', name));
      buttons.append(whisper);
    }
    b.append(buttons);
  }
  b.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!full) pick(name); // a speech bubble opens the whole bubble
  });
  return b;
}

function drawBubbles() {
  const layer = $('bubbles');
  const view = sceneView();
  if (!view) return layer.replaceChildren();
  if (picked && !view.state.characters[picked]) picked = null;
  const speakers = voicesOn ? Object.keys(shownRow()?.voices ?? {}).filter((n) => n !== picked && shownRow().voices[n].say) : [];
  layer.replaceChildren(...[...speakers.map((n) => bubbleFor(n, { full: false })), picked && bubbleFor(picked, { full: true })].filter(Boolean));
  placeBubbles();
}

/**
 * Keeps each bubble by its person while the 3D camera turns and the map moves. Each bubble takes the nearest
 * free spot (above the head, then below, then to the sides) that covers no other bubble and no one's face; when
 * the scene is too crowded for that, the spot that covers least.
 */
const HEAD = 52; // a face on the scene, roughly, in pixels
function placeBubbles() {
  const layer = $('bubbles');
  const wrap = $('scene-wrap').getBoundingClientRect();
  const where = (name) => (sceneMode === '3d' ? scene3d?.project(name) : SimViews.tokenAt(name));
  const local = (at) => at && { x: at.x - wrap.left, y: at.y - wrap.top };
  // Faces to keep clear: just under where a bubble would point.
  const taken = Object.keys(sceneView()?.state.characters ?? {})
    .map((name) => local(where(name)))
    .filter(Boolean)
    .map((at) => ({ x: at.x - HEAD / 2, y: at.y + 4, w: HEAD, h: HEAD }));
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  // The picked person's bubble first, then the rest from left to right.
  const order = [...layer.children].map((b) => ({ b, at: local(where(b.dataset.name)) }));
  order.sort((p, q) => q.b.classList.contains('full') - p.b.classList.contains('full') || (p.at?.x ?? 0) - (q.at?.x ?? 0));
  /** The nearest spot for a box of w × h pointing at `at`: score 0 when it covers nothing. */
  const spotFor = (at, w, h) => {
    const fit = (x, y) => ({ x: Math.min(Math.max(x, 4), wrap.width - w - 4), y: Math.min(Math.max(y, 4), wrap.height - h - 4), w, h });
    let best = null;
    for (let step = 0; step < 40; step++) {
      const lift = step * 12;
      for (const dx of [0, -0.65 * w, 0.65 * w]) {
        for (const below of [false, true]) {
          const y = below ? at.y + 8 + HEAD + lift : at.y - h - 8 - lift;
          const box = fit(at.x - w / 2 + dx, y);
          const covers = taken.reduce((sum, t) => sum + overlap(box, t), 0);
          if (!covers && box.y === y) return { ...box, below, score: 0 };
          // Pushed back by an edge: it would sit over its own person.
          const score = covers + (box.y !== y ? w * h : 0) + lift + Math.abs(dx);
          if (!best || score < best.score) best = { ...box, below, score };
        }
      }
    }
    return best;
  };
  for (const { b, at } of order) {
    b.hidden = !at;
    if (!at) continue;
    // Under the mouse (and showing all its words): it stays put.
    if (b.matches(':hover') && b.box) {
      taken.push({ ...b.box, w: b.offsetWidth, h: b.offsetHeight });
      continue;
    }
    // A speech bubble with no clear spot shrinks to a small one ("…") that opens on hover or tap.
    b.classList.remove('mini');
    let spot = spotFor(at, b.offsetWidth, b.offsetHeight);
    if (spot.score && !b.classList.contains('full')) {
      b.classList.add('mini');
      spot = spotFor(at, b.offsetWidth, b.offsetHeight);
    }
    taken.push(spot);
    b.box = spot;
    b.classList.toggle('below', spot.below);
    b.style.setProperty('--tail', `${Math.min(Math.max(at.x - spot.x, 10), spot.w - 10)}px`);
    b.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
  }
}
(function follow() {
  if ($('bubbles').children.length) placeBubbles();
  requestAnimationFrame(follow);
})();
$('voices').setAttribute('aria-pressed', String(voicesOn));
$('voices').addEventListener('click', () => {
  voicesOn = !voicesOn;
  localStorage.setItem('voices', voicesOn ? 'on' : 'off');
  $('voices').setAttribute('aria-pressed', String(voicesOn));
  drawBubbles();
});
document.addEventListener('keydown', (event) => event.key === 'Escape' && pick(null));

/** Keeps the timeline up to date: all of it for a new world, then just the new hours. */
async function followTimeline(view) {
  if (!view.bible) return;
  const world = `${view.status.seed}|${view.bible.title}`;
  try {
    if (world !== timelineWorld) {
      timelineWorld = world;
      timeline.set(await api(TIMELINE));
    } else if (view.status.ticks > timeline.last) timeline.append(await api(`${TIMELINE}?after=${timeline.last}`));
  } catch {
    // The timeline comes with the next hour.
  }
  renderScene();
}

/** The chosen hour, as told (and its workings, for admins). */
async function showHour(n) {
  const box = $('hour-view');
  if (n == null) {
    box.hidden = true;
    return;
  }
  try {
    const hour = await api(`${ADMIN ? '/admin' : ''}/api/world/hours/${n}`);
    if (timeline.viewing !== n) return;
    const row = timeline.rowOf(n);
    box.replaceChildren(el('div', hour.clock, 'when'), el('h3', hour.headline));
    if (hour.summary) box.append(el('p', hour.summary, 'summary'));
    if (row?.moment) box.append(pictureOf(row.moment, hour.headline, 'moment'));
    for (const paragraph of String(hour.prose).split(/\n\s*\n/)) box.append(el('p', paragraph.trim()));
    const events = (row?.gods ?? []).filter((g) => g.kind === 'event');
    if (events.length && !hour.detail) box.append(el('p', `Sent by the gods: ${events.map((g) => g.text).join(' ')}`, 'small gods'));
    if (hour.detail) box.append(hourDetail(hour.detail));
    if (!row?.snapshot) box.append(el('p', 'No record of where everyone was in this hour: the scene shows now.', 'small'));
    box.hidden = false;
  } catch {
    box.hidden = true;
  }
}

async function setScene(mode) {
  sceneMode = mode;
  localStorage.setItem('scene', mode);
  for (const b of document.querySelectorAll('[data-scene]')) b.setAttribute('aria-pressed', String(b.dataset.scene === mode));
  $('map').hidden = mode !== 'map';
  $('overview').hidden = true;
  $('scene-hint').textContent =
    mode === '3d'
      ? 'Click someone to hear them, or a place to go closer. Drag to turn, right-drag or Shift-drag to pan (two fingers on a phone), scroll to zoom.'
      : 'Click someone to hear them, or a room to make it bigger.';
  $('scene3d').hidden = mode !== '3d';
  if (mode === '3d') {
    if (scene3d) scene3d.resume();
    else {
      try {
        const { createScene } = await import('/sim/scene3d.js');
        scene3d = createScene($('scene3d'), { onPick: pick, onPlace: () => ($('overview').hidden = false) });
      } catch (error) {
        $('scene3d').replaceChildren(el('p', `The 3D view can't start here (${error.message}).`, 'small'));
      }
    }
  } else scene3d?.pause();
  renderScene();
}
$('overview').addEventListener('click', () => {
  scene3d?.overview();
  $('overview').hidden = true;
});
document.querySelectorAll('[data-scene]').forEach((b) => b.addEventListener('click', () => setScene(b.dataset.scene)));

/** From the map: brings a person's card into view (and their mind, for admins). */
function showCard(name) {
  const card = [...document.querySelectorAll('#cards .card')].find((c) => c.dataset.name === name);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const mind = card.querySelector('details');
  if (mind) mind.open = true;
  card.classList.remove('picked');
  void card.offsetWidth;
  card.classList.add('picked');
}

/** For admins: what this world uses of Cloudflare's free plan today, roughly. */
function renderResources(r) {
  if (!r) return;
  const mb = (bytes) => `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  const share = (used, limit) => `${((100 * used) / limit).toFixed(used / limit < 0.01 ? 2 : 1)}%`;
  $('resources').replaceChildren(
    el('li', `Durable Object requests: ${r.requests} of ${r.limits.requestsPerDay.toLocaleString()} a day (${share(r.requests, r.limits.requestsPerDay)}), ${r.alarms} of them the clock`),
    el('li', `Duration: about ${r.gbSecondsEstimate} of ${r.limits.gbSecondsPerDay.toLocaleString()} GB-s a day (${share(r.gbSecondsEstimate, r.limits.gbSecondsPerDay)}); the clock ran ${r.alarmSeconds} s`),
    el('li', `Storage: ${mb(r.databaseBytes)} of ${(r.limits.storageBytes / 1024 ** 3).toFixed(0)} GB (${share(r.databaseBytes, r.limits.storageBytes)}), of which ${r.pictures} pictures ${mb(r.pictureBytes)}`),
    el('li', `Since midnight UTC (${r.day}), counted by the world itself; exact numbers are in Cloudflare's dashboard under Workers & Pages.`),
  );
}

// The gods (admins): an event the narrator must bring in, a thought in someone's head, or the stores and
// deadlines changed by hand. Events and whispers happen in the next hour (a whisper: the next hour they're awake).
const GOD_HELP = {
  event: ['A wolf is seen at the edge of the village.', 'Happens in the next hour: the narrator makes it happen, and everyone it touches reacts.'],
  whisper: ['What if the letter was never sent?', 'A thought that comes to them from nowhere, the next hour they are awake. They remember it.'],
  stores: ['A crate washes ashore.', 'At once. Why (optional): the narrator is told in the next hour.'],
  countdown: ['The storm turns early.', 'Days, at once: minus is sooner. Why (optional): the narrator is told in the next hour.'],
};
function godTargets(kind) {
  if (!state?.bible) return [];
  if (kind === 'whisper') return Object.entries(state.state.characters).filter(([, c]) => c.status !== 'dead').map(([n]) => n);
  if (kind === 'stores') return state.bible.resources.map((r) => r.name);
  if (kind === 'countdown') return (state.state.countdowns ?? []).map((cd) => cd.name);
  return [];
}
function godForm() {
  const kind = $('god-kind').value;
  const targets = godTargets(kind);
  const was = $('god-target').value;
  $('god-target').replaceChildren(...targets.map((t) => el('option', t)));
  if (targets.includes(was)) $('god-target').value = was;
  $('god-target').hidden = !targets.length;
  $('god-amount-label').hidden = !['stores', 'countdown'].includes(kind);
  $('god-text').placeholder = GOD_HELP[kind][0];
  $('god-help').textContent = GOD_HELP[kind][1];
}
function godAim(kind, target) {
  $('god-kind').value = kind;
  godForm();
  $('god-target').value = target;
  $('god-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('god-text').focus({ preventScroll: true });
}
function renderGods(view) {
  godForm();
  const rows = view.interventions ?? [];
  $('god-list').replaceChildren(
    ...rows.map((g) => {
      const what = `${g.kind}${g.target ? ` ${g.target}` : ''}${g.amount ? ` ${signed(g.amount)}` : ''}${g.text ? `: ${g.text}` : ''}`;
      const li = el('li', g.status === 'waiting' ? `Waiting · ${what} ` : `Hour ${g.tick} · ${what}`, g.status);
      if (g.status === 'waiting') {
        const cancel = el('button', 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', () => admin('intervene/cancel', { id: g.id }));
        li.append(cancel);
      }
      return li;
    }),
  );
}
$('god-kind').addEventListener('change', godForm);
$('god-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const ok = await admin('intervene', {
    kind: $('god-kind').value,
    target: $('god-target').hidden ? '' : $('god-target').value,
    amount: Number($('god-amount').value),
    text: $('god-text').value,
    now: $('god-now').checked,
  });
  if (ok) $('god-text').value = '';
});

async function load() {
  render(await api(API));
}

function addTick(tick) {
  if (document.querySelector(`#ticks li[data-n="${tick.n}"]`)) return;
  $('ticks').prepend(tickItem(tick, true));
}

// Live updates over a WebSocket, reconnecting after a dropped connection. Where the live connection can't
// open (Cloudflare Access protecting a whole Worker blocks WebSockets), the page checks every 30 seconds instead.
let retry = 1000;
let live = false;
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/world/live`);
  ws.onopen = () => {
    retry = 1000;
    live = true;
  };
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === 'tick') {
      addTick(message.tick);
      // The map and cards follow the hour (admins reload below anyway).
      if (!state?.me?.admin) load();
    }
    if (message.type === 'status') showStatus(message.status);
    if (['world', 'pictures', 'chronicle'].includes(message.type)) load();
    if (message.type !== 'status' && state?.me?.admin) load();
  };
  ws.onclose = () => {
    live = false;
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 30_000);
  };
}

/** Without a live connection: fetch the world and add what's new. */
async function poll() {
  if (live || document.hidden) return;
  try {
    const view = await api(API);
    if (!state || view.status.seed !== state.status.seed || view.status.ticks < state.status.ticks || view.me.admin) {
      render(view);
      return;
    }
    const shown = Math.max(0, ...[...document.querySelectorAll('#ticks li')].map((li) => Number(li.dataset.n)));
    const fresh = view.ticks.filter((t) => t.n > shown).reverse();
    if (fresh.length) render(view);
    fresh.forEach((t) => addTick(t));
    showStatus(view.status);
  } catch {
    // Try again next time.
  }
}
setInterval(poll, 30_000);

// Admin buttons.
async function admin(action, body = {}) {
  $('admin-message').textContent = '…';
  try {
    const result = await api(`${API}/${action}`, { method: 'POST', body: JSON.stringify(body) });
    $('admin-message').textContent =
      action === 'tick' && !result.tick
        ? 'No tick (see the flight recorder).'
        : action === 'paint'
          ? `Painted ${result.painted} picture${result.painted === 1 ? '' : 's'}${result.status.picturesMissing ? `, ${result.status.picturesMissing} to go (press again, or they come with the next hours)` : ''}.`
          : action === 'seed' && result.seeding
            ? 'Opus is writing the world. It replaces this one when it is ready, in a few minutes.'
            : action === 'intervene' && !result.tick
              ? 'Sent.'
              : 'Done.';
    await load();
    return true;
  } catch (error) {
    $('admin-message').textContent = error.message;
    return false;
  }
}

document.querySelectorAll('[data-action]').forEach((button) =>
  button.addEventListener('click', () => {
    const action = button.dataset.action;
    admin(action, action === 'speed' ? { tickMinutes: Number($('speed').value) } : {});
  }),
);

$('seed-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const seed = $('seed').value.trim() || $('seed').placeholder;
  if (!confirm(`Start a new world from "${seed}"? This one is replaced.`)) return;
  admin('seed', { seed, narrator: $('narrator').value, tickMinutes: Number($('seed-minutes').value), pictures: $('seed-pictures').checked });
});

setInterval(() => state && showStatus(state.status), 1000);
load()
  .then(() => setScene(sceneMode))
  .then(connect)
  .catch((error) => ($('status').textContent = `Couldn't load the world: ${error.message}`));
