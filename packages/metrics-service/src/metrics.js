/**
 * metrics.js — Prometheus metrics registry for the barge-in engine.
 *
 * Exposes:
 *   barge_in_total                  counter   — total barge-in interrupt events
 *   barge_in_latency_ms             histogram — end-to-end interrupt latency (T₁ - T₀)
 *   llm_tokens_total                counter   — total LLM tokens streamed
 *   tts_chunks_total                counter   — total TTS sentence chunks sent to EL
 *   active_sessions                 gauge     — currently active voice sessions
 */

import { Registry, Counter, Histogram, Gauge } from 'prom-client';

// Use a dedicated registry (not the default global) so tests can reset it
export const registry = new Registry();

export const bargeInTotal = new Counter({
  name:    'barge_in_total',
  help:    'Total barge-in interrupt events',
  labelNames: ['session_id'],
  registers: [registry],
});

export const bargeInLatency = new Histogram({
  name:    'barge_in_latency_ms',
  help:    'End-to-end barge-in interrupt latency in milliseconds',
  buckets: [50, 100, 150, 200, 250, 300, 400, 500],
  registers: [registry],
});

export const llmTokensTotal = new Counter({
  name:    'llm_tokens_total',
  help:    'Total LLM tokens streamed',
  registers: [registry],
});

export const ttsChunksTotal = new Counter({
  name:    'tts_chunks_total',
  help:    'Total TTS sentence chunks forwarded to ElevenLabs',
  registers: [registry],
});

export const activeSessions = new Gauge({
  name:    'active_sessions',
  help:    'Currently active voice sessions',
  registers: [registry],
});

/**
 * Record a barge-in event.
 * @param {string} sessionId
 * @param {number} latencyMs  T₁ - T₀ in milliseconds
 */
export function recordBargeIn(sessionId, latencyMs) {
  bargeInTotal.inc({ session_id: sessionId });
  bargeInLatency.observe(latencyMs);
}
