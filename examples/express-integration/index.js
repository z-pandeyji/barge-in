/**
 * examples/express-integration/index.js
 *
 * Minimal Express.js integration showing how to embed the barge-in engine
 * in an existing Express application (~50 lines).
 *
 * Run:
 *   cd examples/express-integration
 *   npm install
 *   node index.js
 *
 * Then open http://localhost:8080 and observe the interrupt events.
 *
 * Prerequisites:
 *   - Redis running on localhost:6379
 *   - audio-gateway running on :3001
 *   - orchestrator running on :3002
 */

import express from 'express';
import Redis   from 'ioredis';

const app   = express();
const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');

app.use(express.json());

// ── Endpoint: receive a completed transcript and forward to orchestrator ───

app.post('/api/transcript', async (req, res) => {
  const { sessionId, text } = req.body;
  if (!sessionId || !text) return res.status(400).json({ error: 'sessionId and text required' });

  // Publish transcript as if it came from Deepgram
  await redis.publish('barge-in:transcript', JSON.stringify({
    sessionId,
    text,
    isFinal: true,
    words: [],
  }));

  res.json({ ok: true, sessionId, text });
});

// ── Endpoint: trigger a manual interrupt ──────────────────────────────────

app.post('/api/interrupt', async (req, res) => {
  const { sessionId } = req.body;
  if (!sessionId) return res.status(400).json({ error: 'sessionId required' });

  await redis.publish('barge-in:interrupt', JSON.stringify({
    sessionId,
    ts:     Date.now(),
    source: 'manual',
  }));

  res.json({ ok: true, sessionId });
});

// ── Subscribe to interrupt events and log them ────────────────────────────

const subRedis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
await subRedis.subscribe('barge-in:interrupt');

subRedis.on('message', (channel, message) => {
  const ev = JSON.parse(message);
  console.log(`[interrupt] sessionId=${ev.sessionId} ts=${ev.ts} source=${ev.source}`);
});

// ── Start ─────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT ?? '8080', 10);
app.listen(PORT, () => {
  console.log(`express-integration example listening on :${PORT}`);
  console.log(`POST /api/transcript  { sessionId, text }   — inject transcript`);
  console.log(`POST /api/interrupt   { sessionId }         — trigger interrupt`);
});
