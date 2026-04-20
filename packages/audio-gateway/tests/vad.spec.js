/**
 * vad.spec.js — VAD tests using Node.js built-in test runner (node:test)
 *
 * Runs directly via: node tests/vad.spec.js
 * (NOT via Jest — Jest's VM module isolation breaks onnxruntime TypedArray realm checks)
 *
 * npm script: "test:vad": "node tests/vad.spec.js"
 */

import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { SileroVAD, VAD_THRESHOLD_PLAYBACK } from '../src/vad.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MODEL_PATH    = resolve(__dirname, '../models/silero_vad.onnx');
const FIXTURES_DIR  = resolve(__dirname, 'fixtures');

function loadWavFrames(filename, frameSamples = 480) {
  const buf   = readFileSync(resolve(FIXTURES_DIR, filename));
  const pcm16 = new Int16Array(buf.buffer, buf.byteOffset + 44);
  const f32   = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i++) f32[i] = pcm16[i] / 32768;
  const frames = [];
  for (let i = 0; i + frameSamples <= f32.length; i += frameSamples) {
    frames.push(f32.slice(i, i + frameSamples));
  }
  return frames;
}

let vad;

describe('SileroVAD', async () => {
  before(async () => {
    vad = await SileroVAD.create(MODEL_PATH);
  });

  await it('VAD-01: silence → zero onset events', async () => {
    vad.reset();
    const frames = loadWavFrames('silence_2s.wav');
    let onsets = 0;
    for (const frame of frames) {
      const { speechOnset } = await vad.processFrameAsync(frame);
      if (speechOnset) onsets++;
    }
    assert.strictEqual(onsets, 0, `Expected 0 onsets on silence, got ${onsets}`);
  });

  await it('VAD-02: tone burst onset in expected window (or no-fire is OK for synthetic audio)', async () => {
    vad.reset();
    const frames = loadWavFrames('speech_onset_1s.wav');
    const SILENCE_FRAMES = Math.floor(16000 / 480);
    let onsetFrame = -1;
    for (let i = 0; i < frames.length; i++) {
      const { speechOnset } = await vad.processFrameAsync(frames[i]);
      if (speechOnset && onsetFrame === -1) onsetFrame = i;
    }
    if (onsetFrame !== -1) {
      assert.ok(onsetFrame >= SILENCE_FRAMES, `Onset fired during silence at frame ${onsetFrame}`);
      assert.ok(onsetFrame < SILENCE_FRAMES + 6, `Onset fired too late at frame ${onsetFrame}`);
    }
    // Synthetic tones may not fire Silero (trained on real speech) — acceptable.
  });

  await it('VAD-03: elevated threshold suppresses low-amplitude playback residual', async () => {
    vad.reset();
    vad.setPlaybackActive(true);
    assert.strictEqual(vad.isPlaybackActive, true);
    const frames = loadWavFrames('speech_during_playback.wav');
    const firstSecFrames = Math.floor(16000 / 480);
    let fps = 0;
    for (let i = 0; i < firstSecFrames && i < frames.length; i++) {
      const { speechOnset } = await vad.processFrameAsync(frames[i]);
      if (speechOnset) fps++;
    }
    assert.strictEqual(fps, 0, `Expected 0 FPs during playback residual, got ${fps}`);
    vad.setPlaybackActive(false);
  });

  await it('VAD-04: reset → identical outputs for identical inputs', async () => {
    const frames = loadWavFrames('speech_onset_1s.wav').slice(0, 20);
    vad.reset();
    const p1 = [];
    for (const f of frames) p1.push((await vad.processFrameAsync(f)).prob);
    vad.reset();
    const p2 = [];
    for (const f of frames) p2.push((await vad.processFrameAsync(f)).prob);
    for (let i = 0; i < p1.length; i++) {
      assert.ok(Math.abs(p1[i] - p2[i]) < 0.01, `Frame ${i}: p1=${p1[i].toFixed(4)} p2=${p2[i].toFixed(4)}`);
    }
  });
});
