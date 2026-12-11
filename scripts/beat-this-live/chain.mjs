// The page's own chain in Node, to check it against Python: sound at the input's rate, in pieces of 512
// samples as a page gets them → src/riffs/core/mel.js (to 22050, then the model's input) → the model file the
// site serves, one frame at a time (core/model.js) → the model's peak picking and the tracker (core/beats.js).
//   node chain.mjs <working folder> <recording.f32> <rate of the recording>
// The recording is raw mono float32. The working folder needs `npm install onnxruntime-node`.
// Prints what the tracker made of it and writes the beats beside the recording (<recording>.beats.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { Resampler, Mel } from '../../src/riffs/core/mel.js';
import { Model } from '../../src/riffs/core/model.js';
import { Peaks, Tracker, FRAME_MS } from '../../src/riffs/core/beats.js';
import { Grid } from '../../src/riffs/core/grid.js';

const [work, recording, rate] = process.argv.slice(2);
const ort = createRequire(resolve(work, 'package.json'))('onnxruntime-node');
const here = new URL('../../src/riffs/model/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('beat-this-live.json', here)));
const session = await ort.InferenceSession.create(new URL('beat-this-live.onnx', here).pathname, { intraOpNumThreads: 1 });
const model = new Model(ort, session, manifest);
const bytes = readFileSync(recording);
const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 2);

const resampler = new Resampler(Number(rate));
const mel = new Mel();
const rows = [];
for (let i = 0; i < samples.length; i += 512) mel.push(resampler.push(samples.subarray(i, i + 512)), (row) => rows.push(row));
const peaks = new Peaks();
const grid = new Grid({ bpm: 120 });
const tracker = new Tracker(grid);
const beats = [];
const downbeats = [];
let tempoAt = null;
let oneAt = null;
for (const row of rows) {
  const [beat, down] = await model.step(row);
  const hit = peaks.push(beat, down);
  if (!hit) continue;
  const t = hit.frame * FRAME_MS;
  beats.push(t / 1000);
  if (hit.down) downbeats.push(t / 1000);
  tracker.beat(t, hit.down);
  if (tempoAt === null && tracker.held(t)) tempoAt = t / 1000;
  if (oneAt === null && tracker.agreed) oneAt = t / 1000;
}
writeFileSync(`${recording}.beats.json`, JSON.stringify({ beats, downbeats }));
console.log(`${rows.length} frames (${(rows.length / 50).toFixed(0)} s): ${beats.length} beats, ${downbeats.length} first beats of a bar`);
console.log(`a tempo after ${tempoAt?.toFixed(1)} s, a one after ${oneAt?.toFixed(1)} s; at the end ${grid.bpm.toFixed(1)} beats a minute, the one renamed ${tracker.moves} times`);
