// The simulation viewer: shows the world and its ticks, and new ticks live as they happen.
// Text from the world (written by Claude) is always set as text, never as HTML.
// The same page is the public viewer at /sim/ and, with admin controls, the admin page at /admin/.
const $ = (id) => document.getElementById(id);
// With ?replay it plays a world back from a replay pack (a file saved from a world): no server, nothing live.
const REPLAY = new URLSearchParams(location.search).has('replay');
const ADMIN = !REPLAY && location.pathname.startsWith('/admin');
const API = ADMIN ? '/admin/api/world' : '/api/world';
const TIMELINE = `${API}/timeline`;
let state = null;
let pack = null; // the replay opened: { about, view, timeline, hours, urls }

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

async function api(path, options = {}) {
  if (REPLAY) return fromPack(path);
  const response = await fetch(path, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}

/** In a replay, what the server would have answered comes from the pack. */
function fromPack(path) {
  if (!pack) throw new Error('No replay is open');
  const hour = path.match(/\/hours\/(\d+)$/);
  if (hour && pack.hours.has(Number(hour[1]))) return pack.hours.get(Number(hour[1]));
  if (path.startsWith(TIMELINE)) return pack.timeline.filter((r) => r.n > Number(new URLSearchParams(path.split('?')[1]).get('after') ?? 0));
  if (path === API) return pack.view;
  throw new Error('Not in a replay');
}
// Pictures come from the world, or in a replay from the pack.
window.simPictureUrl = (id) => (REPLAY ? pack?.urls.get(Number(id)) ?? '' : `/api/world/pictures/${id}`);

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

/** An hour in the list: its gist at a glance, the whole story when opened. */
function tickItem(tick, isNew = false) {
  const li = el('li', null, isNew ? 'new' : '');
  li.dataset.n = tick.n;
  const night = tick.headline === 'The night passes';
  if (night) li.classList.add('night');
  const moment = state?.pictures?.moment?.[tick.n];
  const head = el('summary');
  head.append(el('span', tick.clock, 'when'), el('span', `${moment ? '◆ ' : ''}${tick.headline}`, 'tick-title'));
  if (tick.summary && !night) head.append(el('span', tick.summary, 'tick-gist'));
  const body = el('details');
  body.append(head);
  if (moment) body.append(pictureOf(moment, tick.headline, 'moment'));
  for (const paragraph of String(tick.prose).split(/\n\s*\n/)) body.append(el('p', paragraph.trim()));
  const see = el('button', 'See this hour on the scene', 'link');
  see.type = 'button';
  see.addEventListener('click', () => {
    timeline.select(tick.n);
    document.querySelector('.theatre').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  body.append(see);
  if (tick.detail) body.append(hourDetail(tick.detail));
  li.append(body);
  return li;
}

/** A need as a small bar. Energy and health are worse when empty; hunger and a world's own needs when full. */
function needBar(need, value) {
  const bad = need === 'energy' || need === 'health' ? 100 - value : value;
  const row = el('div', null, 'need');
  row.title = state?.bible?.worldNeeds?.find((n) => n.name === need)?.description ?? '';
  const bar = el('span', null, 'bar');
  const fill = el('span', null, bad >= 70 ? 'fill bad' : bad >= 45 ? 'fill warn' : 'fill');
  fill.style.width = `${value}%`;
  bar.append(fill);
  row.append(el('span', need), bar, el('span', String(Math.round(value))));
  return row;
}

/** The conditions someone is in, as [{ name, hidden }]: now (an object for admins, visible names for everyone) or from a past hour. */
function conditionsOf(c) {
  const hidden = new Set((state?.bible?.conditions ?? []).filter((k) => k.hidden).map((k) => k.name));
  const list = Array.isArray(c?.conditions) ? c.conditions : Object.keys(c?.conditions ?? {});
  return list.map((k) => (typeof k === 'string' ? { name: k, hidden: hidden.has(k) } : k));
}
/** Their conditions as small tags (hidden ones, which only admins are sent, are marked), or null when they have none. */
function conditionTags(c) {
  const kinds = conditionsOf(c);
  if (!kinds.length) return null;
  const box = el('div', null, 'tags');
  for (const k of kinds) {
    const tag = el('span', k.hidden ? `${k.name} · hidden` : k.name, `tag${k.hidden ? ' secret' : ''}`);
    tag.title = state?.bible?.conditions?.find((x) => x.name === k.name)?.description ?? '';
    box.append(tag);
  }
  return box;
}

/**
 * The things there is only one of that someone holds, as tags, or null. `things` is where each is: now (an object
 * by name) or in a past hour (a list); those the world hides are only sent to admins, and marked.
 */
function thingsWith(name, things) {
  const hidden = new Set((state?.bible?.things ?? []).filter((t) => t.hidden).map((t) => t.name));
  const list = Array.isArray(things) ? things : Object.entries(things ?? {}).map(([n, at]) => ({ name: n, ...at }));
  return list.filter((t) => t.holder === name).map((t) => ({ name: t.name, hidden: t.hidden ?? hidden.has(t.name) }));
}
function thingTags(name, things) {
  const held = thingsWith(name, things);
  if (!held.length) return null;
  const box = el('div', null, 'tags');
  for (const t of held) {
    const def = state?.bible?.things?.find((x) => x.name === t.name) ?? {};
    const tag = el('span', `◆ ${t.name}${t.hidden ? ' · hidden' : ''}`, `tag prize${t.hidden ? ' secret' : ''}`);
    tag.title = [def.gives || def.description, def.opens && `Opens ${def.opens}.`, def.edge && `On the dice: ${signed(def.edge)}.`].filter(Boolean).join(' ');
    box.append(tag);
  }
  return box;
}

/** One card per character: what anyone could see; for admins, their mind too. */
function pictureOf(id, alt, className) {
  const img = el('img', null, className);
  img.src = window.simPictureUrl(id);
  img.alt = alt;
  img.loading = 'lazy';
  return img;
}

/** The chronicle: one short post per world day, newest first, with that day's pictures. */
function renderChronicle(view) {
  const entries = view.chronicle ?? [];
  tabAvailable('chronicle', entries.length > 0);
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

function card(name, c, sheet, admin, portrait, things) {
  const div = el('div', null, `card ${c.status}`);
  div.dataset.name = name;
  if (portrait) div.append(pictureOf(portrait, `Portrait of ${name}`, 'portrait'));
  const declined = admin && state?.status?.picturesDeclined?.[`portrait:${name}`];
  if (declined) div.append(el('div', `No portrait: ${declined}`, 'small declined'));
  div.append(el('h3', name), el('div', `${sheet?.role ?? ''} · ${c.status === 'awake' ? c.mood : c.status}`, 'small'));
  div.append(el('div', `at ${c.location}`), el('div', `carries ${amounts(c.holdings)}`, 'small'));
  const tags = conditionTags(c);
  if (tags) div.append(tags);
  const prizes = thingTags(name, things);
  if (prizes) div.append(prizes);
  for (const [need, value] of Object.entries(c.needs ?? {})) div.append(needBar(need, value));
  // Their thread through the story: every hour they spoke, newest first; a click goes to that hour.
  const spoke = timeline.rows().filter((r) => r.voices?.[name]?.say).reverse();
  if (spoke.length) {
    const lines = el('ul', null, 'thread small');
    for (const r of spoke.slice(0, 40)) {
      const li = el('li');
      const go = el('button', r.clock.replace(/ \(.*\)/, ''), 'link');
      go.type = 'button';
      go.addEventListener('click', () => {
        timeline.select(r.n);
        pick(name, true);
        document.querySelector('.theatre').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      li.append(go, ` “${r.voices[name].say}”`);
      lines.append(li);
    }
    div.append(details(`In their own words (${spoke.length})`, lines));
  }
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
  const mindBox = details('Mind', ...mind);
  mindBox.className = 'mind';
  div.append(mindBox);
  return div;
}

function renderPeople(view) {
  const { state: world, bible } = view;
  if (!world) return;
  $('cards').replaceChildren(
    ...Object.entries(world.characters).map(([name, c]) =>
      card(name, c, bible.characters.find((x) => x.name === name), view.me.admin, view.pictures?.portrait?.[name], world.things),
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
  if (REPLAY) {
    const about = pack?.about;
    if (about) $('status').textContent = `Replay · ${about.hours} hours · saved ${new Date(about.savedAt).toLocaleDateString(undefined, { dateStyle: 'long' })}${about.view === 'secrets' ? ' · with secrets' : ''}`;
    return;
  }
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
  tabAvailable('admin', view.me.admin && !REPLAY);
  if (!bible) {
    $('title').textContent = 'A world is being written…';
    showStatus(view.status);
    return;
  }
  document.title = `${bible.title} · ${document.title.replace(/^.*· /, '')}`;
  $('title').textContent = bible.title;
  $('premise').textContent = bible.premise;
  $('setting').textContent = [bible.setting, bible.tone].filter(Boolean).join(' ');
  $('plan-box').hidden = !bible.map;
  $('plan').textContent = bible.map ?? '';
  const keyOf = (place) => (bible.things ?? []).find((t) => t.opens === place)?.name;
  $('places').replaceChildren(...bible.places.map((p, i) => el('li', `${bible.map ? `${String.fromCharCode(65 + i)} · ` : ''}${p.name}: ${p.description}${keyOf(p.name) ? ` Closed to anyone without ${keyOf(p.name)}.` : ''}`)));
  // A world's own rules: its needs, the conditions people can be in, and what rises and falls for everyone.
  const rules = [
    ...(bible.worldNeeds ?? []).map((n) => `${n.name} (a need${n.onlyWith ? ` of anyone who is ${n.onlyWith}` : ''}): ${n.description}`),
    ...(bible.conditions ?? []).map((k) => `${k.name} (a condition${k.hidden ? ', hidden from others' : ''}): ${k.description}`),
    ...(bible.meters ?? []).map((m) => `${m.name} (0 to 100): ${m.description}${m.atFull ? ` At 100: ${m.atFull}` : ''}${m.atEmpty ? ` At 0: ${m.atEmpty}` : ''}`),
    ...(bible.things ?? []).map(
      (t) => `${t.name} (there is only one${t.hidden ? ', and the others can\'t see who has it' : ''}): ${t.gives || t.description}${t.opens ? ` It opens ${t.opens}, closed to everyone else unless its holder is inside.` : ''}${t.edge ? ` On its holder's dice: ${signed(t.edge)}.` : ''}`,
    ),
    ...bible.resources.filter((r) => r.keptAt && (bible.things ?? []).some((t) => t.opens === r.keptAt)).map((r) => `The common stock of ${r.name} is kept at ${r.keptAt}: only who can go in there can take from it.`),
  ];
  $('rules-box').hidden = !rules.length;
  $('rules').replaceChildren(...rules.map((r) => el('li', r)));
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
  if (view.me.admin && !REPLAY) {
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
const timeline = SimTimeline.create($('timeline'), {
  now: REPLAY ? 'The end' : 'Now',
  onSelect: (n) => {
    renderScene();
    showHour(n);
  },
  onUnfollow: () => pick(null),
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
  renderHud(view, clock);
  renderCast(view);
  const feelings = view.me.admin && Object.values(view.state.characters).some((c) => c.feelings);
  tabAvailable('feelings', feelings);
  if (feelings) {
    SimViews.web($('web'), $('web-list'), $('web-legend'), view);
    SimViews.matrix($('matrix'), view);
    $('web').hidden = feelingsMode !== 'web';
    $('matrix').hidden = feelingsMode !== 'matrix';
    for (const b of document.querySelectorAll('[data-feelings]')) b.setAttribute('aria-pressed', String(b.dataset.feelings === feelingsMode));
  }
  // The snapshot is the world after that hour: the light of the hour after.
  const row = shownRow();
  scene3d?.update(view, { hour: (hourOf(clock) + 1) % 24, speaking: Object.keys(row?.voices ?? {}).filter((n) => row.voices[n].say) });
  drawBubbles();
}

// Bubbles over the scene: click someone to see their mood and what they said this hour (and, for admins, what
// they thought, tried and were whispered); "Voices" shows everyone who spoke.
let picked = null;
let voicesOn = localStorage.getItem('voices') === 'on';
function pick(name, keep = false) {
  picked = name && (keep || name !== picked) ? name : null;
  // Following someone: the timeline lights up the hours they spoke or something happened to them.
  timeline.mark(picked ? (r) => Boolean(r.voices?.[picked]) || (r.changes ?? []).some((c) => c.who.includes(picked)) : null, picked);
  renderCast(sceneView());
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
    const tags = conditionTags(c);
    if (tags) b.append(tags);
    const prizes = thingTags(name, view.state.things);
    if (prizes) b.append(prizes);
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
    if (state.me.admin && !REPLAY && c.status !== 'dead') {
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
  const speakers = voicesOn || timeline.playing ? Object.keys(shownRow()?.voices ?? {}).filter((n) => n !== picked && shownRow().voices[n].say) : [];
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
  showHour(timeline.viewing);
  if (view.state) renderPeople(view); // the cards' threads come from the timeline
}

// The story panel: the hour being looked at (the latest, when watching now): its gist, picture and prose, what
// everyone said, and what changed. Prose comes with the page for recent hours and is fetched for older ones.
const hours = new Map(); // n -> the hour as told
let shownHour = null;
async function showHour(n) {
  const box = $('hour-view');
  const row = timeline.rowOf(n) ?? timeline.rowOf(timeline.last);
  if (!row) {
    box.replaceChildren(el('p', 'The first hour has not been told yet.', 'small'));
    return;
  }
  const live = n == null;
  const fresh = live && shownHour != null && row.n > shownHour;
  shownHour = row.n;
  const told = hours.get(row.n) ?? state?.ticks?.find((t) => t.n === row.n);
  drawHour(row, told, live);
  if (fresh) {
    box.classList.remove('fresh');
    void box.offsetWidth;
    box.classList.add('fresh');
  }
  if (told) return;
  try {
    const hour = await api(`${ADMIN ? '/admin' : ''}/api/world/hours/${row.n}`);
    hours.set(row.n, hour);
    if (shownHour === row.n) drawHour(row, hour, live);
  } catch {
    // The gist stays; the prose comes when the connection does.
  }
}

function drawHour(row, told, live) {
  const box = $('hour-view');
  const nav = el('div', null, 'hour-nav');
  const step = (label, to, title) => {
    const b = el('button', label);
    b.type = 'button';
    b.title = title;
    b.disabled = to < 1 || to > timeline.last;
    b.addEventListener('click', () => timeline.select(to));
    return b;
  };
  nav.append(step('‹', row.n - 1, 'The hour before'), el('span', `${row.clock}`, 'when'), el('span', live ? (REPLAY ? `The end · hour ${row.n}` : 'Now') : `Hour ${row.n} of ${timeline.last}`, live ? 'badge live' : 'badge'), step('›', row.n + 1, 'The hour after'));
  const parts = [nav, el('h2', row.headline)];
  if (row.summary) parts.push(el('p', row.summary, 'summary'));
  if (row.moment) parts.push(pictureOf(row.moment, row.headline, 'moment'));
  const prose = el('div', null, 'prose');
  if (told) for (const paragraph of String(told.prose).split(/\n\s*\n/)) prose.append(el('p', paragraph.trim()));
  else prose.append(el('p', '…', 'small'));
  parts.push(prose);

  // A line of speech: a face, a name, the words (and for admins, what they thought as they said it).
  const lineOf = (name, v) => {
    const line = el('button', null, `line${name === picked ? ' on' : ''}`);
    line.type = 'button';
    line.title = `Follow ${name}`;
    line.addEventListener('click', () => pick(name));
    const portrait = state.pictures?.portrait?.[name];
    line.append(portrait ? pictureOf(portrait, '', 'face') : el('span', initialsOf(name), 'face initials'));
    const words = el('span', null, 'words');
    words.append(el('strong', firstNameOf(name)));
    if (v.say) words.append(` “${v.say}”`);
    if (v.thought) words.append(el('span', v.thought, 'thinks'));
    if (v.act) words.append(el('span', `After the talk: ${v.act}`, 'does'));
    if (v.whisper) words.append(el('span', `Whispered: ${v.whisper}`, 'secret small'));
    line.append(words);
    return line;
  };
  // Where people talked to each other: the exchange, in the order it was said.
  const talk = row.talk ?? [];
  const inTalk = new Set(talk.flatMap((t) => t.lines.map((l) => l.who)));
  for (const t of talk) {
    const said = el('div', null, 'said talk');
    said.append(el('h3', `Said at ${t.place}`));
    for (const l of t.lines) said.append(lineOf(l.who, l));
    if (t.cut === 'long') said.append(el('p', 'They were still talking when the hour ran out.', 'small'));
    parts.push(said);
  }
  // What else was said, place by place (where each speaker was when the hour ended); for admins, everyone's thoughts.
  const voices = Object.entries(row.voices ?? {})
    .map(([name, v]) => [name, inTalk.has(name) ? { act: v.act, whisper: v.whisper } : v])
    .filter(([, v]) => v.say || v.thought || v.act || v.whisper);
  if (voices.length) {
    const byPlace = {};
    for (const [name, v] of voices) (byPlace[row.snapshot?.characters?.[name]?.location ?? ''] ??= []).push([name, v]);
    const said = el('div', null, 'said');
    said.append(el('h3', talk.length ? (state.me.admin ? 'Also said, thought and done' : 'Also said') : state.me.admin ? 'Said and thought' : 'Said this hour'));
    for (const [place, people] of Object.entries(byPlace)) {
      if (place) said.append(el('div', place, 'said-place'));
      for (const [name, v] of people) said.append(lineOf(name, v));
    }
    parts.push(said);
  }

  const changes = [...(row.changes ?? []), ...(row.gods ?? []).filter((g) => g.kind === 'event').map((g) => ({ kind: 'god', text: `The gods: ${g.text}` }))];
  if (changes.length) {
    const list = el('ul', null, 'changes');
    list.append(...changes.map((c) => el('li', c.text, `change ${c.kind}`)));
    parts.push(el('h3', 'What changed'), list);
  }
  if (told?.detail) parts.push(hourDetail(told.detail));
  if (!row.snapshot) parts.push(el('p', 'No record of where everyone was in this hour: the scene shows now.', 'small'));
  box.replaceChildren(...parts);
  box.scrollTop = 0;
}
const firstNameOf = (name) => name.replace(/^Dr\.? /, '').split(/\s+/)[0];
const initialsOf = (name) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

// The state of the world at a glance: the clock, the next hour, the deadlines and the common stores (as they
// were, when looking back).
function renderHud(view, clock) {
  const hud = $('hud');
  const chip = (className, ...children) => {
    const c = el('div', null, `chip ${className}`);
    c.append(...children);
    return c;
  };
  const hour = hourOf(clock);
  const sky = hour < 6 || hour >= 21 ? 'night' : hour < 9 ? 'dawn' : hour < 18 ? 'day' : 'dusk';
  document.body.dataset.sky = sky;
  const [day, time] = String(clock ?? '').replace(/ \(.*\)/, '').split(', ');
  const chips = [chip(`clock ${sky}`, el('span', sky === 'night' ? '☾' : '☀', 'glyph'), el('strong', day ?? ''), el('span', `${time ?? ''} · ${sky}`))];
  if (timeline.viewing != null) {
    const back = el('button', REPLAY ? `Hour ${timeline.viewing} of ${timeline.last} · go to the end` : 'Looking back · return to now', 'chip back');
    back.type = 'button';
    back.addEventListener('click', () => timeline.select(null));
    chips.push(back);
  } else if (view.status?.state === 'running' && view.status.nextTickAt) {
    const next = chip('next', el('span', '', 'next-label'), el('span', null, 'next-bar'));
    next.id = 'next-hour';
    chips.push(next);
  } else if (view.status) chips.push(chip('next', el('span', REPLAY ? 'A replay: this is how it ended' : 'Paused')));
  for (const cd of view.state.countdowns ?? []) {
    const c = chip(`deadline${cd.days <= 7 ? ' urgent' : ''}`, el('strong', `${cd.days} day${cd.days === 1 ? '' : 's'}`), el('span', cd.name));
    c.title = view.bible.countdowns?.find((x) => x.name === cd.name)?.description ?? '';
    chips.push(c);
  }
  for (const m of view.state.meters ?? []) {
    const def = view.bible.meters?.find((x) => x.name === m.name) ?? {};
    // Near an end that means something, it presses.
    const near = (def.atFull && m.value >= 75) || (def.atEmpty && m.value <= 25);
    const bar = el('span', null, 'meter-bar');
    const fill = el('span', null, 'fill');
    fill.style.width = `${m.value}%`;
    bar.append(fill);
    const c = chip(`meter${near ? ' urgent' : ''}`, el('strong', String(m.value)), el('span', m.name), bar);
    c.title = [def.description, def.atFull && `At 100: ${def.atFull}`, def.atEmpty && `At 0: ${def.atEmpty}`].filter(Boolean).join(' ');
    chips.push(c);
  }
  // Things there is only one of: who has each, or where it lies.
  const where = Array.isArray(view.state.things) ? view.state.things : Object.entries(view.state.things ?? {}).map(([name, at]) => ({ name, ...at }));
  for (const t of where) {
    const def = view.bible.things?.find((x) => x.name === t.name) ?? {};
    const c = chip(`prize${t.hidden ?? def.hidden ? ' secret' : ''}`, el('strong', `◆ ${t.name}`), el('span', t.holder ? firstNameOf(t.holder) : `at ${t.place}`));
    c.title = [t.holder ? `${t.holder} has it.` : `It lies at ${t.place}.`, def.gives || def.description, def.opens && `Opens ${def.opens}.`, def.edge && `On the dice: ${signed(def.edge)}.`, (t.hidden ?? def.hidden) && 'The others can\'t see who has it.'].filter(Boolean).join(' ');
    chips.push(c);
  }
  for (const [what, n] of Object.entries(view.state.stock ?? {})) {
    const c = chip('store', el('strong', String(n)), el('span', what));
    c.title = `In the common stores: ${n} ${what}`;
    chips.push(c);
  }
  hud.replaceChildren(...chips);
  tickNextHour();
}
/** The countdown to the next hour, once a second. */
function tickNextHour() {
  const chip = $('next-hour');
  const status = state?.status;
  if (!chip || !status?.nextTickAt) return;
  const left = Math.max(0, new Date(status.nextTickAt) - Date.now());
  const whole = (status.tickMinutes ?? 1) * 60_000;
  chip.querySelector('.next-label').textContent = left ? `Next hour in ${inMinutes(status.nextTickAt)}` : 'The next hour is being told…';
  chip.querySelector('.next-bar').style.setProperty('--done', `${Math.min(100, Math.max(0, 100 - (100 * left) / whole))}%`);
}

// Everyone at a glance, above the scene: a face, a mood, and a mark when they sleep or suffer. A click follows
// them: their bubble on the scene, their hours lit on the timeline.
function renderCast(view) {
  if (!view) return;
  $('cast-strip').replaceChildren(
    ...Object.entries(view.state.characters).map(([name, c]) => {
      const b = el('button', null, `cast-one ${c.status}${name === picked ? ' on' : ''}`);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(name === picked));
      const portrait = view.pictures?.portrait?.[name];
      const face = el('span', null, 'face-wrap');
      face.append(portrait ? pictureOf(portrait, '', 'face') : el('span', initialsOf(name), 'face initials'));
      const hungry = (c.needs?.hunger ?? 0) >= 70;
      const hurt = (c.needs?.health ?? 100) <= 50;
      const kinds = [...conditionsOf(c).map((k) => k.name), ...thingsWith(name, view.state.things).map((t) => `has ${t.name}`)];
      const mark = c.status === 'dead' ? '✝' : c.status === 'asleep' ? 'z' : hurt ? '!' : hungry ? '!' : '';
      if (mark) face.append(el('span', mark, `mark${hurt || hungry ? ' warn' : ''}`));
      if (thingsWith(name, view.state.things).length) face.append(el('span', '◆', 'mark prize'));
      b.append(face, el('span', name.replace(/^Dr\.? /, '').split(/\s+/)[0], 'cast-name'), el('span', c.status === 'awake' ? c.mood : c.status, 'cast-mood'));
      b.title = [`${name}`, c.status === 'awake' ? c.mood : c.status, `at ${c.location}`, hurt ? 'in poor health' : '', hungry ? 'very hungry' : '', ...kinds].filter(Boolean).join(' · ');
      b.addEventListener('click', () => pick(name));
      return b;
    }),
  );
}

// The rest of the page in tabs: the chronicle, the people, the hours, the world, and for admins feelings and the
// gods' panel.
let tab = null;
function showTab(name) {
  tab = name;
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
  for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== name;
}
/** A tab that has nothing to show (or isn't for this visitor) is left out. */
function tabAvailable(name, available) {
  const button = document.querySelector(`[data-tab="${name}"]`);
  button.hidden = !available;
  if (!available && tab === name) tab = null;
  if (tab == null || document.querySelector(`[data-tab="${tab}"]`).hidden) {
    const first = [...document.querySelectorAll('[data-tab]')].find((b) => !b.hidden && b.dataset.tab === 'chronicle') ?? document.querySelector('[data-tab="hours"]');
    showTab(first.dataset.tab);
  } else if (tab === name) showTab(name);
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
$('premise').addEventListener('click', () => $('premise').classList.toggle('open'));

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
  showTab('people');
  const card = [...document.querySelectorAll('#cards .card')].find((c) => c.dataset.name === name);
  if (!card) return;
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const mind = card.querySelector('details.mind') ?? card.querySelector('details');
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
  thing: [
    "The Purser's Key: opens the Galley stores, and whoever carries it decides who is let in.",
    'At once: its name, a colon, and what it gives whoever holds it. Choose who has it (or the place where it lies), what it adds to their dice each hour (-3 to 3, 0 for none), and a place it opens if it is a key: that place is then closed to everyone else unless the holder is inside. Everyone hears of it in the next hour, unless it is hidden.',
  ],
};
function godTargets(kind) {
  if (!state?.bible) return [];
  if (kind === 'whisper') return Object.entries(state.state.characters).filter(([, c]) => c.status !== 'dead').map(([n]) => n);
  if (kind === 'stores') return state.bible.resources.map((r) => r.name);
  if (kind === 'countdown') return (state.state.countdowns ?? []).map((cd) => cd.name);
  if (kind === 'thing') return [...Object.entries(state.state.characters).filter(([, c]) => c.status !== 'dead').map(([n]) => n), ...state.bible.places.map((p) => p.name)];
  return [];
}
function godForm() {
  const kind = $('god-kind').value;
  const targets = godTargets(kind);
  const was = $('god-target').value;
  $('god-target').replaceChildren(...targets.map((t) => el('option', t)));
  if (targets.includes(was)) $('god-target').value = was;
  $('god-target').hidden = !targets.length;
  $('god-amount-label').hidden = !['stores', 'countdown', 'thing'].includes(kind);
  $('god-amount-word').textContent = kind === 'thing' ? 'on their dice' : 'by';
  $('god-amount').min = kind === 'thing' ? -3 : '';
  $('god-amount').max = kind === 'thing' ? 3 : '';
  $('god-thing').hidden = kind !== 'thing';
  if (kind === 'thing' && state?.bible) {
    // Filled from the world as it is now (it may have been replaced), keeping what was chosen.
    for (const [id, names] of [['god-opens', state.bible.places.map((p) => p.name)], ['god-keeps', state.bible.resources.map((r) => r.name)]]) {
      if ($(id).dataset.names === names.join('|') && $(id).children.length) continue;
      const chosen = $(id).value;
      $(id).replaceChildren(el('option', 'nothing'), ...names.map((name) => el('option', name)));
      $(id).dataset.names = names.join('|');
      if (names.includes(chosen)) $(id).value = chosen;
    }
  }
  $('god-text').placeholder = GOD_HELP[kind][0];
  $('god-help').textContent = GOD_HELP[kind][1];
}
function godAim(kind, target) {
  showTab('admin');
  $('god-kind').value = kind;
  godForm();
  if (target) $('god-target').value = target;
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
// Starters for the gods: the narrator fits them to the world. A click fills the form; edit before sending.
const GOD_IDEAS = [
  ['A stranger', 'event', 'Someone nobody here has seen before turns up, and claims to know one of them.'],
  ['A secret slips', 'event', "By accident, one person's secret is overheard by exactly the wrong person."],
  ['A windfall', 'event', 'Something valuable turns up, and two people see it at the same moment.'],
  ['Lights out', 'event', 'For this hour the light fails (or whatever people here rely on), and nobody can see who does what.'],
  ['A message', 'event', 'A message arrives for one of them, from someone they thought was gone for good.'],
  ['A feast', 'event', 'Tonight there is food and drink for everyone, and tongues loosen.'],
  ['Doubt', 'whisper', 'What if the person I trust most has been lying to me all along?'],
  ['Courage', 'whisper', 'Enough waiting. Say it out loud today, in front of everyone.'],
  ['Mercy', 'whisper', 'I could forgive them. Nobody would have to know why.'],
];
$('god-ideas').append(
  ...GOD_IDEAS.map(([label, kind, text]) => {
    const b = el('button', label);
    b.type = 'button';
    b.title = text;
    b.addEventListener('click', () => {
      $('god-kind').value = kind;
      godForm();
      $('god-text').value = text;
      $('god-text').focus();
    });
    return b;
  }),
);
$('god-kind').addEventListener('change', godForm);
$('god-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const ok = await admin('intervene', {
    kind: $('god-kind').value,
    target: $('god-target').hidden ? '' : $('god-target').value,
    amount: Number($('god-amount').value),
    text: $('god-text').value,
    now: $('god-now').checked,
    ...($('god-kind').value === 'thing'
      ? { opens: $('god-opens').value === 'nothing' ? '' : $('god-opens').value, keeps: $('god-keeps').value === 'nothing' ? '' : $('god-keeps').value, hidden: $('god-hidden').checked }
      : {}),
  });
  if (ok) $('god-text').value = '';
});

async function load() {
  render(await api(API));
  if (ADMIN && state?.me?.admin) loadHealth();
}

/** For admins: how the world is doing, in a few flags and numbers, and what the check says of its bible. */
async function loadHealth() {
  let h;
  try {
    h = await api(`${API}/health`);
  } catch {
    return; // an older Worker, or no world yet: the panel stays hidden
  }
  if (!h?.flags) return;
  $('health').hidden = false;
  $('health-flags').replaceChildren(...(h.flags.length ? h.flags.map((f) => el('li', f, 'flag')) : [el('li', `Nothing to flag in the last ${h.hours.told} told hours.`, 'fine')]));
  const pct = (x) => `${Math.round(x * 100)}%`;
  const sizes = Object.entries(h.feelings.bySize).map(([size, n]) => `${n} by ${size}`).join(', ');
  const kinds = Object.entries(h.cost.byKind).sort((a, b) => b[1].usd - a[1].usd).map(([kind, c]) => `${kind} $${c.usd.toFixed(2)}`).join(', ');
  const rows = [
    ['Looked at', `the last ${h.hours.looked} of ${h.hours.total} hours (${h.hours.told} told, the rest slept through)`],
    ['Refused by the rules', `${h.refusals.refused} of ${h.refusals.sent} changes (${pct(h.refusals.share)})${h.refusals.why.length ? `: ${h.refusals.why.map((w) => `${w.why} ×${w.n}`).join(', ')}` : ''}`],
    ['Standing still', `${pct(h.pacing.quietShare)} of told hours changed little; ${h.pacing.quietNow} in a row now`],
    ['Feelings', h.feelings.moves ? `${h.feelings.moves} changes (${sizes}); ${Object.entries(h.feelings.byAspect).map(([a, n]) => `${a} ${n}`).join(', ')}` : 'no changes'],
    ['Getting about', `${h.movement.perToldHour} moves a told hour; ${h.movement.alive} alive in ${h.movement.places} places, the biggest group ${h.movement.biggestGroup}`],
    ['Talk', h.talk?.scenes ? `${h.talk.lines} lines in ${h.talk.scenes} conversations (${h.talk.perToldHour} a told hour, the longest ${h.talk.longest}); ${h.talk.cut} cut short by the limits` : 'no conversations yet'],
    ...(h.things?.length ? [['Things there is only one of', h.things.join('; ')]] : []),
    ['Supplies', h.supplies.length ? h.supplies.map((s) => `${s.what}: about ${s.days} days`).join('; ') : 'nothing that people live on'],
    ['Dead', h.dead.join(', ') || 'nobody'],
    ['No plan for today', h.goals.noPlan.join(', ') || 'nobody'],
    ['Long-term goal changed', h.goals.changed.join(', ') || 'nobody yet'],
    ['Cost so far', `$${h.cost.total.toFixed(2)} (${kinds || 'nothing'}); $${h.cost.perToldHour.toFixed(3)} a told hour for the narrator, the minds and their talk`],
  ];
  $('health-numbers').replaceChildren(...rows.flatMap(([k, v]) => [el('dt', k), el('dd', v)]));
  const seeding = h.check.atSeeding;
  const dry = h.check.dry;
  const died = dry.deaths.map((d) => `${d.name} dies${d.cause ? ` of ${d.cause}` : ''} ${d.hour} hours in`).join('; ');
  $('health-check').replaceChildren(
    ...h.check.fix.map((x) => el('li', `Worth putting right: ${x}`, 'flag')),
    ...h.check.notes.map((x) => el('li', x)),
    ...(seeding?.revised?.length ? [el('li', `At seeding the bible went back to its author once, for: ${seeding.revised.join(' ')}`)] : []),
    el('li', `The first ${dry.hours} hours with nobody doing anything: ${died || 'nobody dies'}.`),
  );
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
  if (REPLAY || live || document.hidden) return;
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
        : action === 'paint' || action === 'repaint'
          ? `Painted ${result.painted} picture${result.painted === 1 ? '' : 's'}${result.status.picturesMissing ? `, ${result.status.picturesMissing} to go (${action === 'repaint' ? 'press Paint' : 'press again'}, or they come with the next hours)` : ''}.`
          : action === 'map'
            ? 'A new map is drawn: see the 3D view, and The world.'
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
    if (action === 'repaint' && !confirm('Paint every portrait and place again, in today\'s style? About $0.06 a picture; the old ones stay until the new ones arrive.')) return;
    admin(action, action === 'speed' ? { tickMinutes: Number($('speed').value) } : {});
  }),
);

$('seed-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const seed = $('seed').value.trim() || $('seed').placeholder;
  if (!confirm(`Start a new world from "${seed}"? This one is replaced.`)) return;
  admin('seed', { seed, narrator: $('narrator').value, tickMinutes: Number($('seed-minutes').value), pictures: $('seed-pictures').checked });
});

// A world from a whole-world file takes the place of the one here.
$('world-file')?.addEventListener('change', async (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const mb = (file.size / 1e6).toFixed(file.size < 1e7 ? 1 : 0);
  const here = state?.bible ? `"${state.bible.title}" (${state.status.ticks} hours)` : null;
  if (file.size > 95e6) return void ($('admin-message').textContent = `That file is ${mb} MB; Cloudflare takes at most 100 MB in one go. Download it without the flight recorder.`);
  if (!confirm(`Continue the world in ${file.name} here?${here ? ` It replaces ${here}, which can't be brought back unless you have downloaded it.` : ''}`)) return;
  $('admin-message').textContent = `Sending ${mb} MB…`;
  try {
    const response = await fetch(`${API}/import`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file });
    const result = await response.json().catch(() => ({ error: `The site answered ${response.status}.` }));
    if (!response.ok || result.error) throw new Error(result.error ?? `The site answered ${response.status}.`);
    const { title, hours, pictures } = result.loaded;
    await load().catch(() => {});
    $('admin-message').textContent = `"${title}" is here, at hour ${hours}, with ${pictures} picture${pictures === 1 ? '' : 's'}. It is paused: press Resume to carry on.`;
  } catch (error) {
    $('admin-message').textContent = `Not loaded, and nothing here has changed: ${error.message}`;
  }
});

setInterval(() => {
  if (!state) return;
  showStatus(state.status);
  tickNextHour();
}, 1000);

// A replay: the world comes from a pack, chosen here, dropped on the page, or named in the address
// (?replay=/a/file/on/this/site.zip).
async function openReplay(buffer) {
  const { readZip } = await import('/sim/zip.js');
  const files = readZip(buffer);
  const read = async (name) => {
    if (!files.has(name)) throw new Error('This zip is not a replay pack');
    return JSON.parse(await files.get(name).text());
  };
  const about = await read('replay.json');
  if (about.format !== 'mixednuts-replay') throw new Error('This zip is not a replay pack');
  if (about.version > 1) throw new Error('This replay pack is from a newer mixednuts than this page');
  const [world, rows, told] = await Promise.all([read('world.json'), read('timeline.json'), read('hours.json')]);
  for (const url of pack?.urls.values() ?? []) URL.revokeObjectURL(url);
  const urls = new Map();
  for (const p of about.pictures ?? []) {
    // Pictures only: a pack is a file from anywhere.
    if (!files.has(p.file) || !['image/webp', 'image/png', 'image/jpeg'].includes(p.mime)) continue;
    urls.set(Number(p.id), URL.createObjectURL(new Blob([await files.get(p.file).bytes()], { type: p.mime })));
  }
  pack = {
    about,
    urls,
    timeline: rows,
    hours: new Map(told.map((t) => [t.n, t])),
    // Every hour is in the pack: the list of hours shows them all, newest first.
    view: { ...world, ticks: [...told].reverse(), me: { admin: about.view === 'secrets' } },
  };
  timelineWorld = null;
  hours.clear();
  document.querySelector('main').hidden = false;
  $('replay-bar').classList.add('open');
  $('replay-what').textContent = `${about.title}: ${about.hours} hours${about.view === 'secrets' ? ', with what everyone thought and felt' : ''}. Press Play under the scene, or drag across the hours.`;
  await load();
  await setScene(sceneMode);
  // From the beginning.
  if (rows.length) timeline.select(rows[0].n);
}
async function openReplayFrom(getBuffer) {
  const message = $('replay-message');
  message.textContent = 'Opening…';
  try {
    await openReplay(await getBuffer());
    message.textContent = '';
  } catch (error) {
    message.textContent = `Couldn't open it: ${error.message}.`;
  }
}

if (REPLAY) {
  document.querySelector('main').hidden = true;
  $('replay-bar').hidden = false;
  $('status').textContent = 'Replay';
  $('replay-file').addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (file) openReplayFrom(() => file.arrayBuffer());
  });
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file) openReplayFrom(() => file.arrayBuffer());
  });
  const from = new URLSearchParams(location.search).get('replay');
  // A file on this site only.
  if (from && /^\/(?!\/)/.test(from)) {
    openReplayFrom(async () => {
      const response = await fetch(from);
      if (!response.ok) throw new Error(`no file there (${response.status})`);
      return response.arrayBuffer();
    });
  }
} else {
  load()
    .then(() => setScene(sceneMode))
    .then(connect)
    .catch((error) => ($('status').textContent = `Couldn't load the world: ${error.message}`));
}
