// Captures mic PCM with the context frame it arrived at, in ~2048-frame chunks.
class NyxwaveRec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.buf = new Float32Array(2048);
    this.n = 0;
    this.start = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'start') { this.on = true; this.n = 0; }
      else if (e.data === 'stop') { this.flush(); this.on = false; this.port.postMessage({ done: true }); }
    };
  }
  flush() {
    if (this.n) this.port.postMessage({ f: this.start, d: this.buf.slice(0, this.n) });
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (this.on && ch) {
      if (this.n === 0) this.start = currentFrame;
      if (this.n + ch.length > this.buf.length) { this.flush(); this.start = currentFrame; }
      this.buf.set(ch, this.n);
      this.n += ch.length;
    }
    return true;
  }
}
registerProcessor('nyx-rec', NyxwaveRec);
