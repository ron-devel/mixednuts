// The page's side of the beat model: starts the worker that runs it (beat-worker.js), hands it the sound,
// and passes on the beats it hears. The model and what runs it are loaded only when this is started.

export class BeatModel {
  /**
   * onBeat(t, down): a beat at time t (the page's clock), and whether it is the first of a bar.
   * onEnd(why, detail): it stopped by itself; why is 'slow' (this computer cannot keep up) or 'error'.
   */
  constructor({ onBeat, onEnd }) {
    this.onBeat = onBeat;
    this.onEnd = onEnd;
    this.worker = null;
    this.ready = false;
    this.stepMs = 0; // how long the model takes for 20 ms of sound, lately
    this.worstMs = 0;
    this.behind = 0; // frames waiting for the model
    this.frames = 0; // frames through the model so far
  }

  static get possible() {
    return typeof Worker === 'function' && typeof WebAssembly === 'object';
  }

  /** Starts loading; `rate` is the sample rate of the sound it will get. */
  start(rate) {
    this.stop();
    const worker = new Worker(new URL('./beat-worker.js', import.meta.url), { type: 'module' });
    this.worker = worker;
    worker.onmessage = ({ data }) => {
      if (worker !== this.worker) return;
      if (data.type === 'ready') this.ready = true;
      else if (data.type === 'beat') this.onBeat(data.t, data.down);
      else if (data.type === 'state') Object.assign(this, { stepMs: data.stepMs, worstMs: data.worstMs, behind: data.behind, frames: data.frames });
      else if (data.type === 'slow' || data.type === 'error') {
        this.stop();
        this.onEnd(data.type, data.type === 'slow' ? data.stepMs : data.text);
      }
    };
    worker.onerror = (event) => {
      if (worker !== this.worker) return;
      this.stop();
      this.onEnd('error', event.message || 'the model could not be loaded');
    };
    worker.postMessage({ type: 'start', rate });
  }

  /** Sound for the model: mono samples and the time of the first. The samples are handed over, not copied. */
  push(samples, t) {
    if (this.ready) this.worker.postMessage({ type: 'sound', samples, t }, [samples.buffer]);
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.behind = 0;
  }
}
