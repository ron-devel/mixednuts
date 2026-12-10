// Runs the exported step in a worker, as a page would: one frame at a time, the model's memory kept here in
// JavaScript (keys and values as rings), and every step timed from handing the frame in to having the memory updated.
import * as ort from '/ort/ort.wasm.min.mjs';

onmessage = async ({ data: { model, threads, steps } }) => {
  try {
    ort.env.wasm.wasmPaths = '/ort/';
    ort.env.wasm.numThreads = threads;
    const base = `/web/${model}`;
    const manifest = await (await fetch(`${base}/manifest.json`)).json();
    const frames = new Float32Array(await (await fetch(`${base}/frames.f32`)).arrayBuffer());
    const expected = new Float32Array(await (await fetch(`${base}/expected.f32`)).arrayBuffer());
    const loadStart = performance.now();
    const session = await ort.InferenceSession.create(`${base}/step.onnx`, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const loadMs = performance.now() - loadStart;
    const { window: WINDOW, head: HEAD, freqs } = manifest;
    const memory = manifest.memory.map(({ name, shape }) => ({ name, shape, data: new Float32Array(shape.reduce((a, b) => a * b, 1)), ring: !name.startsWith('conv') }));
    const mask = new Float32Array(WINDOW).fill(-1e9);
    const cos = new Float32Array(HEAD);
    const sin = new Float32Array(HEAD);
    const count = Math.min(steps, manifest.frames);
    const times = new Float32Array(count);
    const inside = new Float32Array(count);
    let worstDiff = 0;
    for (let n = 0; n < count; n++) {
      const start = performance.now();
      for (let i = 0; i < HEAD / 2; i++) {
        const angle = (freqs[i] * n) % (2 * Math.PI);
        cos[2 * i] = cos[2 * i + 1] = Math.cos(angle);
        sin[2 * i] = sin[2 * i + 1] = Math.sin(angle);
      }
      const feeds = {
        frame: new ort.Tensor('float32', frames.subarray(n * 128, (n + 1) * 128), [128]),
        cos: new ort.Tensor('float32', cos, [HEAD]),
        sin: new ort.Tensor('float32', sin, [HEAD]),
        mask: new ort.Tensor('float32', mask, [WINDOW]),
      };
      for (const m of memory) feeds[m.name] = new ort.Tensor('float32', m.data, m.shape);
      const runStart = performance.now();
      const out = await session.run(feeds);
      inside[n] = performance.now() - runStart;
      const slot = n % WINDOW;
      for (const m of memory) {
        if (!m.ring) {
          m.data.set(out[`${m.name}_next`].data);
          continue;
        }
        // One new key (or value) of HEAD numbers per row and head: into this step's slot of the ring.
        const fresh = out[`${m.name}_new`].data;
        const groups = m.shape[0] * m.shape[1];
        for (let g = 0; g < groups; g++) m.data.set(fresh.subarray(g * HEAD, (g + 1) * HEAD), (g * WINDOW + slot) * HEAD);
      }
      mask[slot] = 0;
      const beat = out.beat.data[0];
      const downbeat = out.downbeat.data[0];
      times[n] = performance.now() - start;
      worstDiff = Math.max(worstDiff, Math.abs(beat - expected[2 * n]), Math.abs(downbeat - expected[2 * n + 1]));
    }
    const stats = (list) => {
      const sorted = Array.from(list.subarray(WINDOW + 1)).sort((a, b) => a - b);
      const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
      return { median: at(0.5), p95: at(0.95), p99: at(0.99), worst: sorted.at(-1), over20: sorted.filter((x) => x > 20).length, steps: sorted.length };
    };
    postMessage({ model, threads: ort.env.wasm.numThreads, isolated: self.crossOriginIsolated, cores: navigator.hardwareConcurrency, loadMs, worstDiff, whole: stats(times), run: stats(inside) });
  } catch (error) {
    postMessage({ error: String(error?.stack ?? error) });
  }
};
