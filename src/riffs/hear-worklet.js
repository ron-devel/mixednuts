// Runs on the browser's audio thread: hands the sound that comes in to the page, a little at a time,
// with the number of the first sample so the page knows exactly when it was. Nothing goes to the output.

const BLOCK = 512; // samples handed over at a time (about a hundredth of a second)

class Hear extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK);
    this.filled = 0;
    this.first = 0;
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const length = channels[0].length;
    for (let i = 0; i < length; i++) {
      if (this.filled === 0) this.first = currentFrame + i;
      // All channels of the input as one.
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.block[this.filled++] = sum / channels.length;
      if (this.filled === BLOCK) {
        this.port.postMessage({ samples: this.block, frame: this.first }, [this.block.buffer]);
        this.block = new Float32Array(BLOCK);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('hear', Hear);
