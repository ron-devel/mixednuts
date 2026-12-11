// The sound as the beat model wants it (Beat This! Live, see design/riffs.md): at 22050 samples a second, and
// then one row of 128 numbers for every 20 ms, saying how loud each band of pitch is.
// No browser APIs here. Both parts take sound in pieces of any length.

import { makeFft } from './listen.js';

/** The model's sample rate, and what it was trained to see: these numbers are its makers'. */
export const MODEL_RATE = 22050;
const SIZE = 1024; // samples looked at for one row (46 ms)
const HOP = 441; // samples from one row to the next (20 ms)
export const BANDS = 128;
const LOW_HZ = 30;
const HIGH_HZ = 11000;
const LOUDER = 1000;

// The resampler's filter is set to do what the model's makers' resampler does (soxr at its usual quality:
// all pitches up to 0.913 of the highest the lower rate can carry, none above that highest), because the
// model has only ever heard sound brought to 22050 that way. With these settings the model's input from a
// 48000 input is within 0.06 of theirs and the model's answers are the same (scripts/beat-this-live/).
/** Its curve reaches this many zero crossings to either side. */
const ZEROS = 64;
/** The middle of its slope, as a part of the highest pitch the lower of the two rates can carry. */
const ROLL = 0.9565;
/** How hard the curve's window presses down what should not pass (a Kaiser window's beta). */
const BETA = 8.6;
/** Its curve is worked out once, at this many points per sample. */
const FINE = 256;

/**
 * Sound at one sample rate → the same sound at another (a windowed sinc, Kaiser window).
 * Output sample j is the sound at input sample j * from / to, counted from the first sample pushed:
 * nothing is shifted in time, the output only comes a little later (`delay` input samples).
 */
export class Resampler {
  constructor(from, to = MODEL_RATE) {
    this.step = from / to;
    this.same = from === to;
    const cut = ROLL * Math.min(1, to / from); // as a part of the highest pitch the input can carry
    this.half = Math.ceil(ZEROS / cut);
    this.delay = this.half;
    // The curve from -half to +half.
    const points = 2 * this.half * FINE + 1;
    this.curve = new Float32Array(points + 1);
    const beta = BETA;
    const bessel = (x) => {
      let sum = 1;
      let term = 1;
      for (let k = 1; k < 40; k++) {
        term *= (x / (2 * k)) ** 2;
        sum += term;
      }
      return sum;
    };
    for (let i = 0; i < points; i++) {
      const d = i / FINE - this.half;
      const x = Math.PI * cut * d;
      const sinc = x === 0 ? 1 : Math.sin(x) / x;
      const edge = d / this.half;
      this.curve[i] = cut * sinc * (bessel(beta * Math.sqrt(Math.max(0, 1 - edge * edge))) / bessel(beta));
    }
    this.kept = new Float32Array(0); // input samples still needed
    this.first = 0; // the number of the first sample in `kept`
    this.out = 0; // output samples made so far
  }

  /** Takes in samples; returns the output samples that can now be worked out. */
  push(samples) {
    if (this.same) return samples;
    const kept = new Float32Array(this.kept.length + samples.length);
    kept.set(this.kept);
    kept.set(samples, this.kept.length);
    const end = this.first + kept.length; // the number after the last sample known
    const { half, curve, step } = this;
    const made = [];
    for (;;) {
      const at = this.out * step;
      const whole = Math.floor(at);
      if (whole + half >= end) break;
      // Input samples from whole - half + 1 to whole + half, each weighed by the curve at its distance from `at`.
      const where = (1 - (at - whole)) * FINE; // the first of them on the curve; the others are FINE apart
      const low = Math.floor(where);
      const part = where - low;
      let sum = 0;
      for (let j = Math.max(0, this.first - (whole - half + 1)); j < 2 * half; j++) {
        const c = low + j * FINE;
        sum += kept[whole - half + 1 + j - this.first] * (curve[c] + (curve[c + 1] - curve[c]) * part);
      }
      made.push(sum);
      this.out++;
    }
    // Keep what the next output samples still need.
    const from = Math.max(this.first, Math.floor(this.out * step) - half + 1);
    this.kept = kept.slice(Math.min(kept.length, from - this.first));
    this.first = Math.max(this.first, from);
    return Float32Array.from(made);
  }
}

/** The slaney mel scale, as the model's makers' tools have it. */
const toMel = (hz) => (hz >= 1000 ? 15 + Math.log(hz / 1000) / (Math.log(6.4) / 27) : hz / (200 / 3));
const toHz = (mel) => (mel >= 15 ? 1000 * Math.exp((Math.log(6.4) / 27) * (mel - 15)) : (200 / 3) * mel);

/**
 * Sound at 22050 samples a second → rows of 128 numbers, one for every 441 samples (20 ms).
 * Row k looks at the 1024 samples round sample 441 * k, so it is known 512 samples (23 ms) after its moment.
 * Before the first sample there is silence.
 */
export class Mel {
  constructor() {
    this.window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
    this.fft = makeFft(SIZE);
    this.re = new Float32Array(SIZE);
    this.im = new Float32Array(SIZE);
    this.ring = new Float32Array(SIZE);
    this.count = 0; // samples taken in
    this.rows = 0; // rows made
    // Each band is a triangle over the pitches of the transform: from the band below's middle to the band above's.
    const bins = SIZE / 2 + 1;
    const hzOf = (bin) => (bin * Math.floor(MODEL_RATE / 2)) / (bins - 1);
    const low = toMel(LOW_HZ);
    const high = toMel(HIGH_HZ);
    const points = Array.from({ length: BANDS + 2 }, (_, i) => toHz(low + ((high - low) * i) / (BANDS + 1)));
    this.bands = [];
    for (let band = 0; band < BANDS; band++) {
      const [left, middle, right] = points.slice(band, band + 3);
      const weights = [];
      let first = -1;
      for (let bin = 0; bin < bins; bin++) {
        const weight = Math.max(0, Math.min((hzOf(bin) - left) / (middle - left), (right - hzOf(bin)) / (right - middle)));
        if (weight > 0) {
          if (first < 0) first = bin;
          weights[bin - first] = weight;
        }
      }
      this.bands.push({ first: Math.max(0, first), weights: Float32Array.from(weights, (w) => w ?? 0) });
    }
  }

  /** Takes in samples; calls row(numbers, k) for every row that is now known (the numbers are reused: copy to keep). */
  push(samples, row) {
    for (let i = 0; i < samples.length; i++) {
      this.ring[this.count % SIZE] = samples[i];
      this.count++;
      if (this.count === this.rows * HOP + SIZE / 2) row(this.read(), this.rows++);
    }
  }

  read() {
    const { re, im, ring, window } = this;
    for (let i = 0; i < SIZE; i++) {
      // The oldest of the last 1024 samples first.
      re[i] = ring[(this.count + i) % SIZE] * window[i];
      im[i] = 0;
    }
    this.fft(re, im);
    const out = new Float32Array(BANDS);
    const scale = 1 / Math.sqrt(SIZE);
    this.bands.forEach(({ first, weights }, band) => {
      let sum = 0;
      for (let i = 0; i < weights.length; i++) sum += weights[i] * Math.hypot(re[first + i], im[first + i]);
      out[band] = Math.log1p(LOUDER * sum * scale);
    });
    return out;
  }
}
