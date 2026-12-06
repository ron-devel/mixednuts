// Seeded randomness for a world: the same seed gives the same rolls, so dice can't be fudged.

/** A 32-bit number from any text (FNV-1a), to turn a seed's words into a starting state. */
export function hashText(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * One step of mulberry32: takes a state, gives the next state and a number in [0, 1).
 * The state is a plain number, so it can be saved with the world and picked up after a restart.
 */
export function next(state) {
  const s = (state + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: s, value: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}

/** A random source over a saved state: `roll(20)` gives 1–20, `pick(list)` one item, `shuffle(list)` a mixed copy. Read `.state` to save it. */
export function randomFrom(state) {
  const r = {
    state: state >>> 0,
    float() {
      const step = next(r.state);
      r.state = step.state;
      return step.value;
    },
    roll(sides) {
      return 1 + Math.floor(r.float() * sides);
    },
    pick(list) {
      return list[Math.floor(r.float() * list.length)];
    },
    shuffle(list) {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(r.float() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
  return r;
}
