/**
 * voice-processor.worklet.js — AudioWorklet processor
 *
 * Runs in the AudioWorklet thread (separate from main JS thread).
 * Receives 48kHz stereo frames from the browser, downsamples to 16kHz mono,
 * packs into 20ms Int16LE PCM frames (320 samples), and posts to main thread.
 *
 * Downsampling: linear interpolation 48kHz → 16kHz (ratio 3:1 for 48kHz input).
 * The browser may deliver 44.1kHz or 48kHz — we handle both via configurable ratio.
 *
 * Frame size: 320 samples @ 16kHz = 20ms = standard audio-gateway frame.
 */

class VoiceProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    // sampleRate is provided by AudioWorkletGlobalScope
    this._inputRate    = sampleRate; // typically 48000 or 44100
    this._outputRate   = 16000;
    this._ratio        = this._inputRate / this._outputRate;
    this._frameSize    = 320; // 20ms @ 16kHz
    this._buf          = new Float32Array(0);
    this._phase        = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    // Mix to mono: average all channels
    const nChannels = input.length;
    const nSamples  = input[0].length;
    const mono      = new Float32Array(nSamples);
    for (let ch = 0; ch < nChannels; ch++) {
      for (let i = 0; i < nSamples; i++) {
        mono[i] += input[ch][i];
      }
    }
    if (nChannels > 1) {
      for (let i = 0; i < nSamples; i++) mono[i] /= nChannels;
    }

    // Downsample via linear interpolation
    const outLen  = Math.floor(nSamples / this._ratio);
    const resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos   = i * this._ratio;
      const lo    = Math.floor(pos);
      const hi    = Math.min(lo + 1, nSamples - 1);
      const frac  = pos - lo;
      resampled[i] = mono[lo] * (1 - frac) + mono[hi] * frac;
    }

    // Append to rolling buffer
    const combined = new Float32Array(this._buf.length + resampled.length);
    combined.set(this._buf);
    combined.set(resampled, this._buf.length);
    this._buf = combined;

    // Emit complete 320-sample frames
    while (this._buf.length >= this._frameSize) {
      const frame  = this._buf.slice(0, this._frameSize);
      this._buf    = this._buf.slice(this._frameSize);

      // Convert Float32 [-1, 1] → Int16LE
      const int16 = new Int16Array(this._frameSize);
      for (let i = 0; i < this._frameSize; i++) {
        const clamped = Math.max(-1, Math.min(1, frame[i]));
        int16[i] = clamped < 0 ? clamped * 32768 : clamped * 32767;
      }

      this.port.postMessage(int16.buffer, [int16.buffer]);
    }

    return true; // keep processor alive
  }
}

registerProcessor('voice-processor', VoiceProcessor);
