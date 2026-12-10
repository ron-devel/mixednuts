// The grid: where the band is, in beats and bars, at any moment.
// No browser APIs here: times are milliseconds on whatever clock the caller uses (the page's performance.now()).
//
// Two kinds of taps move it:
// - tap(t):  a beat. A few in a row set the tempo; each one also pulls the nearest beat onto the tap.
// - one(t):  the first beat of a bar. The bar line moves to the tap itself, and the tempo is worked out
//            again from the bars since the earlier "one" taps, so the grid stays with a band that has no click.

export const MIN_BPM = 30;
export const MAX_BPM = 300;
const clampBpm = (bpm) => Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));

/** A beat tap later than this after the one before starts a new count. */
const TAP_GAP_MS = 2000;
/** Beat taps counted for the tempo. */
const TAP_COUNT = 5;
/** A "one" tap belongs with the earlier ones when the bars between them are this close to the tempo so far. */
const ONE_FITS = 0.12;
/** "One" taps kept for the tempo: this many, and no older than this many bars. */
const ONE_COUNT = 5;
const ONE_BARS = 12;
/** Taps further apart than this many bars say nothing about the tempo: the bars between could be miscounted. */
const ONE_FAR = 16;
/** Three "one" taps evenly spaced (within this) set a new tempo, whatever it was before. */
const ONE_EVEN = 0.1;

export class Grid {
  constructor({ bpm = 120, beatsPerBar = 4 } = {}) {
    this.bpm = clampBpm(bpm);
    this.beatsPerBar = beatsPerBar;
    /** The time of beat 0, or null while nothing has started the count. */
    this.origin = null;
    this.taps = []; // times of the beat taps of the count going on
    this.tapBeat = 0; // the beat the first of them fell on
    this.ones = []; // { t, bar }: "one" taps that agree on a tempo, bars counted from the first
    this.loose = []; // the last few "one" taps as they came
  }

  get running() {
    return this.origin !== null;
  }
  get beatMs() {
    return 60000 / this.bpm;
  }
  get barMs() {
    return this.beatsPerBar * this.beatMs;
  }

  /** The place at time t, in beats from beat 0 (a fraction: 4.5 is halfway through the fifth beat). */
  beatAt(t) {
    return this.running ? (t - this.origin) / this.beatMs : 0;
  }
  /** The time a beat falls on. */
  timeAt(beat) {
    return this.origin + beat * this.beatMs;
  }
  /** Bar and beat as a musician counts them, both from 1. */
  count(t) {
    const beat = Math.floor(this.beatAt(t) + 1e-9);
    const inBar = ((beat % this.beatsPerBar) + this.beatsPerBar) % this.beatsPerBar;
    return { bar: Math.floor(beat / this.beatsPerBar) + 1, beat: inBar + 1 };
  }

  /** Starts the count: t is the first beat of the first bar. */
  start(t) {
    this.origin = t;
    this.taps = [];
    this.ones = [];
    this.loose = [];
  }

  /** Puts `beat` at time t (the tempo stays). */
  place(beat, t) {
    this.origin = t - beat * this.beatMs;
  }

  /** A new tempo; the place at time t stays what it was. */
  setBpm(bpm, t) {
    const beat = this.beatAt(t);
    this.bpm = clampBpm(bpm);
    if (this.running) this.place(beat, t);
    this.taps = [];
    this.ones = [];
  }

  /** Another number of beats in a bar; the bar going on at time t starts where it started. */
  setBeatsPerBar(count, t) {
    if (this.running) {
      const beat = this.beatAt(t);
      const into = beat - Math.floor(beat / this.beatsPerBar) * this.beatsPerBar;
      this.beatsPerBar = count;
      this.place(into, t);
    } else this.beatsPerBar = count;
    this.ones = [];
  }

  /**
   * The listener's correction: `beat` falls at time t, at this tempo. The count of beats and bars stays,
   * and so do the "one" taps: two of them in a row still give the tempo when the listener has lost it.
   */
  follow(beat, t, bpm) {
    this.bpm = clampBpm(bpm);
    this.place(beat, t);
  }

  /**
   * "This is one" while the listener holds the beat: the beat nearest the tap becomes the first of a bar.
   * Neither the tempo nor where the beats fall changes, only how they are counted.
   */
  oneOnBeat(t) {
    const beat = Math.round(this.beatAt(t));
    const bar = Math.round(beat / this.beatsPerBar);
    this.place(bar * this.beatsPerBar, this.timeAt(beat));
    this.ones = [];
    this.taps = [];
  }

  /**
   * A beat tap. The first of a count pulls the nearest beat onto the tap (or starts the count);
   * from the second on, the taps' spacing is the tempo.
   */
  tap(t) {
    const last = this.taps.at(-1);
    if (last === undefined || t - last > TAP_GAP_MS || t <= last) {
      this.taps = [t];
      this.tapBeat = this.running ? Math.round(this.beatAt(t)) : 0;
      this.place(this.tapBeat, t);
      return;
    }
    this.taps.push(t);
    const used = this.taps.slice(-TAP_COUNT);
    this.bpm = clampBpm(60000 / ((used.at(-1) - used[0]) / (used.length - 1)));
    this.place(this.tapBeat + this.taps.length - 1, t);
    this.ones = [];
  }

  /**
   * A tap on the first beat of a bar. The nearest bar line moves to the tap. The tempo follows the taps:
   * bars between this tap and the ones before give the bar's real length, and three evenly spaced taps
   * set a tempo of their own (a new song).
   * The bars between two taps are counted with the tempo so far, so that tempo has to be roughly right
   * already: far from it, taps several bars apart are counted wrong. A song is therefore started with
   * three taps in three bars running (or beat taps), and kept with a tap every few bars.
   */
  one(t) {
    if (!this.running) {
      this.start(t);
      this.ones = [{ t, bar: 0 }];
      this.loose = [t];
      return;
    }
    const bar = Math.round(this.beatAt(t) / this.beatsPerBar);
    const last = this.ones.at(-1);
    const bars = last ? Math.round((t - last.t) / this.barMs) : 0;
    const fits = bars >= 1 && bars <= ONE_FAR && Math.abs((t - last.t) / bars - this.barMs) / this.barMs <= ONE_FITS;
    this.loose = [...this.loose, t].slice(-3);
    if (fits) {
      this.ones.push({ t, bar: last.bar + bars });
      const newest = this.ones.at(-1).bar;
      this.ones = this.ones.filter((one) => newest - one.bar <= ONE_BARS).slice(-ONE_COUNT);
      this.bpm = clampBpm((this.beatsPerBar * 60000) / barLength(this.ones));
    } else if (bars !== 0 || !last) {
      const [a, b, c] = this.loose;
      const even = this.loose.length === 3 && Math.abs(c - b - (b - a)) <= ONE_EVEN * Math.max(c - b, b - a);
      const bpm = even ? (this.beatsPerBar * 60000) / ((c - a) / 2) : 0;
      if (even && bpm >= MIN_BPM && bpm <= MAX_BPM) {
        this.bpm = bpm;
        this.ones = [{ t: a, bar: 0 }, { t: b, bar: 1 }, { t: c, bar: 2 }];
      } else this.ones = [{ t, bar: 0 }];
    } else {
      // A second tap on the same bar line: the later one counts.
      this.ones[this.ones.length - 1] = { t, bar: last.bar };
    }
    this.taps = [];
    this.place(bar * this.beatsPerBar, t);
  }
}

/** The length of a bar that fits the taps best (least squares through tap time against bar number). */
function barLength(ones) {
  const n = ones.length;
  const meanBar = ones.reduce((sum, one) => sum + one.bar, 0) / n;
  const meanT = ones.reduce((sum, one) => sum + one.t, 0) / n;
  let over = 0;
  let under = 0;
  for (const one of ones) {
    over += (one.bar - meanBar) * (one.t - meanT);
    under += (one.bar - meanBar) ** 2;
  }
  return over / under;
}

/** After the line by no more than this, a press still counts for that line. */
export const GRACE_MS = 150;

/**
 * Where a clip triggered at time t starts, and the next line after t (where a loop asked to stop ends).
 * `quantize` is 'bar', 'beat' or 'off'. A press just after a line starts on that line.
 */
export function launch(grid, t, quantize = 'bar') {
  const beat = grid.beatAt(t);
  if (quantize === 'off') return { start: beat, line: beat };
  const step = quantize === 'beat' ? 1 : grid.beatsPerBar;
  const before = Math.floor(beat / step + 1e-9) * step;
  const late = (beat - before) * grid.beatMs <= GRACE_MS;
  return { start: late ? before : before + step, line: before + step };
}
