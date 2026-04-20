#!/usr/bin/env node
/**
 * gen-test-fixtures.js
 *
 * Generates synthetic WAV test clips used by the VAD unit tests.
 * Each fixture is a 16kHz mono PCM WAV file (the format Silero VAD expects).
 *
 * Output:  packages/audio-gateway/tests/fixtures/
 *   silence_2s.wav            — 2 seconds of digital silence
 *   speech_onset_1s.wav       — 1s silence then 1s 440Hz tone (simulates voice onset)
 *   speech_during_playback.wav — 2s of mixed signal (low-level noise + 1s speech burst)
 *   rapid_onset.wav           — two short speech bursts 200ms apart
 *
 * These are NOT real speech recordings — Silero VAD uses acoustic features
 * not present in pure tones. The fixtures are used to test the VAD
 * state machine logic (threshold, debounce, onset tracking) with
 * synthetic inputs whose timing is known exactly.
 *
 * For real speech accuracy tests, use your own recordings or the
 * Mozilla Common Voice dataset.
 *
 * Usage:  node scripts/gen-test-fixtures.js
 */

import { writeFileSync, mkdirSync } from 'fs';
import { resolve, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT_DIR = join(ROOT, 'packages', 'audio-gateway', 'tests', 'fixtures');

mkdirSync(OUT_DIR, { recursive: true });

const SAMPLE_RATE = 16000; // Hz — Silero expects 16kHz

// ─── WAV writer ───────────────────────────────────────────────────────────────

function writeWav(filePath, samples /* Float32Array */) {
  const numSamples = samples.length;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = SAMPLE_RATE * numChannels * bitsPerSample / 8;
  const blockAlign = numChannels * bitsPerSample / 8;
  const dataSize = numSamples * blockAlign;
  const fileSize = 44 + dataSize;

  const buf = Buffer.alloc(fileSize);

  // RIFF header
  buf.write('RIFF', 0);
  buf.writeUInt32LE(fileSize - 8, 4);
  buf.write('WAVE', 8);

  // fmt chunk
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);       // chunk size
  buf.writeUInt16LE(1, 20);        // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);

  // data chunk
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  // PCM samples — convert Float32 [-1,1] → Int16
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  writeFileSync(filePath, buf);
  console.log(`  wrote: ${filePath} (${(fileSize / 1024).toFixed(1)} KB)`);
}

// ─── Signal generators ────────────────────────────────────────────────────────

function silence(durationSecs) {
  return new Float32Array(Math.floor(durationSecs * SAMPLE_RATE));
}

function sineWave(durationSecs, freqHz, amplitude = 0.5) {
  const n = Math.floor(durationSecs * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amplitude * Math.sin(2 * Math.PI * freqHz * i / SAMPLE_RATE);
  }
  return out;
}

function concat(...arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function addNoise(signal, level = 0.02) {
  const out = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    out[i] = signal[i] + (Math.random() * 2 - 1) * level;
  }
  return out;
}

// ─── Generate fixtures ────────────────────────────────────────────────────────

console.log('\nGenerating VAD test fixtures...');
console.log('─'.repeat(50));

// 1. Pure silence — 2 seconds
writeWav(
  join(OUT_DIR, 'silence_2s.wav'),
  addNoise(silence(2), 0.001)  // tiny noise floor, not dead-zero
);

// 2. Speech onset — 1s silence then 1s 440Hz burst
writeWav(
  join(OUT_DIR, 'speech_onset_1s.wav'),
  concat(silence(1), sineWave(1, 440, 0.6))
);

// 3. Speech during playback — low-level background + 500ms speech burst at 1s
writeWav(
  join(OUT_DIR, 'speech_during_playback.wav'),
  addNoise(
    concat(
      sineWave(1.0, 220, 0.15),   // AI voice residual (low amp)
      sineWave(0.5, 440, 0.65),   // human voice burst (higher amp)
      sineWave(0.5, 220, 0.15),   // AI voice continues
    ),
    0.01
  )
);

// 4. Rapid onset — two 200ms speech bursts 200ms apart
writeWav(
  join(OUT_DIR, 'rapid_onset.wav'),
  concat(
    silence(0.3),
    sineWave(0.2, 440, 0.6),   // burst 1
    silence(0.2),
    sineWave(0.2, 440, 0.6),   // burst 2
    silence(0.3),
  )
);

console.log('─'.repeat(50));
console.log('Done. Fixtures in:', OUT_DIR);
console.log('');
