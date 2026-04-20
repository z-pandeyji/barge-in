/**
 * vad.js — Silero VAD v5 ONNX wrapper
 *
 * Runs in audio-gateway process (Node.js).
 * Every 480-sample frame (30ms at 16kHz) → speech probability 0-1.
 * Hysteresis: 2 consecutive frames above threshold = speech onset.
 *             8 consecutive frames below 0.35       = speech end.
 * Hidden state (h, c tensors) persists across frames within a session.
 */

import * as ort from 'onnxruntime-node';

const FRAME_SAMPLES   = 480;   // 30ms @ 16kHz (model also accepts 512)
const SAMPLE_RATE     = 16000;
const STATE_SIZE      = 2 * 1 * 128; // Silero VAD v5 state tensor: [2, 1, 128]
const ONSET_FRAMES    = 2;     // consecutive frames above threshold
const END_FRAMES      = 8;     // consecutive frames below END_THRESHOLD
const END_THRESHOLD   = 0.35;

export const VAD_THRESHOLD_QUIESCENT = 0.50;
// During TTS playback the browser's AEC removes the speaker output from the
// mic signal, so we only need a modest bump to guard against bleed-through.
// 0.82 was so high that the human voice could never cross it — lowered to 0.62.
export const VAD_THRESHOLD_PLAYBACK  = 0.62;

export class SileroVAD {
  /** @param {ort.InferenceSession} session */
  constructor(session) {
    this._session = session;
    // Store as plain Array<number> — avoids typed-array realm-boundary issues
    // when running under Jest experimental-vm-modules.
    // onnxruntime Tensor constructor accepts ReadonlyArray<number> for float32.
    this._state  = new Array(STATE_SIZE).fill(0); // [2, 1, 128] — Silero VAD v5
    this._playbackActive = false;
    this._aboveCount = 0;
    this._belowCount = 0;
    this._speaking   = false;
  }

  /** Load model from file path and return a ready SileroVAD instance. */
  static async create(modelPath) {
    const session = await ort.InferenceSession.create(modelPath, {
      executionProviders: ['cpu'],
    });
    return new SileroVAD(session);
  }

  /**
   * Process a single 480-sample Float32 frame.
   * @param {Float32Array} samples  length must be exactly FRAME_SAMPLES
   * @returns {{ prob: number, speechOnset: boolean, speechEnd: boolean }}
   */
  async processFrameAsync(samples) {
    if (samples.length !== FRAME_SAMPLES) {
      throw new Error(`VAD expects ${FRAME_SAMPLES} samples, got ${samples.length}`);
    }

    // Convert to plain JS arrays to avoid TypedArray realm-boundary issues
    // under Jest's experimental-vm-modules (ort checks native Float32Array instanceof).
    const feeds = {
      input: new ort.Tensor('float32', Array.from(samples), [1, FRAME_SAMPLES]),
      state: new ort.Tensor('float32', this._state.slice(), [2, 1, 128]),
      sr:    new ort.Tensor('int64',   BigInt64Array.from([BigInt(SAMPLE_RATE)]), [1]),
    };

    const results = await this._session.run(feeds);

    // Persist state as plain array for next frame
    this._state = Array.from(results.stateN.data);

    const prob      = results.output.data[0];
    const threshold = this._playbackActive ? VAD_THRESHOLD_PLAYBACK : VAD_THRESHOLD_QUIESCENT;

    let speechOnset = false;
    let speechEnd   = false;

    if (prob >= threshold) {
      this._aboveCount++;
      this._belowCount = 0;
      if (!this._speaking && this._aboveCount >= ONSET_FRAMES) {
        this._speaking  = true;
        speechOnset     = true;
      }
    } else {
      this._belowCount++;
      this._aboveCount = 0;
      if (this._speaking && this._belowCount >= END_FRAMES) {
        this._speaking = false;
        speechEnd      = true;
      }
    }

    return { prob, speechOnset, speechEnd };
  }

  /** Raise/lower VAD threshold based on playback state. */
  setPlaybackActive(active) {
    this._playbackActive = !!active;
  }

  get isPlaybackActive() { return this._playbackActive; }

  /** Reset hidden state and debounce counters — call between sessions. */
  reset() {
    this._state = new Array(STATE_SIZE).fill(0);
    this._aboveCount = 0;
    this._belowCount = 0;
    this._speaking   = false;
  }
}
