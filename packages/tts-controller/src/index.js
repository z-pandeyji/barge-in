/**
 * tts-controller — entry point
 *
 * Owns:
 *   - Persistent ElevenLabs WebSocket connection (TtsSession) per session
 *   - Sentence chunker (LLM token stream → TTS text units)
 *   - Flush signal on interrupt ({ text: "" })
 *   - Redis interrupt + token stream subscribers
 *
 * Redis channels consumed:
 *   barge-in:interrupt   — flush ElevenLabs on barge-in
 *   barge-in:llm-token   — incoming LLM tokens to chunk and forward to EL
 *
 * Redis channels published:
 *   barge-in:tts-audio   — EL PCM audio chunks forwarded to audio-gateway
 */

import 'dotenv/config';
import { createServer } from 'http';
import Redis            from 'ioredis';
import pino             from 'pino';
import { SentenceChunker } from './sentence-chunker.js';
import { TtsSession }      from './tts-session.js';

const PORT              = parseInt(process.env.TTS_CONTROLLER_PORT ?? '3003', 10);
const REDIS_URL         = process.env.REDIS_URL             ?? '';
const EL_API_KEY        = process.env.ELEVENLABS_API_KEY    ?? '';
const EL_VOICE_ID       = process.env.ELEVENLABS_VOICE_ID   ?? '';
const AUDIO_GATEWAY_URL = process.env.AUDIO_GATEWAY_URL     ?? 'http://localhost:3001';
const METRICS_URL       = process.env.METRICS_URL            ?? 'http://localhost:3004';

const INTERRUPT_CHANNEL = 'barge-in:interrupt';
const LLM_TOKEN_CHANNEL = 'barge-in:llm-token';
const TTS_AUDIO_CHANNEL = 'barge-in:tts-audio';

const log = pino({ level: process.env.LOG_LEVEL ?? 'info' });

// ── Redis setup ────────────────────────────────────────────────────────────

let publisher   = null;
let subscriber  = null;

if (REDIS_URL) {
  publisher  = new Redis(REDIS_URL);
  subscriber = new Redis(REDIS_URL);

  publisher.on('error',  (e) => log.warn({ err: e }, 'Redis publisher error'));
  subscriber.on('error', (e) => log.warn({ err: e }, 'Redis subscriber error'));
  publisher.on('connect',  () => log.info('[TTS] Redis publisher connected'));
  subscriber.on('connect', () => log.info('[TTS] Redis subscriber connected'));
} else {
  log.warn('[TTS] No REDIS_URL — will use HTTP /api/tokens fallback only');
}

// ── Session registry ───────────────────────────────────────────────────────
// sessionId → { ttsSession: TtsSession, chunker: SentenceChunker }
const sessions = new Map();
// sessionId → Promise<sess> — set synchronously before any await so that
// concurrent callers for the same sessionId share ONE ElevenLabs connection.
const sessionsPending = new Map();

/**
 * Get or lazily create the TTS session for a sessionId.
 * Thread-safe: uses a pending-promise map to prevent duplicate ElevenLabs
 * connections when multiple tokens arrive within the ~250ms connect window.
 */
function getOrCreateSession(sessionId) {
  if (sessions.has(sessionId)) return Promise.resolve(sessions.get(sessionId));
  if (sessionsPending.has(sessionId)) return sessionsPending.get(sessionId);

  // Start creation and register the promise BEFORE any await so concurrent
  // callers hit the sessionsPending branch above.
  const promise = _createSession(sessionId).finally(() => {
    sessionsPending.delete(sessionId);
  });
  sessionsPending.set(sessionId, promise);
  return promise;
}

async function _createSession(sessionId) {
  log.info({ sessionId }, '[TTS] STEP 6 — creating TTS session, connecting to ElevenLabs...');
  const ttsSession = new TtsSession({ apiKey: EL_API_KEY, voiceId: EL_VOICE_ID, logger: log });

  // Push audio directly to audio-gateway via HTTP — avoids Redis pub/sub latency
  // for per-chunk streaming and eliminates base64 encode/decode overhead.
  let elAudioCount = 0;
  ttsSession.on('audio', (chunk) => {
    elAudioCount++;
    if (elAudioCount % 5 === 1) {
      log.info({ sessionId, chunk: elAudioCount, bytes: chunk.length },
        '[TTS] STEP 6c — ElevenLabs audio chunk received → pushing to audio-gateway');
    }
    fetch(`${AUDIO_GATEWAY_URL}/push-audio?sessionId=${encodeURIComponent(sessionId)}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body:    chunk,
    }).catch((e) => log.warn({ err: e.message, sessionId }, '[TTS] push-audio failed'));
  });

  ttsSession.on('done', () => {
    log.info({ sessionId, totalChunks: elAudioCount }, '[TTS] ElevenLabs signalled audio done');
  });

  ttsSession.on('close', () => {
    // Remove from session registry so the next LLM turn creates a fresh EL connection.
    // ElevenLabs closes normally (1000) after each EOS — this is expected.
    sessions.delete(sessionId);
    log.info({ sessionId }, '[TTS] ElevenLabs WS closed — session removed, will reconnect on next turn');
  });

  ttsSession.on('error', (err) => log.error({ err, sessionId }, '[TTS] ElevenLabs session error'));

  if (EL_API_KEY) {
    try {
      await ttsSession.connect();
      log.info({ sessionId, voiceId: EL_VOICE_ID }, '[TTS] STEP 6a — ElevenLabs WS connected');
    } catch (err) {
      log.error({ err: err.message, sessionId }, '[TTS] STEP 6a — ElevenLabs connect FAILED');
    }
  } else {
    log.warn({ sessionId }, '[TTS] No ElevenLabs API key — TTS disabled');
  }

  let chunkCount = 0;
  const chunker = new SentenceChunker({ pauseOnComma: true });
  chunker.on('chunk', (text) => {
    chunkCount++;
    log.info({ sessionId, chunk: chunkCount, text },
      '[TTS] STEP 6b — sentence chunk → sending to ElevenLabs');
    ttsSession.sendText(text);
    // Increment tts_chunks_total in metrics-service via HTTP (reliable, no Redis)
    fetch(`${METRICS_URL}/api/tts-chunk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    }).catch(() => {});
  });

  const sess = { ttsSession, chunker };
  sessions.set(sessionId, sess);
  log.info({ sessionId }, '[TTS] TTS session ready');
  return sess;
}

// ── Redis subscriptions ────────────────────────────────────────────────────

if (subscriber) {
  await subscriber.subscribe(INTERRUPT_CHANNEL, LLM_TOKEN_CHANNEL);
  log.info({ channels: [INTERRUPT_CHANNEL, LLM_TOKEN_CHANNEL] }, '[TTS] Redis subscriptions active');

  subscriber.on('message', async (channel, message) => {
    log.info({ channel, messageLen: message.length }, '[TTS] Redis message received');
    let ev;
    try {
      ev = JSON.parse(message);
    } catch (e) {
      log.warn({ channel, err: e.message }, '[TTS] Redis message JSON parse failed');
      return;
    }

    if (channel === INTERRUPT_CHANNEL) {
      const sess = sessions.get(ev.sessionId);
      if (sess) {
        log.info({ sessionId: ev.sessionId }, '[TTS] interrupt → flushing ElevenLabs buffer');
        sess.chunker.flush();
        sess.ttsSession.flush();
      }
    }

    if (channel === LLM_TOKEN_CHANNEL) {
      const sess = await getOrCreateSession(ev.sessionId);
      if (ev.done) {
        log.info({ sessionId: ev.sessionId }, '[TTS] LLM done signal → chunker flush + EOS to ElevenLabs');
        sess.chunker.flush();          // emit any remaining buffered text
        sess.ttsSession.flush();       // send EOS { text:"" } → ElevenLabs generates final audio
      } else {
        sess.chunker.push(ev.token ?? '');
      }
    }
  });
}

// ── HTTP health endpoint ───────────────────────────────────────────────────

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      service:  'tts-controller',
      status:   'ok',
      port:     PORT,
      sessions: sessions.size,
      redis:    subscriber ? 'connected' : 'disabled',
    }));
    return;
  }

  // POST /api/tokens — no-Redis fallback: receive LLM tokens directly from orchestrator
  if (req.method === 'POST' && req.url === '/api/tokens') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      try {
        const ev = JSON.parse(body);
        if (ev.sessionId) {
          const sess = await getOrCreateSession(ev.sessionId);
          if (ev.done) {
            log.info({ sessionId: ev.sessionId }, '[TTS] STEP 7 — EOS received → chunker.flush + ttsSession.flush');
            sess.chunker.flush();      // emit buffered text
            sess.ttsSession.flush();   // EOS → ElevenLabs generates final audio
          } else {
            sess.chunker.push(ev.token ?? '');
          }
        } else {
          log.warn({ body: body.slice(0, 100) }, '[TTS] /api/tokens missing sessionId');
        }
      } catch (e) {
        log.error({ err: e.message, body: body.slice(0, 100) }, '[TTS] /api/tokens parse error');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    return;
  }

  res.writeHead(404);
  res.end();
});

server.listen(PORT, '0.0.0.0', () => {
  log.info(`tts-controller listening on :${PORT}`);
});
