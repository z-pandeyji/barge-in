/**
 * ws-server.js — Dual WebSocket handler for audio-gateway.
 *
 * Routes:
 *   WS /ws/in   — browser mic PCM  (16kHz mono Int16LE, 20ms / 320-sample frames)
 *   WS /ws/out  — TTS audio stream (ElevenLabs PCM chunks → ring buffer → browser)
 *
 * Per-connection lifecycle:
 *   1. Client connects on /ws/in  → new SileroVAD + PlaybackState + DeepgramTranscriber
 *   2. Each audio frame runs VAD; speechOnset → publish interrupt + drain ring buffer
 *   3. Client connects on /ws/out → browser waits to receive TTS audio
 *   4. pushAudio(sessionId, buf)  → called by index.js when Redis delivers tts-audio
 *   5. When interrupt fires: drain ring buffer, stop playback state
 *
 * Session IDs are passed as query param: ?sessionId=<uuid>
 *
 * Returns: { pushAudio } — call this to relay PCM to the browser's WS-OUT socket.
 */

import { randomBytes }        from 'node:crypto';
import { SileroVAD }          from './vad.js';
import { RingBuffer }         from './ring-buffer.js';
import { PlaybackState }      from './playback-state.js';
import { InterruptEmitter }   from './interrupt-emitter.js';
import { DeepgramTranscriber } from './deepgram.js';

const VAD_MODEL_PATH  = process.env.VAD_MODEL_PATH  ?? './models/silero_vad.onnx';
const DEEPGRAM_KEY    = process.env.DEEPGRAM_API_KEY ?? '';
const METRICS_URL     = process.env.METRICS_URL      ?? 'http://localhost:3004';

/**
 * Register WebSocket routes on a Fastify instance that already has
 * @fastify/websocket registered.
 *
 * @param {import('fastify').FastifyInstance} app
 * @param {{ redis: import('ioredis').Redis | null }} opts
 * @returns {{ pushAudio: (sessionId: string, buf: Buffer) => void }}
 */
export async function registerWsRoutes(app, { redis }) {
  /** sessionId → { vad, ringBuffer, playbackState, interruptEmitter, deepgram, outSocket } */
  const sessions = new Map();

  // ── WS-IN: mic audio from browser ─────────────────────────────────────────
  app.get('/ws/in', { websocket: true }, async (socket, req) => {
    const sessionId = req.query.sessionId ?? randomBytes(4).toString('hex');
    app.log.info({ sessionId }, '[GW] STEP 1 — WS-IN connected, browser mic stream open');

    // Register session immediately so WS-OUT can find it while VAD/Deepgram load async
    const ringBuffer       = new RingBuffer(30);
    const playbackState    = new PlaybackState();
    const interruptEmitter = new InterruptEmitter(redis, app.log);
    sessions.set(sessionId, { vad: null, ringBuffer, playbackState, interruptEmitter, deepgram: null, outSocket: null });

    // Load VAD (async — WS-OUT may connect while this is in-flight)
    let vad;
    try {
      vad = await SileroVAD.create(VAD_MODEL_PATH);
      sessions.get(sessionId).vad = vad;
      app.log.info({ sessionId }, '[GW] STEP 2 — Silero VAD loaded OK');
    } catch (err) {
      app.log.error({ err }, '[GW] STEP 2 — VAD init FAILED — WS-IN rejected');
      sessions.delete(sessionId);
      socket.close(1011, 'VAD unavailable');
      return;
    }

    // Wire VAD threshold to playback state
    playbackState.on('change', (active) => {
      app.log.info({ sessionId, active }, '[GW] playback-state changed → VAD threshold adjusted');
      vad.setPlaybackActive(active);
    });
    // Sync current state — WS-OUT may have called playbackState.start() while VAD was loading
    vad.setPlaybackActive(playbackState.isActive);

    // Deepgram (optional — skip if no key configured)
    let deepgram = null;
    if (DEEPGRAM_KEY) {
      deepgram = new DeepgramTranscriber(DEEPGRAM_KEY, sessionId, app.log);
      deepgram.on('transcript', (ev) => {
        app.log.info({ sessionId, text: ev.text, isFinal: ev.isFinal },
          `[GW] STEP 3 — Deepgram transcript${ev.isFinal ? ' (FINAL) → publishing to Redis' : ' (interim)'}`);

        // ── Deepgram-driven barge-in ──────────────────────────────────────────
        // VAD threshold during TTS playback is unreliable (AEC removes the
        // speaker signal, leaving residual that Silero can't confidently classify).
        // Deepgram proves it hears the user — any non-utterance-final result
        // (interim OR is_final segment) while TTS is playing is the barge-in trigger.
        // We exclude speech_final:true because at that point the user has stopped talking.
        const sess = sessions.get(sessionId);
        const isBargeInEvent = ev.speechFinal !== true; // interim or is_final segment
        if (isBargeInEvent && ev.text?.trim() && sess?.playbackState?.isActive) {
          app.log.info({ sessionId, text: ev.text, isFinal: ev.isFinal, speechFinal: ev.speechFinal },
            '[GW] STEP 4a — Deepgram speech during TTS → BARGE-IN triggered');

          sess.ringBuffer.drain();
          sess.playbackState.stop();
          interruptEmitter.emit_interrupt(sessionId).catch(() => {});

          if (socket.readyState === 1) {
            socket.send(JSON.stringify({ type: 'vad', speech: true }));
          }
        }

        // When the utterance is fully complete, signal the browser to restore LISTENING.
        // speech_final:true = endpointing silence detected; is_final fallback for no-endpointing.
        const isUtteranceComplete = ev.speechFinal === true ||
                                    (ev.speechFinal === undefined && ev.isFinal);
        if (isUtteranceComplete && ev.text?.trim()) {
          if (socket.readyState === 1) {
            socket.send(JSON.stringify({ type: 'vad', speech: false }));
          }
        }

        if (redis) {
          redis.publish('barge-in:transcript', JSON.stringify(ev)).catch(() => {});
        }
      });
      try {
        await deepgram.connect();
        sessions.get(sessionId).deepgram = deepgram;
        app.log.info({ sessionId }, '[GW] STEP 3 — Deepgram STT connected');
      } catch (err) {
        app.log.warn({ err }, '[GW] STEP 3 — Deepgram connect FAILED — transcription disabled');
        deepgram = null;
      }
    } else {
      app.log.warn({ sessionId }, '[GW] STEP 3 — No Deepgram key — using WebSpeech fallback on frontend');
    }

    // Notify metrics-service that a session has started
    fetch(`${METRICS_URL}/api/session`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, event: 'start' }),
    }).catch(() => {});

    let frameCount = 0;
    socket.on('message', async (data) => {
      frameCount++;
      // Log every 100 frames (~2s) so we can confirm audio is flowing without log spam
      if (frameCount % 100 === 0) {
        app.log.info({ sessionId, frames: frameCount }, '[GW] audio frames received from browser (every 100)');
      }

      // data is a Buffer of Int16LE PCM (320 samples = 20ms @ 16kHz)
      // Convert to Float32Array (480 samples — Silero expects 30ms; zero-pad the diff)
      const int16 = new Int16Array(data.buffer, data.byteOffset, data.byteLength / 2);
      const f32   = new Float32Array(480);
      const copy  = Math.min(int16.length, 480);
      for (let i = 0; i < copy; i++) f32[i] = int16[i] / 32768;

      // Forward raw PCM to Deepgram STT (may be null if still connecting)
      sessions.get(sessionId)?.deepgram?.send(data);

      // VAD may still be loading on the very first frames — skip until ready
      if (!vad) return;

      let result;
      try {
        result = await vad.processFrameAsync(f32);
      } catch (err) {
        app.log.warn({ err }, '[GW] VAD frame error — skipping');
        return;
      }

      if (result.speechOnset) {
        app.log.info({ sessionId, vadProb: result.prob?.toFixed(3) },
          '[GW] STEP 4a — VAD: SPEECH ONSET detected → barge-in + interrupt');

        // Atomic drain — stops stale TTS audio reaching the client
        ringBuffer.drain();
        playbackState.stop();

        await interruptEmitter.emit_interrupt(sessionId);

        // Tell browser VAD detected speech (drives oscilloscope SPEAKING state)
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'vad', speech: true }));
        }
      }

      // speech:false is sent by the Deepgram final-utterance handler above.
      // Silero VAD speechEnd is logged only — avoids a duplicate ENDED signal
      // in the browser when Deepgram already sent speech:false.
      if (result.speechEnd) {
        app.log.debug({ sessionId }, '[GW] VAD: speech end');
      }
    });

    socket.on('close', async () => {
      app.log.info({ sessionId, totalFrames: frameCount }, '[GW] WS-IN closed');
      await deepgram?.close();
      sessions.delete(sessionId);
      // Notify metrics-service that the session has ended
      fetch(`${METRICS_URL}/api/session`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, event: 'end' }),
      }).catch(() => {});
    });

    socket.on('error', (err) => app.log.error({ err, sessionId }, '[GW] WS-IN error'));
  });

  // ── WS-OUT: browser waits here for TTS audio ───────────────────────────────
  // The browser connects and RECEIVES audio. Nothing is ever sent FROM the browser
  // on this socket. Audio is pushed via pushAudio() called by index.js when the
  // Redis barge-in:tts-audio subscription delivers a chunk.
  app.get('/ws/out', { websocket: true }, async (socket, req) => {
    const sessionId = req.query.sessionId;
    if (!sessionId) {
      socket.close(1008, 'sessionId required');
      return;
    }

    const sess = sessions.get(sessionId);
    if (!sess) {
      // Session not yet registered (WS-IN may not have connected yet) — wait briefly
      app.log.warn({ sessionId }, 'WS-OUT: session not found — closing');
      socket.close(1008, `unknown session ${sessionId}`);
      return;
    }

    app.log.info({ sessionId }, '[GW] STEP 5 — WS-OUT connected — browser ready to receive TTS audio');
    sess.outSocket = socket;
    sess.playbackState.start();

    socket.on('close', () => {
      app.log.info({ sessionId }, 'WS-OUT closed');
      sess.playbackState.stop();
      sess.outSocket = null;
    });

    socket.on('error', (err) => app.log.error({ err, sessionId }, 'WS-OUT error'));
  });

  // ── HTTP endpoint: push audio directly (used when Redis is not available) ──
  // e.g. POST /push-audio?sessionId=xxx  body: raw PCM buffer
  app.post('/push-audio', async (req, reply) => {
    const sessionId = req.query.sessionId;
    if (!sessionId) return reply.code(400).send({ error: 'sessionId required' });
    const buf = Buffer.from(await req.body);
    pushAudio(sessionId, buf);
    return { ok: true };
  });

  /**
   * Push a PCM audio buffer to the browser's WS-OUT connection for a session.
   * Called by index.js when barge-in:tts-audio arrives on Redis,
   * and can be called directly in single-process / no-Redis mode.
   *
   * @param {string} sessionId
   * @param {Buffer} buf  Raw Int16LE PCM
   */
  let audioChunkCount = 0;
  function pushAudio(sessionId, buf) {
    const sess = sessions.get(sessionId);
    if (!sess) {
      app.log.warn({ sessionId }, '[GW] pushAudio: session not found — audio dropped');
      return;
    }

    const { outSocket, ringBuffer, playbackState } = sess;

    // Ensure playback state is active (may have been stopped on interrupt)
    if (!playbackState.isActive) playbackState.start();

    // Push into ring buffer (handles overflow by evicting oldest)
    ringBuffer.push(buf);

    audioChunkCount++;
    if (audioChunkCount % 10 === 1) {
      app.log.info({ sessionId, chunk: audioChunkCount, bytes: buf.length },
        '[GW] STEP 8 — TTS audio chunk → WS-OUT → browser');
    }

    // Forward to browser if socket is open
    if (outSocket && outSocket.readyState === 1 /* OPEN */) {
      outSocket.send(buf);
    } else {
      app.log.warn({ sessionId }, '[GW] pushAudio: WS-OUT not open — audio dropped');
    }
  }

  return { pushAudio };
}
