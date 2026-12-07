// The world in 2D: a plan of its places with everyone's portrait in the room they're in (moving when they move),
// and, for admins, the web of what everyone feels about everyone else. Plain DOM and SVG, no libraries.
// Text from the world is always set as text, never as HTML.
window.SimViews = (() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs = {}, text) => {
    const node = tag.startsWith('svg:') ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text != null) node.textContent = text;
    return node;
  };
  const initials = (name) =>
    name
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
  const pictureUrl = (id) => window.simPictureUrl(id); // from the world, or in a replay from the pack

  // The map.

  const TOKEN = 44; // a portrait on the map, with its gap
  const tokens = new Map(); // name -> element, kept between renders so a move can glide
  let mapRoot = null;
  let lastView = null;

  /** Rooms in the bible's order (and "Elsewhere" for anyone at a place the bible doesn't list). */
  function roomsOf(view) {
    const names = view.bible.places.map((p) => p.name);
    const stray = Object.values(view.state.characters).some((c) => !names.includes(c.location));
    return stray ? [...view.bible.places, { name: 'Elsewhere', description: '' }] : view.bible.places;
  }

  let mapPick = null;
  let focusedRoom = null; // a room clicked: shown across the whole map
  function map(root, view, onPick) {
    lastView = view;
    mapPick = onPick;
    if (mapRoot !== root) {
      mapRoot = root;
      root.addEventListener('click', () => mapPick?.(null)); // a click on nothing
      root.replaceChildren(make('div', { class: 'rooms' }), make('div', { class: 'tokens' }));
      new ResizeObserver(() => place(false)).observe(root);
    }
    const rooms = roomsOf(view);
    const roomsEl = root.querySelector('.rooms');
    const known = view.bible.places.map((p) => p.name);
    roomsEl.replaceChildren(
      ...rooms.map((p) => {
        const room = make('div', { class: `room${focusedRoom === p.name ? ' focus' : ''}`, title: p.description ?? '' });
        room.dataset.place = p.name;
        room.addEventListener('click', () => focusRoom(focusedRoom === p.name ? null : p.name));
        const picture = view.pictures?.place?.[p.name];
        if (picture) room.style.backgroundImage = `url(${pictureUrl(picture)})`;
        const here = Object.values(view.state.characters).filter((c) => (known.includes(p.name) ? c.location === p.name : !known.includes(c.location)));
        room.append(make('div', { class: 'room-name' }, p.name), make('div', { class: 'room-count' }, here.length ? String(here.length) : ''));
        return room;
      }),
    );

    // One token per person; people who left the world go.
    const layer = root.querySelector('.tokens');
    for (const [name, token] of tokens) if (!view.state.characters[name]) (token.remove(), tokens.delete(name));
    for (const [name, c] of Object.entries(view.state.characters)) {
      let token = tokens.get(name);
      if (!token) {
        token = make('button', { class: 'token', type: 'button' });
        token.dataset.name = name;
        token.addEventListener('click', (event) => {
          event.stopPropagation();
          mapPick?.(name);
        });
        tokens.set(name, token);
        layer.append(token);
      }
      const portrait = view.pictures?.portrait?.[name];
      const face = portrait ? make('img', { src: pictureUrl(portrait), alt: '' }) : make('span', { class: 'initials' }, initials(name));
      if (token.dataset.portrait !== String(portrait ?? '')) {
        token.replaceChildren(face, make('span', { class: 'token-name' }, name.split(/\s+/)[0]));
        token.dataset.portrait = String(portrait ?? '');
      }
      token.classList.toggle('asleep', c.status === 'asleep');
      token.classList.toggle('gone', c.status === 'dead');
      token.title = `${name} · ${c.status === 'awake' ? c.mood : c.status} · at ${c.location}`;
      token.setAttribute('aria-label', token.title);
    }
    requestAnimationFrame(() => place(true));
  }

  /** Puts every token in its room, in rows below the room's name. `glide`: animate from where it was. */
  function place(glide) {
    if (!mapRoot || !lastView) return;
    mapRoot.classList.toggle('glide', glide && mapRoot.dataset.placed === 'yes');
    const known = lastView.bible.places.map((p) => p.name);
    const byRoom = {};
    for (const [name, c] of Object.entries(lastView.state.characters)) {
      const room = known.includes(c.location) ? c.location : 'Elsewhere';
      (byRoom[room] ??= []).push(name);
    }
    const rooms = [...mapRoot.querySelectorAll('.room')];
    // First make each room tall enough for its people, then place them (heights move the rooms below).
    const perRowOf = (room) => Math.max(1, Math.floor((room.clientWidth - 12) / TOKEN));
    for (const room of rooms) {
      const rows = Math.ceil((byRoom[room.dataset.place] ?? []).length / perRowOf(room));
      room.style.minHeight = `${Math.max(room.classList.contains('focus') ? 240 : 110, 40 + rows * (TOKEN + 12))}px`;
    }
    for (const room of rooms) {
      const names = (byRoom[room.dataset.place] ?? []).sort();
      const perRow = perRowOf(room);
      names.forEach((name, i) => {
        const x = room.offsetLeft + 8 + (i % perRow) * TOKEN;
        const y = room.offsetTop + 30 + Math.floor(i / perRow) * (TOKEN + 12);
        const token = tokens.get(name);
        // Someone new appears where they are; only moves glide.
        if (!token.style.transform) token.style.transition = 'none';
        token.style.transform = `translate(${x}px, ${y}px)`;
        if (token.style.transition) requestAnimationFrame(() => requestAnimationFrame(() => (token.style.transition = '')));
      });
    }
    mapRoot.dataset.placed = 'yes';
  }

  // The web of feelings (admins: feelings are private).

  /** Fixed order: each aspect keeps its colour whatever else is shown. */
  const ASPECTS = ['trust', 'resentment', 'affection', 'jealousy', 'attraction'];
  const MIN_STRENGTH = 2;

  /** Every non-zero feeling, and per direction the strongest one (the line drawn). */
  function feelingsOf(view) {
    const lines = [];
    for (const [from, c] of Object.entries(view.state.characters)) {
      for (const [to, f] of Object.entries(c.feelings ?? {})) {
        const all = ASPECTS.filter((a) => f[a]).map((a) => ({ aspect: a, value: f[a] }));
        if (!all.length || !view.state.characters[to]) continue;
        const top = all.reduce((a, b) => (Math.abs(b.value) > Math.abs(a.value) ? b : a));
        lines.push({ from, to, all, top });
      }
    }
    return lines;
  }
  const signed = (n) => (n > 0 ? `+${n}` : String(n));
  const describe = (line) => `${line.from} → ${line.to}: ${line.all.map((f) => `${f.aspect} ${signed(f.value)}`).join(', ')}`;

  function web(root, listRoot, legendRoot, view) {
    const names = Object.keys(view.state.characters);
    const size = 560;
    const centre = size / 2;
    const radius = names.length > 1 ? 200 : 0;
    const node = 28;
    const at = Object.fromEntries(
      names.map((name, i) => {
        const angle = -Math.PI / 2 + (2 * Math.PI * i) / names.length;
        return [name, { x: centre + radius * Math.cos(angle), y: centre + radius * Math.sin(angle) }];
      }),
    );
    const svg = make('svg:svg', { viewBox: `0 0 ${size} ${size}`, class: 'web-svg', role: 'img', 'aria-label': 'Who feels what about whom' });
    const defs = make('svg:defs');
    for (const aspect of ASPECTS) {
      const marker = make('svg:marker', { id: `arrow-${aspect}`, viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto-start-reverse' });
      marker.append(make('svg:path', { d: 'M0,0 L10,5 L0,10 z', class: `fill-${aspect}` }));
      defs.append(marker);
    }
    svg.append(defs);

    const lines = feelingsOf(view);
    const edges = make('svg:g', { class: 'edges' });
    for (const line of lines.filter((l) => Math.abs(l.top.value) >= MIN_STRENGTH)) {
      const a = at[line.from];
      const b = at[line.to];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy) || 1;
      const [ux, uy] = [dx / length, dy / length];
      // Bend to the right of the direction of travel, so A→B and B→A are two arcs.
      const bend = length * 0.14;
      const control = { x: (a.x + b.x) / 2 - uy * bend, y: (a.y + b.y) / 2 + ux * bend };
      const start = { x: a.x + ux * node, y: a.y + uy * node };
      const end = { x: b.x - ux * (node + 4), y: b.y - uy * (node + 4) };
      const d = `M${start.x},${start.y} Q${control.x},${control.y} ${end.x},${end.y}`;
      const g = make('svg:g', { class: 'edge' });
      g.dataset.from = line.from;
      g.dataset.to = line.to;
      const width = Math.min(6, 1 + Math.abs(line.top.value) * 0.5);
      g.append(
        make('svg:path', { d, class: `line stroke-${line.top.aspect}${line.top.value < 0 ? ' against' : ''}`, 'stroke-width': width, 'marker-end': `url(#arrow-${line.top.aspect})` }),
        make('svg:path', { d, class: 'hit' }),
      );
      g.append(make('svg:title', {}, describe(line)));
      edges.append(g);
    }
    svg.append(edges);

    const nodes = make('svg:g', { class: 'nodes' });
    names.forEach((name, i) => {
      const { x, y } = at[name];
      const g = make('svg:g', { class: 'node', tabindex: 0 });
      g.dataset.name = name;
      const portrait = view.pictures?.portrait?.[name];
      g.append(make('svg:circle', { cx: x, cy: y, r: node + 2, class: 'ring' }));
      if (portrait) {
        const clip = make('svg:clipPath', { id: `face-${i}` });
        clip.append(make('svg:circle', { cx: x, cy: y, r: node }));
        defs.append(clip);
        g.append(make('svg:image', { href: pictureUrl(portrait), x: x - node, y: y - node, width: node * 2, height: node * 2, 'clip-path': `url(#face-${i})`, preserveAspectRatio: 'xMidYMid slice' }));
      } else {
        g.append(make('svg:circle', { cx: x, cy: y, r: node, class: 'blank' }), make('svg:text', { x, y: y + 5, class: 'initials' }, initials(name)));
      }
      const below = y > centre + 10 || Math.abs(y - centre) <= 10;
      g.append(make('svg:text', { x, y: below ? y + node + 18 : y - node - 10, class: 'label' }, name));
      g.append(make('svg:title', {}, name));
      const focus = (on) => {
        svg.classList.toggle('focused', on);
        for (const e of edges.children) e.classList.toggle('lit', on && (e.dataset.from === name || e.dataset.to === name));
      };
      g.addEventListener('mouseenter', () => focus(true));
      g.addEventListener('mouseleave', () => focus(false));
      g.addEventListener('focus', () => focus(true));
      g.addEventListener('blur', () => focus(false));
      nodes.append(g);
    });
    svg.append(nodes);
    root.replaceChildren(svg);

    legendRoot.replaceChildren(
      ...ASPECTS.map((a) => {
        const item = make('span', { class: 'key' });
        item.append(make('span', { class: `swatch bg-${a}` }), a);
        return item;
      }),
      make('span', { class: 'key-note' }, `Web: an arrow from who feels it to whom it is about, as wide as it is strong, dashed for the opposite (distrust, dislike); only the strongest feeling each way, from ±${MIN_STRENGTH}. Matrix: every feeling, a bar up for it and down for its opposite, full at ±${MAX_FEELING}.`),
    );
    const sorted = [...lines].sort((x, y) => x.from.localeCompare(y.from) || Math.abs(y.top.value) - Math.abs(x.top.value));
    listRoot.replaceChildren(...(sorted.length ? sorted.map((l) => make('li', {}, describe(l))) : [make('li', {}, 'No feelings yet.')]));
  }

  /**
   * The same feelings as a matrix: a row for who feels, a column for about whom, and in each cell a small bar
   * per feeling (up for the feeling, down for its opposite), so every pair and every feeling is visible at once.
   */
  const MAX_FEELING = 10;
  function matrix(root, view) {
    const names = Object.keys(view.state.characters);
    const table = make('table', { class: 'matrix' });
    const head = make('tr');
    head.append(make('th', { class: 'corner' }, 'feels → about'), ...names.map((n) => make('th', { scope: 'col' }, n.split(/\s+/)[0])));
    table.append(head);
    for (const from of names) {
      const row = make('tr');
      row.append(make('th', { scope: 'row' }, from));
      for (const to of names) {
        const cell = make('td');
        if (from === to) {
          cell.className = 'self';
          row.append(cell);
          continue;
        }
        const f = view.state.characters[from].feelings?.[to] ?? {};
        const shown = ASPECTS.filter((a) => f[a]);
        const svg = make('svg:svg', { viewBox: `0 0 ${ASPECTS.length * 8} 40`, class: 'cell', role: 'img', 'aria-label': shown.length ? describe({ from, to, all: shown.map((a) => ({ aspect: a, value: f[a] })) }) : `${from} → ${to}: nothing yet` });
        svg.append(make('svg:line', { x1: 0, x2: ASPECTS.length * 8, y1: 20, y2: 20, class: 'axis' }));
        ASPECTS.forEach((a, i) => {
          const v = Math.max(-MAX_FEELING, Math.min(MAX_FEELING, f[a] ?? 0));
          if (!v) return;
          const h = Math.max(2, (Math.abs(v) / MAX_FEELING) * 19);
          svg.append(make('svg:rect', { x: i * 8 + 1, y: v > 0 ? 20 - h : 20, width: 6, height: h, rx: 1, class: `fill-${a}` }));
        });
        svg.append(make('svg:title', {}, svg.getAttribute('aria-label')));
        cell.append(svg);
        row.append(cell);
      }
      table.append(row);
    }
    root.replaceChildren(table);
  }

  /** Makes one room big (or none: `null`), and moves everyone to fit. */
  function focusRoom(name) {
    focusedRoom = name;
    for (const room of mapRoot?.querySelectorAll('.room') ?? []) room.classList.toggle('focus', room.dataset.place === name);
    requestAnimationFrame(() => place(true));
  }

  /** Where someone's token is on the page (client pixels, its top middle), or null. */
  function tokenAt(name) {
    const token = tokens.get(name);
    if (!token || !token.isConnected || !mapRoot?.offsetParent) return null;
    const box = token.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top };
  }

  return { map, web, matrix, tokenAt, focusRoom };
})();
