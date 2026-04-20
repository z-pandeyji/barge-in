/**
 * audio-gateway — entry point
 *
 * Owns:
 *   - WS-IN  : raw PCM audio frames from the browser mic (16kHz mono, 20ms/frame)
 *   - WS-OUT : PCM audio chunks from ElevenLabs flowing back to the browser
 *   - Silero VAD running on every WS-IN frame
 *   - Ring buffer drain on interrupt
 *   - Redis interrupt event publisher (channel: barge-in:interrupt)
 */

import 'dotenv/config';
import Fastify          from 'fastify';
import websocketPlugin  from '@fastify/websocket';
import Redis            from 'ioredis';
import cors             from '@fastify/cors';
import { registerWsRoutes } from './ws-server.js';

const TTS_AUDIO_CHANNEL = 'barge-in:tts-audio';

const PORT      = parseInt(process.env.AUDIO_GATEWAY_PORT ?? '3001', 10);
const REDIS_URL = process.env.REDIS_URL ?? '';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

await app.register(cors, { origin: true });
await app.register(websocketPlugin);

// Allow raw binary bodies for /push-audio (no-Redis path from tts-controller)
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' },
  (_req, body, done) => done(null, body));

// Redis client — optional (null = in-process only)
let redis = null;
if (REDIS_URL) {
  redis = new Redis(REDIS_URL, { lazyConnect: true });
  redis.on('error', (err) => app.log.warn({ err }, 'Redis error'));
  try {
    await redis.connect();
    app.log.info('Redis connected');
  } catch (err) {
    app.log.warn({ err }, 'Redis unavailable — running without pub/sub');
    redis = null;
  }
}

// Health endpoint
app.get('/health', async () => ({
  service: 'audio-gateway',
  status:  'ok',
  port:    PORT,
  redis:   redis ? 'connected' : 'disabled',
}));

// Register dual WebSocket routes — returns pushAudio(sessionId, buf) for non-Redis use
const { pushAudio } = await registerWsRoutes(app, { redis });

// ── Subscribe to TTS audio from tts-controller and relay to browser ────────
// This is the return path: tts-controller → Redis → audio-gateway → WS-OUT → browser
if (redis) {
  const redisSub = new Redis(REDIS_URL);
  redisSub.on('error', (e) => app.log.warn({ err: e }, 'Redis sub error'));
  await redisSub.subscribe(TTS_AUDIO_CHANNEL);

  let redisAudioCount = 0;
  redisSub.on('message', (_channel, message) => {
    let ev;
    try { ev = JSON.parse(message); } catch { return; }
    if (!ev.sessionId || !ev.audio) return;

    redisAudioCount++;
    if (redisAudioCount % 10 === 1) {
      app.log.info({ sessionId: ev.sessionId, chunk: redisAudioCount },
        '[GW] STEP 7 — tts-audio received from Redis → pushAudio');
    }

    // Decode base64 PCM and push to the browser's WS-OUT socket
    const buf = Buffer.from(ev.audio, 'base64');
    pushAudio(ev.sessionId, buf);
  });

  app.log.info('[GW] Subscribed to barge-in:tts-audio');
}

try {
  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`audio-gateway listening on :${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
