// One step of the beat model (Beat This! Live, exported for one frame at a time: scripts/beat-this-live/).
// The model itself runs in onnxruntime, which is handed in; what it has to remember from one frame to the
// next is kept here: the last two frames into each of four convolutions, and for each of nine attentions the
// keys and values of the last 512 frames, as rings. No browser APIs here.

export class Model {
  /** `ort` is onnxruntime (web or node), `session` the loaded model, `manifest` what was written beside it. */
  constructor(ort, session, manifest) {
    this.ort = ort;
    this.session = session;
    this.window = manifest.window;
    this.head = manifest.head;
    this.freqs = manifest.freqs;
    this.memory = manifest.memory.map(({ name, shape }) => ({ name, shape, data: new Float32Array(shape.reduce((a, b) => a * b, 1)), ring: !name.startsWith('conv') }));
    // A slot of a ring that holds nothing yet is kept out of the attention by a very low number.
    this.mask = new Float32Array(this.window).fill(-1e9);
    this.cos = new Float32Array(this.head);
    this.sin = new Float32Array(this.head);
    this.count = 0; // frames so far
  }

  /** The next frame (128 numbers) → [beat, downbeat]: how sure the model is of a beat, and of a first beat, there. */
  async step(frame) {
    const { ort, window, head, memory, mask, cos, sin } = this;
    // The model knows the order of frames by turning each key by its frame number: worked out here in full precision.
    for (let i = 0; i < head / 2; i++) {
      const angle = (this.freqs[i] * this.count) % (2 * Math.PI);
      cos[2 * i] = cos[2 * i + 1] = Math.cos(angle);
      sin[2 * i] = sin[2 * i + 1] = Math.sin(angle);
    }
    const feeds = {
      frame: new ort.Tensor('float32', frame, [frame.length]),
      cos: new ort.Tensor('float32', cos, [head]),
      sin: new ort.Tensor('float32', sin, [head]),
      mask: new ort.Tensor('float32', mask, [window]),
    };
    for (const m of memory) feeds[m.name] = new ort.Tensor('float32', m.data, m.shape);
    const out = await this.session.run(feeds);
    const slot = this.count % window;
    for (const m of memory) {
      if (!m.ring) {
        m.data.set(out[`${m.name}_next`].data);
        continue;
      }
      // One new key (or value) of `head` numbers per row and head: into this frame's slot of the ring.
      const fresh = out[`${m.name}_new`].data;
      const groups = m.shape[0] * m.shape[1];
      for (let g = 0; g < groups; g++) m.data.set(fresh.subarray(g * head, (g + 1) * head), (g * window + slot) * head);
    }
    mask[slot] = 0;
    this.count++;
    return [out.beat.data[0], out.downbeat.data[0]];
  }
}
