# Beat This! Live, one frame at a time

How the beat model in Riffs (`src/riffs/model/`, `design/riffs.md`) was made and checked. It began as a speed
check: can the beat and downbeat model
[Beat This! Live](https://github.com/CPJKU/beat_this_live) (its README: published at ISMIR 2026, code and weights under the MIT license) run live in
a browser? It can, and since v51 the page uses the exported model. Nothing in this folder is part of the
site, and the makers' checkpoints are not in the repository (the exported model is).

The published code runs the model over a whole recording. Its own streaming code looks at the whole window
again at every step and was 3 to 16 times too slow on one core; with its cache it also remembers 256 frames
where the model was trained to look back 512. So the step was written anew here.

## What is here

- `step.py`: the model for one frame (20 ms of sound). What the model has to remember from earlier frames is
  passed in and handed back: the last two frames into each of four convolutions, and the keys and values of
  the last 512 frames for each of nine attentions over time (about 4 million numbers, 16 MB). The caller keeps
  the keys and values as rings.
- `weights.py`: turns a published checkpoint into a plain file of weights, read in PyTorch's weights-only mode.
- `export.py`: checks the step against the whole pass, exports it as ONNX, checks that with onnxruntime and
  times it, and writes frames and expected answers for the browser check.
- `bench/`: the browser check. A worker runs the exported step with onnxruntime-web (WebAssembly), keeps the
  memory in JavaScript, compares every answer with the whole pass and times every step.

- `fixture.py`: writes `scripts/riffs-mel.fixture.json`, a few rows of the model's input as the makers' code
  computes it, which the tests hold our own code (`src/riffs/core/mel.js`) to.
- `chain.mjs`: the page's own chain in Node (resampler, input, the model file the site serves, peak picking,
  tracker) over a raw recording, to compare with Python. Needs `npm install onnxruntime-node` in the working
  folder (that package tries to reach a telemetry host of its maker's; it was blocked here, which is fine).

## Running it again

```bash
git clone https://github.com/CPJKU/beat_this_live ~/beat_this_live
```

Download the checkpoints linked in that repository's README into `~/beat-this-work/weights/`, then:

```bash
python -m venv ~/beat-this-work/venv && ~/beat-this-work/venv/bin/pip install torch torchaudio numpy tqdm einops rotary_embedding_torch onnx onnxruntime onnxscript
```

```bash
cd ~/beat-this-work && npm install onnxruntime-web
```

A recording as raw mono float32 at 22050 Hz (`ffmpeg -i song.mp3 -ac 1 -ar 22050 -f f32le song.f32`), then from this folder:

```bash
~/beat-this-work/venv/bin/python weights.py ~/beat-this-work/weights/beat_this_live.ckpt
```

```bash
~/beat-this-work/venv/bin/python export.py beat_this_live song.f32 3600
```

```bash
node bench/run.mjs ~/beat-this-work beat_this_live 1
```

`run.mjs` needs Playwright with its Chromium installed where Node finds it. `BEAT_THIS_LIVE` and
`BEAT_THIS_WORK` name other folders. `run.mjs` takes the model, the number of threads,
`isolated` (to send the headers several threads need) and the number of steps.

## Measured (10 December 2026)

Only `beat_this_live` (small) and `beat_this_live_large` were exported and timed. `beat_this_live_zero` was
trained to look back 256 frames, and `step.py` has 512 fixed, so it needs that changed first.

On a cloud server (Intel Xeon at 2.3 GHz, 4 cores), torch 2.15, onnxruntime 1.32, onnxruntime-web 1.31.1,
headless Chromium. A step has 20 ms. Times are for the whole step, with the memory full (after 513 frames),
over 3087 steps (987 for the large model).

| | median | 95% under | 99% under | worst | steps over 20 ms |
|---|---|---|---|---|---|
| small, browser, 1 thread (three runs) | 7.8 to 11.1 ms | 10.8 to 14.8 | 12.9 to 17.6 | 18.9 to 39.7 | 0, 2 and 11 of 3087 |
| small, browser, 2 threads | 5.9 ms | 9.1 | 11.3 | 24.2 | 5 |
| small, browser, 4 threads | 5.6 ms | 9.7 | 12.6 | 30.4 | 3 |
| small, onnxruntime, 1 thread | 4.5 to 5.6 ms | 7.1 to 8.2 | | 15.8 to 19.3 | |
| large, browser, 1 thread (second of two runs; the first had a median of 23.7 ms and 986 of 987 over) | 26.0 ms | 33.4 | 34.8 | 38.8 | 892 of 987 |
| large, browser, 4 threads | 12.0 ms | 15.4 | 20.3 | 34.4 | 11 of 987 |
| large, onnxruntime, 1 thread | 16.6 ms | 19.2 | | 37.2 | |

- **The answers are the model's.** One frame at a time gives the whole pass's values within 0.0012 (they run
  from about -13 to 10): in PyTorch, in onnxruntime and in the browser, over 3600 frames (so frames leave the
  memory of 512), on two recordings, and with frames numbered from 1,000,000 (a session five hours long).
- Several threads need a page that is cross-origin isolated; the site does not send those headers today, so
  one thread is the figure that counts.
- The exported small model is a file of 8.6 MB (the large one 82 MB, more than the 25 MiB the site's host takes for one file).

## Not measured

- Any other computer, a phone, Safari or Firefox, and WebGPU (the headless browser here has no graphics card).
- The model's input (a mel spectrogram: one 1024-point transform and 128 bands per frame). Riffs' own ear does
  comparable work (a transform and bands, twice as often) and takes a small part of a millisecond, so it
  should be small beside the model.
- How much of a step is copying the 16 MB of memory into the runtime at every step; keeping it inside would
  save that.
- The page doing its other work at the same time, and sound arriving in real time rather than as fast as the
  model takes it.
