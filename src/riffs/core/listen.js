// Listening: hears the band's beat in the sound that comes in, and keeps the grid on it.
// No browser APIs here: samples and their times go in, corrections to the grid come out.
//
// It does not find the tempo or the first beat of a bar by itself. Taps say roughly how fast and where
// the bar starts; from there the Follower holds the grid on what the Ear hears, so the taps can stop.
//
// - Ear:      sound → how strongly something begins at each moment (a drum hit, a plucked note).
// - Follower: once a beat, looks where the last beats of the grid fell against what the Ear heard, and
//             moves the grid a part of the way: a little earlier or later, a little faster or slower.

/** One reading of the Ear every this many milliseconds. */
export const HOP_MS = 10;
const WINDOW_MS = 23;
const BANDS = 24;
const LOW_HZ = 50;
const HIGH_HZ = 9000;
/** The Ear remembers this long. */
const MEMORY_MS = 16000;
/**
 * A reading shows what began about the middle of its window: this much after it, measured with clicks and
 * drum hits (a negative number: a little before the middle).
 */
export const EAR_LAG_MS = -1.5;

export class Ear {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.hop = Math.round((sampleRate * HOP_MS) / 1000);
    this.hopMs = (this.hop / sampleRate) * 1000;
    this.size = 2 ** Math.round(Math.log2((sampleRate * WINDOW_MS) / 1000));
    this.window = Float32Array.from({ length: this.size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.size - 1)));
    this.fft = makeFft(this.size);
    // Bands a third of an octave wide or so: each says "something began here" on its own.
    const top = Math.min(HIGH_HZ, sampleRate * 0.45);
    const edge = (band) => Math.round(((LOW_HZ * (top / LOW_HZ) ** (band / BANDS)) / sampleRate) * this.size);
    this.edges = Array.from({ length: BANDS + 1 }, (_, band) => Math.max(1, edge(band)));
    for (let band = 1; band <= BANDS; band++) this.edges[band] = Math.max(this.edges[band], this.edges[band - 1] + 1);
    this.ring = new Float32Array(this.size); // the last `size` samples, going round
    this.write = 0; // where the next sample goes
    this.filled = 0; // samples since the last reading
    this.endTime = 0; // the time just after the newest sample
    this.before = new Float32Array(BANDS); // each band's loudness a reading ago
    this.peak = 1e-9; // the loudest a band has been lately
    this.length = Math.ceil(MEMORY_MS / this.hopMs);
    this.values = new Float32Array(this.length);
    this.count = 0; // readings so far
    this.lastTime = -Infinity; // the time of the newest reading
    this.level = 0; // how loud the sound is now, 0 to 1 or so
    this.re = new Float32Array(this.size);
    this.im = new Float32Array(this.size);
  }

  /** Takes in samples (mono, -1 to 1); `t` is the time in milliseconds of the first of them. */
  push(samples, t) {
    const msPerSample = 1000 / this.sampleRate;
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.write] = samples[i];
      this.write = (this.write + 1) % this.size;
      if (++this.filled >= this.hop) {
        this.filled = 0;
        this.read(t + (i + 1) * msPerSample);
      }
    }
    this.endTime = t + samples.length * msPerSample;
  }

  /** One reading: how much louder each band got since the last one, added up. `end` is the time after the window. */
  read(end) {
    const { size, re, im } = this;
    let power = 0;
    for (let i = 0; i < size; i++) {
      const sample = this.ring[(this.write + i) % size];
      re[i] = sample * this.window[i];
      im[i] = 0;
      power += sample * sample;
    }
    this.level = Math.sqrt(power / size);
    this.fft(re, im);
    let rise = 0;
    this.peak *= 0.9995; // forgets a loud moment in about 20 seconds
    const now = new Float32Array(BANDS);
    for (let band = 0; band < BANDS; band++) {
      let sum = 0;
      for (let bin = this.edges[band]; bin < this.edges[band + 1]; bin++) sum += Math.hypot(re[bin], im[bin]);
      now[band] = sum;
      if (sum > this.peak) this.peak = sum;
    }
    // Quieter than a hundredth of the loudest band counts as nothing, so hiss is not heard as a beat.
    const floor = this.peak * 0.01;
    for (let band = 0; band < BANDS; band++) {
      const up = Math.log((now[band] + floor) / (this.before[band] + floor));
      if (up > 0) rise += up;
    }
    this.before = now;
    this.values[this.count % this.length] = this.count === 0 ? 0 : rise;
    this.count++;
    // The window's middle, less the lag: the moment whose beginning this reading shows.
    this.lastTime = end - (size / 2 / this.sampleRate) * 1000 - EAR_LAG_MS;
  }

  /** How strongly something began at time t (0 when that is before memory or still to come), smoothed a little. */
  at(t) {
    const back = (this.lastTime - t) / this.hopMs; // readings before the newest
    if (back < 1 || back > Math.min(this.count, this.length) - 3) return 0;
    const whole = Math.floor(back);
    const part = back - whole;
    return this.smooth(whole) * (1 - part) + this.smooth(whole + 1) * part;
  }
  smooth(back) {
    const value = (b) => this.values[(((this.count - 1 - b) % this.length) + this.length) % this.length];
    return 0.25 * value(back - 1) + 0.5 * value(back) + 0.25 * value(back + 1);
  }

  /** The average reading between two times. */
  mean(from, to) {
    let sum = 0;
    let n = 0;
    for (let t = from; t <= to; t += this.hopMs) {
      sum += this.at(t);
      n++;
    }
    return n ? sum / n : 0;
  }
}

/** How far the Follower looks for the beat on either side of the grid's, in beats. */
const REACH = 0.18;
/** It looks at the last beats (this many at most), the newest counting most: each counts FADE times the one before. */
const BEATS = 8;
const FADE = 0.75;
/**
 * It moves the grid this part of the way to where it heard the beat, and makes the beat longer or shorter
 * by this part of that distance: a band that keeps coming early is a band that plays faster.
 */
const SHIFT_GAIN = 0.5;
const TEMPO_GAIN = 0.1;
/** Beats count as heard when they stand out this much from the sound around them. */
const CLEAR = 1.6;
/** Beats that stand out less than CLEAR but more than this still move the grid, the less the fainter they are. */
const FAINT = 1.1;
/** Sure after this many clear beats in a row; unsure again after this many unclear ones. */
const SURE_AFTER = 4;
const UNSURE_AFTER = 8;
/** Quieter than this, there is nothing to hear. */
const SILENT = 0.0015;
/** The newest beat is judged once this long has passed, so that its sound has all come in. */
const SETTLE_MS = 60;
/** "This is one" within this part of a beat of a heard beat means that beat; further off, the tap itself. */
const NEAR = 0.15;

export class Follower {
  constructor(ear, grid, options = {}) {
    this.ear = ear;
    this.grid = grid;
    this.options = { reach: REACH, beats: BEATS, fade: FADE, shiftGain: SHIFT_GAIN, tempoGain: TEMPO_GAIN, clear: CLEAR, faint: FAINT, ...options };
    this.contrast = 0; // how much the beats stood out the last time
    /**
     * It only moves the grid once a tap has said where the beat is: a grid that merely started (a clip was
     * pressed) is at any tempo and any place, and what it would lock onto from there is anybody's guess.
     */
    this.seeded = false;
    this.reset();
  }

  /**
   * After a tap moved the grid: listening starts afresh from there. For a bar the tap stands as it is
   * (a clip started with it begins exactly on it, and taps on bars running are not disturbed).
   */
  reset(tap) {
    this.judged = null; // the last beat looked at
    // The beat from which it moves the grid again: a bar after the tap (or, with no tap, after the next beat looked at).
    this.rest = tap === undefined ? null : Math.round(this.grid.beatAt(tap)) + this.grid.beatsPerBar;
    if (tap !== undefined) this.seeded = true;
    this.clear = 0; // clear beats in a row
    this.unclear = 0;
    this.sure = false;
  }

  /** True when it has listened for a while and cannot make out a beat (not just after a tap, when it starts afresh). */
  get lost() {
    return !this.sure && this.unclear >= UNSURE_AFTER;
  }

  /**
   * "This is one" while listening. When the beat is held and the tap is near one, that beat becomes the
   * first of the bar and nothing else moves: the ear places the beat better than a foot. Otherwise the tap
   * is the truth (the bar line moves to it, as without listening) and listening starts afresh from there.
   */
  one(t) {
    const { grid } = this;
    const off = grid.running ? Math.abs(grid.beatAt(t) - Math.round(grid.beatAt(t))) : 1;
    this.seeded = true;
    if (this.sure && off <= NEAR) return grid.oneOnBeat(t);
    grid.one(t);
    this.reset(t);
  }

  /**
   * Call often. Once a beat it compares the grid with what was heard and moves the grid.
   * Returns what it did, or null when it was not time yet: { sure, contrast, shift (ms), bpm }.
   */
  update() {
    const { ear, grid, options } = this;
    if (!grid.running || !this.seeded) return null;
    const beat = Math.floor(grid.beatAt(ear.lastTime - SETTLE_MS));
    if (beat === this.judged) return null;
    this.judged = beat;
    if (this.rest === null) this.rest = beat + grid.beatsPerBar;
    if (beat < this.rest) return null;
    const period = grid.beatMs;
    const pivot = grid.timeAt(beat);
    const around = ear.mean(pivot - options.beats * period, pivot);
    let best = { score: -Infinity, shift: 0 };
    this.contrast = 0;
    if (ear.level > SILENT && around > 0) {
      const reach = options.reach * period;
      for (let shift = -reach; shift <= reach; shift += HOP_MS / 4) {
        let score = 0;
        let weight = 0;
        for (let n = 0, w = 1; n < options.beats; n++, w *= options.fade) {
          score += w * ear.at(pivot + shift - n * period);
          weight += w;
        }
        // Of two places that sound alike, the one nearer the grid wins: no wandering on thin evidence.
        score = (score / weight) * (1 - 0.15 * (shift / reach) ** 2);
        if (score > best.score) best = { score, shift };
      }
      this.contrast = best.score / around;
    }
    const clear = this.contrast >= options.clear;
    if (clear) {
      this.clear++;
      this.unclear = 0;
      if (this.clear >= SURE_AFTER) this.sure = true;
    } else {
      this.clear = 0;
      if (++this.unclear >= UNSURE_AFTER) this.sure = false;
    }
    // How much to trust what was heard: all of it when clear, less the fainter it is, nothing below FAINT.
    const trust = clear ? 1 : Math.max(0, (this.contrast - options.faint) / (options.clear - options.faint || 1));
    if (trust > 0) grid.follow(beat, pivot + trust * options.shiftGain * best.shift, 60000 / (period + trust * options.tempoGain * best.shift));
    return { sure: this.sure, contrast: this.contrast, shift: trust * options.shiftGain * best.shift, bpm: grid.bpm };
  }
}

/** A fast Fourier transform for a size that is a power of two; works in place on (re, im). */
export function makeFft(size) {
  const bits = Math.log2(size);
  const reversed = new Uint32Array(size);
  for (let i = 0; i < size; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    reversed[i] = r;
  }
  const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
  const sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
  return (re, im) => {
    for (let i = 0; i < size; i++) {
      const j = reversed[i];
      if (j > i) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (half * 2);
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const a = start + k;
          const b = a + half;
          const c = cos[k * stride];
          const s = sin[k * stride];
          const x = re[b] * c - im[b] * s;
          const y = re[b] * s + im[b] * c;
          re[b] = re[a] - x;
          im[b] = im[a] - y;
          re[a] += x;
          im[a] += y;
        }
      }
    }
  };
}
