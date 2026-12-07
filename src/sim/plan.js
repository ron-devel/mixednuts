// The world's map: a rough plan drawn in text by the model that wrote the bible, read here into a grid. Used by
// the Worker (to check a map before keeping it) and by the 3D scene (to build the world from it).
//
//   AAAA....BB        A, B, C: a block of cells per place, by its position in the bible's list of places
//   AAAA....BB        .        ground people walk on between places (a corridor, a deck, a path)
//   ..........        ~        water
//   ..CC~~~~~~        (space)  nothing

export const PLAN_COLS = 36;
export const PLAN_ROWS = 18;
export const letterOf = (index) => String.fromCharCode(65 + index);

const key = (x, y) => `${x},${y}`;
const AROUND = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** The cells that can be reached from `start` over cells `walkable` says yes to. */
function flood(start, walkable) {
  const seen = new Set([key(...start)]);
  const queue = [start];
  for (const [x, y] of queue) {
    for (const [dx, dy] of AROUND) {
      const next = [x + dx, y + dy];
      if (seen.has(key(...next)) || !walkable(...next)) continue;
      seen.add(key(...next));
      queue.push(next);
    }
  }
  return queue;
}

/**
 * Reads a map. `placeNames`: the bible's places, in order (A is the first).
 * Gives { ok, problems, cols, rows, at(x, y), walkable(x, y), places: { name: { letter, cells, centre, mid, x0, y0, x1, y1 } } }.
 * `at` gives a place's name, '.', '~' or ''. `ok` is false when the map can't be used (a place is missing, or it
 * is too big); `problems` also lists what could be better (a place in two pieces, a place nobody can walk to).
 */
export function readPlan(map, placeNames) {
  const problems = [];
  let lines = String(map ?? '')
    .replace(/\r/g, '')
    .replace(/\t/g, '    ')
    .split('\n')
    .filter((line) => !line.trim().startsWith('```'))
    .map((line) => line.trimEnd());
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  lines = lines.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
  const rows = lines.length;
  const cols = Math.max(0, ...lines.map((l) => l.length));
  const letters = new Map(placeNames.map((name, i) => [letterOf(i), name]));
  const at = (x, y) => {
    const ch = lines[y]?.[x] ?? ' ';
    return letters.get(ch) ?? (ch === '.' || ch === '~' ? ch : '');
  };
  const walkable = (x, y) => {
    const c = at(x, y);
    return c !== '' && c !== '~';
  };
  if (!rows) problems.push('The map is empty.');
  if (cols > PLAN_COLS || rows > PLAN_ROWS) problems.push(`The map is ${cols} wide and ${rows} tall; at most ${PLAN_COLS} by ${PLAN_ROWS}.`);
  let ok = rows > 0 && cols <= PLAN_COLS && rows <= PLAN_ROWS;

  const places = {};
  for (const [letter, name] of letters) {
    const all = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (at(x, y) === name) all.push([x, y]);
    if (!all.length) {
      problems.push(`${letter} (${name}) is not on the map.`);
      ok = false;
      continue;
    }
    // A place drawn in several pieces keeps its largest.
    const left = new Set(all.map((c) => key(...c)));
    let cells = [];
    let pieces = 0;
    for (const cell of all) {
      if (!left.has(key(...cell))) continue;
      const piece = flood(cell, (x, y) => at(x, y) === name);
      for (const c of piece) left.delete(key(...c));
      pieces++;
      if (piece.length > cells.length) cells = piece;
    }
    if (pieces > 1) problems.push(`${letter} (${name}) is drawn in ${pieces} separate pieces; make it one block.`);
    const xs = cells.map((c) => c[0]);
    const ys = cells.map((c) => c[1]);
    const mean = [xs.reduce((a, b) => a + b, 0) / cells.length, ys.reduce((a, b) => a + b, 0) / cells.length];
    // The middle: the place's own cell nearest to the middle of its cells (an L-shaped room's middle is outside it).
    const centre = cells.reduce((best, c) => (Math.hypot(c[0] - mean[0], c[1] - mean[1]) < Math.hypot(best[0] - mean[0], best[1] - mean[1]) ? c : best));
    // Where people gather: the true middle when it lies inside the place, else that cell.
    const inside = cells.some((c) => c[0] === Math.round(mean[0]) && c[1] === Math.round(mean[1]));
    places[name] = { letter, cells, centre, mid: inside ? mean : centre, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  }

  const names = Object.keys(places);
  if (ok && names.length > 1) {
    const reached = new Set(flood(places[names[0]].centre, walkable).map((c) => key(...c)));
    for (const name of names.slice(1)) {
      if (!reached.has(key(...places[name].centre))) problems.push(`${places[name].letter} (${name}) can't be walked to from ${places[names[0]].letter}: join them with dots.`);
    }
  }
  return { ok, problems, cols, rows, at, walkable, places };
}

/** The cells to walk over from one cell to another (both included), or null when there is no way. */
export function routeOn(plan, from, to) {
  if (!plan.walkable(...from) || !plan.walkable(...to)) return null;
  const came = new Map([[key(...from), null]]);
  const queue = [from];
  for (const cell of queue) {
    if (cell[0] === to[0] && cell[1] === to[1]) {
      const path = [];
      for (let c = cell; c; c = came.get(key(...c))) path.unshift(c);
      return path;
    }
    for (const [dx, dy] of AROUND) {
      const next = [cell[0] + dx, cell[1] + dy];
      if (came.has(key(...next)) || !plan.walkable(...next)) continue;
      came.set(key(...next), cell);
      queue.push(next);
    }
  }
  return null;
}

/** How far apart two places count as, from the cells between them. */
export const howFar = (gap) => (gap <= 1 ? 'next door' : gap <= 6 ? 'short' : 'long');

/**
 * How far every place is from every other, walking: { from: { to: { gap, how, via } } }. `gap`: the cells
 * walked between the two (0 when they touch), `how`: 'next door', 'short' or 'long', `via`: the other places the
 * way passes through, in order. Places with no way between them are a long walk with no gap.
 */
export function distancesOf(plan) {
  const result = {};
  for (const [from, a] of Object.entries(plan.places)) {
    result[from] = {};
    // Outwards from every cell of the place at once: the first cell of another place reached is the nearest.
    const came = new Map(a.cells.map((c) => [key(...c), null]));
    const queue = [...a.cells];
    for (const cell of queue) {
      const here = plan.at(...cell);
      if (here !== from && plan.places[here] && !result[from][here]) {
        const between = [];
        for (let c = came.get(key(...cell)); c && plan.at(...c) !== from; c = came.get(key(...c))) between.unshift(plan.at(...c));
        const via = [...new Set(between.filter((n) => n !== '.' && n !== here))];
        result[from][here] = { gap: between.filter((n) => n !== here).length, how: howFar(between.filter((n) => n !== here).length), via };
      }
      for (const [dx, dy] of AROUND) {
        const next = [cell[0] + dx, cell[1] + dy];
        if (came.has(key(...next)) || !plan.walkable(...next)) continue;
        came.set(key(...next), cell);
        queue.push(next);
      }
    }
    for (const to of Object.keys(plan.places)) if (to !== from) result[from][to] ??= { gap: null, how: 'long', via: [] };
  }
  return result;
}
