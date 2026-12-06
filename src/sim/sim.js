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

function tickItem(tick, isNew = false) {
  const li = el('li', null, isNew ? 'new' : '');
  li.dataset.n = tick.n;
  li.append(el('div', `${tick.clock} · dice ${tick.roll}/20`, 'when'), el('h3', tick.headline));
  for (const paragraph of String(tick.prose).split(/\n\s*\n/)) li.append(el('p', paragraph.trim()));
  return li;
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
    status.state === 'running' ? `Running, next hour in ${inMinutes(status.nextTickAt)}` : 'Paused',
    `${status.ticks} hours so far`,
    status.narrator === 'claude' ? 'narrated by Claude' : 'placeholder narrator',
  ];
  if (state?.me?.admin) parts.push(`today $${status.spentTodayUsd.toFixed(3)} of $${status.budgetUsd}`);
  $('status').textContent = parts.join(' · ');
  if (state?.me?.admin && document.activeElement !== $('speed')) $('speed').value = status.tickMinutes;
}

function render(view) {
  state = view;
  const { bible } = view;
  document.title = `${bible.title} · ${document.title.replace(/^.*· /, '')}`;
  $('title').textContent = bible.title;
  $('premise').textContent = bible.premise;
  $('places').replaceChildren(...bible.places.map((p) => el('li', `${p.name}: ${p.description}`)));
  $('people').replaceChildren(
    ...bible.characters.map((c) => {
      const li = el('li', `${c.name}, ${c.role}. ${c.personality ?? ''} Wants: ${c.goal ?? ''}`);
      if (c.secret) li.append(el('span', ` Secret: ${c.secret}`, 'secret'));
      return li;
    }),
  );
  $('ticks').replaceChildren(...view.ticks.map((t) => tickItem(t)));
  $('admin').hidden = !view.me.admin;
  if (view.me.admin) {
    $('calls').replaceChildren(
      ...(view.recentCalls ?? []).map((c) =>
        el('li', `${c.at.slice(11, 19)} ${c.purpose} t${c.tick} ${c.model} ${c.ms ?? '?'}ms in ${c.input_tokens} out ${c.output_tokens} $${(c.cost_usd ?? 0).toFixed(4)}${c.error ? ` ERROR ${c.error}` : ''}`),
      ),
    );
    $('events').replaceChildren(...(view.recentEvents ?? []).map((e) => el('li', `${e.at.slice(11, 19)} ${e.kind}: ${e.detail}`)));
  }
  showStatus(view.status);
}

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
    if (message.type === 'tick') addTick(message.tick);
    if (message.type === 'status') showStatus(message.status);
    if (message.type === 'world') load();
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
    view.ticks.filter((t) => t.n > shown).reverse().forEach((t) => addTick(t));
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
    $('admin-message').textContent = action === 'tick' && !result.tick ? 'No tick (see the flight recorder).' : 'Done.';
    await load();
  } catch (error) {
    $('admin-message').textContent = error.message;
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
  admin('seed', { seed, narrator: $('narrator').value, tickMinutes: Number($('seed-minutes').value) });
});

setInterval(() => state && showStatus(state.status), 1000);
load()
  .then(connect)
  .catch((error) => ($('status').textContent = `Couldn't load the world: ${error.message}`));
