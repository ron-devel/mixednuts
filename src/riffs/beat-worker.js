// Runs the beat model (Beat This! Live, see design/riffs.md) beside the page, so the page stays free to play:
// sound in → sound at the model's rate → the model's input → the model, one frame (20 ms) at a time →
// "a beat at this moment", "and it is the first of a bar". The sound stays in this browser.
import * as ort from '/vendor/ort/ort.wasm.min.mjs';
import { Resampler, Mel, MODEL_RATE } from './core/mel.js';
import { Model } from './core/model.js';
import { Peaks } from './core/beats.js';

/** Frames from one model input to the next (441 samples at 22050). */
const HOP = 441;
/** This many frames waiting for the model (2 s of sound) means this computer cannot keep up: it stops and says so. */
const TOO_FAR_BEHIND = 100;
/** The page is told how the model is doing every this many frames. */
const REPORT_EVERY = 50;

let model = null;
let resampler = null;
let mel = null;
let peaks = null;
let rate = 0;
let taken = 0; // input samples taken in since the model was ready
let pieces = []; // the last pieces of sound: { first (its first sample's number), t (its time) }
const waiting = []; // frames made and not yet through the model: { row, t }
let busy = false;
let stopped = false;
let stepSum = 0; // since the last report to the page
let stepWorst = 0;
let steps = 0;
let lately = []; // how long each of the last steps took

/** The time of an input sample (it may fall between two): from the piece of sound it came in. */
function timeOf(sample) {
  let piece = pieces[0];
  for (const p of pieces) if (p.first <= sample) piece = p;
  return piece.t + ((sample - piece.first) / rate) * 1000;
}

async function start(inputRate) {
  rate = inputRate;
  ort.env.wasm.wasmPaths = '/vendor/ort/';
  ort.env.wasm.numThreads = 1; // more would need a page that is cut off from other sites, which this one is not
  const began = performance.now();
  const manifest = await (await fetch(new URL('./model/beat-this-live.json', import.meta.url))).json();
  const session = await ort.InferenceSession.create(new URL('./model/beat-this-live.onnx', import.meta.url).href, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  model = new Model(ort, session, manifest);
  resampler = new Resampler(rate, MODEL_RATE);
  mel = new Mel();
  peaks = new Peaks();
  postMessage({ type: 'ready', loadMs: performance.now() - began });
}

function sound(samples, t) {
  if (!model || stopped) return;
  pieces.push({ first: taken, t });
  if (pieces.length > 64) pieces.shift();
  taken += samples.length;
  mel.push(resampler.push(samples), (row, k) => {
    // Frame k looks at the sound round sample 441 * k at the model's rate: that moment is the frame's time.
    waiting.push({ row, t: timeOf((k * HOP * rate) / MODEL_RATE) });
  });
  if (waiting.length > TOO_FAR_BEHIND) {
    stopped = true;
    waiting.length = 0;
    // How long a step took lately, for the page to say (0 when none was timed).
    postMessage({ type: 'slow', stepMs: lately.length ? lately.reduce((a, b) => a + b, 0) / lately.length : 0 });
    return;
  }
  drain();
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (waiting.length && !stopped) {
      const { row, t } = waiting.shift();
      const began = performance.now();
      const [beat, down] = await model.step(row);
      const took = performance.now() - began;
      stepSum += took;
      lately.push(took);
      if (lately.length > REPORT_EVERY) lately.shift();
      stepWorst = Math.max(stepWorst, took);
      const hit = peaks.push(beat, down);
      if (hit) postMessage({ type: 'beat', t, down: hit.down });
      if (++steps % REPORT_EVERY === 0) {
        postMessage({ type: 'state', stepMs: stepSum / REPORT_EVERY, worstMs: stepWorst, behind: waiting.length, frames: steps });
        stepSum = 0;
        stepWorst = 0;
      }
    }
  } catch (error) {
    stopped = true;
    postMessage({ type: 'error', text: String(error?.message ?? error) });
  }
  busy = false;
}

onmessage = ({ data }) => {
  if (data.type === 'start') start(data.rate).catch((error) => postMessage({ type: 'error', text: String(error?.message ?? error) }));
  else if (data.type === 'sound') sound(data.samples, data.t);
};
