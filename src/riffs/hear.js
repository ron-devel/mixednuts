// Hearing: the sound of an audio input, handed over in small pieces with the time each reached the browser
// (on the page's performance.now() clock, the one the taps and the MIDI notes use). How long the sound took
// from the air to the browser is not known here: "Play clips earlier" on the page makes up for it.
// The sound is only looked at here in the browser: it is not played, kept or sent anywhere.

/** How much the tie between the two clocks may creep up with every piece of sound (about half a millisecond a second). */
const CREEP_MS = 0.005;
/** Sound that comes this much later than expected, this many pieces in a row, means the audio had stopped. */
const LEAP_MS = 100;
const LEAP_AFTER = 20;

export class Hearing {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.label = ''; // the name of the input in use
    this.lastSound = -Infinity; // when sound last came in
    this.turn = 0; // goes up with every start and stop, so a slow start that was overtaken gives up
  }

  get on() {
    return this.stream !== null;
  }
  get sampleRate() {
    return this.ctx?.sampleRate ?? 0;
  }

  /** True when this browser can listen at all. */
  static get possible() {
    return Boolean(navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode);
  }

  /** The audio inputs: [{ id, name }]. The names are only known once listening was allowed. */
  async inputs() {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter((device) => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications')
      .map((device) => ({ id: device.deviceId, name: device.label || 'Audio input' }));
  }

  /**
   * Starts listening to an input ('' is the computer's usual one). onSound(samples, time) gets mono samples
   * and the time of the first of them. onEnd() is called when the input goes away.
   * Throws when the browser or the person does not allow it. Returns false when overtaken by a later call.
   */
  async start(id, onSound, onEnd) {
    this.stop();
    const turn = this.turn;
    // As the sound is: no echo cancelling, noise removal or levelling, which are made for speech.
    const plain = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { ...plain, deviceId: { exact: id } } : plain });
    } catch (error) {
      // The chosen input is gone: the usual one instead.
      if (!id || error.name !== 'OverconstrainedError') throw error;
      stream = await navigator.mediaDevices.getUserMedia({ audio: plain });
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const drop = () => {
      for (const track of stream.getTracks()) track.stop();
      ctx.close();
    };
    try {
      await ctx.audioWorklet.addModule(new URL('./hear-worklet.js', import.meta.url));
      if (ctx.state === 'suspended') await ctx.resume();
    } catch (error) {
      drop();
      throw error;
    }
    if (turn !== this.turn) {
      drop();
      return false;
    }
    const track = stream.getAudioTracks()[0];
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'hear', { numberOfInputs: 1, numberOfOutputs: 1, channelCountMode: 'max' });
    // The browser only runs what leads to the output, so it does, through a gain of nothing:
    // the input is never heard from this page.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node).connect(mute).connect(ctx.destination);
    // Audio time (counted in samples) is tied to the page's clock by when the pieces arrive: a piece can
    // arrive late (a busy page) but never early, so the least "arrival less audio time" seen lately is the
    // tie. It may creep up a little with every piece, which follows two clocks that drift apart.
    let offset = Infinity; // page time less audio time, in milliseconds
    let behind = 0; // pieces in a row that came far later than the tie says
    node.port.onmessage = ({ data }) => {
      if (turn !== this.turn) return;
      const arrived = performance.now();
      const gap = arrived - ((data.frame + data.samples.length) / ctx.sampleRate) * 1000;
      // Far behind for a while: the audio stood still (a computer that slept), so the tie is made anew.
      behind = gap - offset > LEAP_MS ? behind + 1 : 0;
      offset = behind > LEAP_AFTER ? gap : Math.min(offset + CREEP_MS, gap);
      this.lastSound = arrived;
      onSound(data.samples, (data.frame / ctx.sampleRate) * 1000 + offset);
    };
    track.onended = () => {
      if (turn !== this.turn) return;
      this.stop();
      onEnd?.();
    };
    Object.assign(this, { ctx, stream, label: track.label || '' });
    return true;
  }

  stop() {
    this.turn++;
    for (const track of this.stream?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    this.ctx?.close();
    Object.assign(this, { ctx: null, stream: null, label: '' });
  }
}
