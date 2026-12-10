// The page's own sound: a plain synth to try the page without a DAW, and the click while recording.
// It takes the same messages a MIDI port takes: send(bytes, time), time on the performance.now() clock.

export class PageSound {
  constructor() {
    this.ctx = null;
    this.voices = new Map(); // channel * 128 + note → { osc, gain }
  }

  /** The audio context, made on first use (a browser only lets it sound after a click or a key). */
  audio() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  /** A time on the page's clock as a time on the audio clock. */
  when(time) {
    const ctx = this.audio();
    return ctx.currentTime + Math.max(0, (time - performance.now()) / 1000);
  }

  send(bytes, time = 0) {
    const [status, note = 0, vel = 0] = bytes;
    const kind = status & 0xf0;
    const ch = status & 0x0f;
    const at = this.when(time);
    if (kind === 0x90 && vel > 0) this.on(ch, note, vel, at);
    else if (kind === 0x80 || kind === 0x90) this.off(ch * 128 + note, at);
    else if (kind === 0xb0 && note === 123) for (const key of [...this.voices.keys()]) if (key >> 7 === ch) this.off(key, at);
  }

  on(ch, note, vel, at) {
    const ctx = this.audio();
    const key = ch * 128 + note;
    this.off(key, at);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    // Channels sound a little different, so two clips can be told apart.
    osc.type = ['triangle', 'sawtooth', 'square', 'sine'][ch % 4];
    osc.frequency.value = 440 * 2 ** ((note - 69) / 12);
    const level = (vel / 127) ** 1.5 * (osc.type === 'triangle' || osc.type === 'sine' ? 0.5 : 0.18);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + 0.006);
    gain.gain.setTargetAtTime(level * 0.6, at + 0.006, 0.25);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    this.voices.set(key, { osc, gain });
  }

  off(key, at) {
    const voice = this.voices.get(key);
    if (!voice) return;
    this.voices.delete(key);
    voice.gain.gain.cancelScheduledValues(at);
    voice.gain.gain.setTargetAtTime(0, at, 0.03);
    voice.osc.stop(at + 0.3);
  }

  /** A click on a beat; the first beat of a bar is higher. */
  click(time, first) {
    const ctx = this.audio();
    const at = this.when(time);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = first ? 1760 : 1175;
    gain.gain.setValueAtTime(0.35, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + 0.06);
  }
}
