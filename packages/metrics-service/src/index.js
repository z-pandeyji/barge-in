/**
 * metrics-service — entry point
 *
 * Owns:
 *   - Prometheus counters + histograms (barge_in_latency_ms, barge_in_total, etc.)
 *   - In-memory transcript ring buffer (last 500 entries)
 *   - Fastify HTTP server exposing /metrics, /health, /transcripts
 *
 * Redis channels consumed:
 *   barge-in:interrupt   — record latency + increment counter
 *   barge-in:transcript  — store transcript entries
 */

import 'dotenv/config';
import Fastify from 'fastify';
import Redis   from 'ioredis';
import {
  registry,
  recordBargeIn,
  activeSessions,
  llmTokensTotal,
  ttsChunksTotal,
} from './metrics.js';
import cors    from '@fastify/cors';
import { TranscriptStore } from './transcript-store.js';

const PORT      = parseInt(process.env.METRICS_PORT ?? '3004', 10);
const REDIS_URL = process.env.REDIS_URL ?? '';

const INTERRUPT_CHANNEL  = 'barge-in:interrupt';
const TRANSCRIPT_CHANNEL = 'barge-in:transcript';
const LLM_TOKEN_CHANNEL  = 'barge-in:llm-token';
const TTS_CHUNK_CHANNEL  = 'barge-in:tts-chunk';

const store = new TranscriptStore(500);

// Track in-flight interrupt timestamps for latency calculation
// sessionId → T₀ (ms)
const pendingInterrupts = new Map();

// Active session tracking for the active_sessions gauge
const activeSessIds = new Set();

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
await app.register(cors, { origin: true });

// ── Redis subscriber ───────────────────────────────────────────────────────

if (REDIS_URL) {
  const sub = new Redis(REDIS_URL);
  sub.on('error', (e) => app.log.warn({ err: e }, 'Redis sub error'));

  await sub.subscribe(INTERRUPT_CHANNEL, TRANSCRIPT_CHANNEL, LLM_TOKEN_CHANNEL, TTS_CHUNK_CHANNEL);

  sub.on('message', (channel, message) => {
    let ev;
    try { ev = JSON.parse(message); } catch { return; }

    if (channel === INTERRUPT_CHANNEL) {
      // T₀ recorded at interrupt; T₁ = now (proxy — real T₁ is first audio after interrupt)
      const t0 = ev.ts ?? Date.now();
      const latency = Date.now() - t0;
      recordBargeIn(ev.sessionId ?? 'unknown', latency);
      app.log.info({ sessionId: ev.sessionId, latencyMs: latency }, 'barge-in recorded');
    }

    if (channel === TRANSCRIPT_CHANNEL && ev.isFinal) {
      store.add({ sessionId: ev.sessionId, text: ev.text, role: 'user' });
    }

    if (channel === LLM_TOKEN_CHANNEL && !ev.done) {
      llmTokensTotal.inc();
    }

    if (channel === TTS_CHUNK_CHANNEL) {
      ttsChunksTotal.inc();
    }
  });
}

// ── Routes ─────────────────────────────────────────────────────────────────

app.get('/health', async () => ({
  service:     'metrics-service',
  status:      'ok',
  port:        PORT,
  transcripts: store.size,
  redis:       REDIS_URL ? 'connected' : 'disabled',
}));

app.get('/metrics', async (req, reply) => {
  reply.type('text/plain; version=0.0.4');
  return registry.metrics();
});

app.get('/transcripts', async (req) => {
  const { sessionId } = req.query;
  return { entries: store.getAll(sessionId) };
});

// Direct push — used by orchestrator when Redis pub/sub is unavailable,
// and for AST (assistant) entries that never go through Redis transcript channel.
app.post('/api/transcript', async (req, reply) => {
  const { sessionId, text, role, interrupted } = req.body ?? {};
  if (!sessionId || !text) return reply.code(400).send({ error: 'sessionId and text required' });
  store.add({ sessionId, text, role: role ?? 'user', interrupted: interrupted ?? false });
  return { ok: true };
});

// TTS chunk counter — called by tts-controller each sentence chunk sent to ElevenLabs
app.post('/api/tts-chunk', async (req, reply) => {
  const { sessionId } = req.body ?? {};
  if (!sessionId) return reply.code(400).send({ error: 'sessionId required' });
  ttsChunksTotal.inc();
  return { ok: true };
});

// Session lifecycle — called by audio-gateway on WS-IN connect/disconnect
app.post('/api/session', async (req, reply) => {
  const { sessionId, event } = req.body ?? {};
  if (!sessionId || !['start', 'end'].includes(event))
    return reply.code(400).send({ error: 'sessionId and event (start|end) required' });
  if (event === 'start') {
    activeSessIds.add(sessionId);
  } else {
    activeSessIds.delete(sessionId);
  }
  activeSessions.set(activeSessIds.size);
  app.log.info({ sessionId, event, total: activeSessIds.size }, 'session lifecycle');
  return { ok: true, sessions: activeSessIds.size };
});

// ── Start ──────────────────────────────────────────────────────────────────

try {
  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`metrics-service listening on :${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
