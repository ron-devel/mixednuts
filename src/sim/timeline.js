// The timeline: every hour of the world as a bar (taller when more happened, marked when it has a picture),
// a scrubber to go back to any hour, the turning points, and play to watch the story again. Choosing an hour
// tells the page (onSelect), which shows the world as it was then. Text is always set as text.
window.SimTimeline = (() => {
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, attrs = {}, text) => {
    const node = tag.startsWith('svg:') ? document.createElementNS(SVG, tag.slice(4)) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    if (text != null) node.textContent = text;
    return node;
  };
  const HOURS_A_DAY = 24;
  const TURNING_POINTS = 8;
  const PLAY_MS = 900;

  function create(root, { onSelect }) {
    let rows = [];
    let viewing = null; // an hour's number, or null: now (live)
    let playing = null;

    const label = make('div', { class: 'tl-label' });
    const summary = make('p', { class: 'tl-summary' });
    const play = make('button', { type: 'button', class: 'tl-play' }, 'Play');
    const live = make('button', { type: 'button', class: 'tl-live' }, 'Now');
    const head = make('div', { class: 'tl-head' });
    head.append(label, play, live);
    const bars = make('svg:svg', { class: 'tl-bars', preserveAspectRatio: 'none', role: 'presentation' });
    const days = make('div', { class: 'tl-days' });
    const range = make('input', { type: 'range', class: 'tl-range', min: 1, max: 1, value: 1, 'aria-label': 'Hour of the world' });
    const points = make('div', { class: 'tl-points' });
    const legend = make('p', { class: 'tl-legend' });
    legend.append(
      'Each bar is an hour, taller when more changed in it (feelings, belongings, goals, deadlines, deaths). ',
      make('span', { class: 'tl-key moment' }),
      ' an hour with a picture. ',
      make('span', { class: 'tl-key god' }),
      ' the gods stepped in. Drag across the bars, or Play, to watch it again.',
    );
    root.replaceChildren(head, summary, bars, days, range, points, legend);

    const select = (n, { quiet = false } = {}) => {
      const last = rows.at(-1)?.n ?? 0;
      viewing = n == null || n >= last ? null : Math.max(rows[0]?.n ?? 1, n);
      if (viewing == null && playing) stop();
      draw();
      if (!quiet) onSelect(viewing, rowOf(viewing));
    };
    const rowOf = (n) => (n == null ? null : rows.find((r) => r.n === n) ?? null);
    const stop = () => {
      clearInterval(playing);
      playing = null;
      play.textContent = 'Play';
    };

    play.addEventListener('click', () => {
      if (playing) return stop();
      if (viewing == null) select(rows[0]?.n ?? 1); // from the start
      play.textContent = 'Pause';
      playing = setInterval(() => select((viewing ?? rows.at(-1).n) + 1), PLAY_MS);
    });
    live.addEventListener('click', () => {
      stop();
      select(null);
    });
    range.addEventListener('input', () => {
      stop();
      select(Number(range.value));
    });
    const fromPointer = (event) => {
      const box = bars.getBoundingClientRect();
      const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
      const first = rows[0]?.n ?? 1;
      const last = rows.at(-1)?.n ?? 1;
      return Math.round(first + share * (last - first));
    };
    bars.addEventListener('pointerdown', (event) => {
      stop();
      bars.setPointerCapture(event.pointerId);
      select(fromPointer(event));
    });
    bars.addEventListener('pointermove', (event) => {
      if (bars.hasPointerCapture(event.pointerId)) select(fromPointer(event));
    });

    /** The few hours that mattered most, at least half a day apart, in order. */
    function turningPoints() {
      const picked = [];
      for (const r of [...rows].sort((a, b) => b.salience - a.salience)) {
        if (r.salience <= 0 || picked.length >= TURNING_POINTS) break;
        if (picked.every((p) => Math.abs(p.n - r.n) >= HOURS_A_DAY / 2)) picked.push(r);
      }
      return picked.sort((a, b) => a.n - b.n);
    }

    function draw() {
      if (!rows.length) {
        root.hidden = true;
        return;
      }
      root.hidden = false;
      const first = rows[0].n;
      const last = rows.at(-1).n;
      const span = Math.max(1, last - first + 1);
      const top = Math.max(1, ...rows.map((r) => r.salience));
      bars.setAttribute('viewBox', `0 0 ${span} 100`);
      bars.replaceChildren(
        ...rows.map((r) => {
          // Square root, so a quiet hour still shows next to a dramatic one.
          const h = r.salience > 0 ? 8 + 92 * Math.sqrt(r.salience / top) : 3;
          const rect = make('svg:rect', { x: r.n - first + 0.1, y: 100 - h, width: 0.8, height: h, class: `${r.moment ? 'moment' : ''}${r.n === viewing ? ' on' : ''}` });
          rect.append(make('svg:title', {}, `${r.clock}: ${r.headline}${r.summary ? `\n${r.summary}` : ''}`));
          return rect;
        }),
        // A mark above the hours the gods touched.
        ...rows
          .filter((r) => r.gods?.length)
          .map((r) => {
            const mark = make('svg:rect', { x: r.n - first, y: 0, width: 1, height: 7, class: 'god' });
            mark.append(make('svg:title', {}, `${r.clock}: sent by the gods: ${r.gods.map((g) => g.text || `${g.target} ${g.amount}`).join('; ')}`));
            return mark;
          }),
        make('svg:rect', { x: (viewing ?? last) - first, y: 0, width: 1, height: 100, class: 'cursor' }),
      );
      // Day marks under the bars.
      days.replaceChildren(
        ...rows
          .filter((r) => r.n === first || r.clock.includes(', 00:00'))
          .map((r) => {
            const mark = make('span', {}, r.clock.split(',')[0]);
            mark.style.left = `${(100 * (r.n - first)) / span}%`;
            return mark;
          }),
      );
      range.min = first;
      range.max = last;
      range.value = viewing ?? last;
      const shown = rowOf(viewing) ?? rows.at(-1);
      label.textContent = viewing == null ? `Now · ${shown.clock} · ${shown.headline}` : `${shown.clock} · ${shown.headline}`;
      summary.textContent = shown.summary ?? '';
      live.disabled = viewing == null;
      points.replaceChildren(
        make('span', { class: 'tl-points-label' }, 'Turning points:'),
        ...turningPoints().map((r) => {
          const b = make('button', { type: 'button', class: r.n === viewing ? 'on' : '', title: r.summary ?? '' }, `${r.clock.replace(/ \(.*\)/, '')} · ${r.headline}`);
          b.addEventListener('click', () => {
            stop();
            select(r.n);
          });
          return b;
        }),
      );
    }

    return {
      /** All the hours (a new world, or the first load). */
      set(all) {
        rows = all;
        if (viewing != null && !rowOf(viewing)) viewing = null;
        draw();
      },
      /** New hours as they come; while watching now, the view follows. */
      append(more) {
        const known = new Set(rows.map((r) => r.n));
        rows = [...rows, ...more.filter((r) => !known.has(r.n))].sort((a, b) => a.n - b.n);
        draw();
      },
      get last() {
        return rows.at(-1)?.n ?? 0;
      },
      get viewing() {
        return viewing;
      },
      rowOf,
      select,
    };
  }

  return { create };
})();
