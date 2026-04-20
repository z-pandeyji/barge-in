/**
 * orchestrator — entry point
 *
 * Coordinates the full voice session lifecycle:
 *   1. Receives transcript from TranscriptEmitter (barge-in:transcript Redis channel)
 *   2. Transitions state machine LISTENING → LLM_STREAMING
 *   3. Streams LLM response via LLMController (Ollama NDJSON)
 *   4. Publishes each token to barge-in:llm-token for tts-controller
 *   5. Transitions to TTS_STREAMING
 *   6. On interrupt (barge-in:interrupt): aborts LLM, marks [interrupted], transitions
 *      back to LISTENING
 *
 * Redis channels:
 *   consumed:  barge-in:interrupt, barge-in:transcript
 *   published: barge-in:llm-token
 */

import 'dotenv/config';
import Fastify               from 'fastify';
import Redis                 from 'ioredis';
import { SessionStateMachine, States } from './session.js';
import { ContextStore }      from './context-store.js';
import { LLMController }     from './llm-controller.js';
import { InterruptBus }      from './interrupt-bus.js';
import { TranscriptEmitter } from './transcript-emitter.js';

const PORT      = parseInt(process.env.ORCHESTRATOR_PORT ?? '3002', 10);
const REDIS_URL = process.env.REDIS_URL ?? '';

const INTERRUPT_CHANNEL  = 'barge-in:interrupt';
const TRANSCRIPT_CHANNEL = 'barge-in:transcript';
const LLM_TOKEN_CHANNEL  = 'barge-in:llm-token';

import cors                  from '@fastify/cors';

const SYSTEM_PROMPT   = process.env.SYSTEM_PROMPT ??
  'You are a voice assistant that speaks out loud. Your responses are converted to speech and played to the user. Respond in 1-2 short sentences. Never say you cannot hear or speak — you are a fully functional voice assistant.';
const METRICS_URL     = process.env.METRICS_URL ?? 'http://localhost:3004';
const TTS_CONTROLLER_URL = process.env.TTS_CONTROLLER_URL ?? 'http://localhost:3003';

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
await app.register(cors, { origin: true });

// ── Redis setup ────────────────────────────────────────────────────────────

let publisher   = null;
let intSub      = null;
let txSub       = null;

if (REDIS_URL) {
  publisher = new Redis(REDIS_URL);
  intSub    = new Redis(REDIS_URL);
  txSub     = new Redis(REDIS_URL);

  publisher.on('error', (e) => app.log.warn({ err: e }, 'Redis publisher error'));
  intSub.on('error',    (e) => app.log.warn({ err: e }, 'Redis intSub error'));
  txSub.on('error',     (e) => app.log.warn({ err: e }, 'Redis txSub error'));
}

// ── Session registry ───────────────────────────────────────────────────────
// sessionId → { sm, ctx, llm }

const sessions = new Map();

function getSession(sessionId, systemPrompt = SYSTEM_PROMPT) {
  if (sessions.has(sessionId)) return sessions.get(sessionId);
  const sm  = new SessionStateMachine(sessionId);
  const ctx = new ContextStore(systemPrompt);
  const llm = new LLMController({ logger: app.log });

  sm.transition(States.LISTENING);

  sessions.set(sessionId, { sm, ctx, llm });
  app.log.info({ sessionId, prompt: systemPrompt.slice(0, 60) }, 'session created');
  return sessions.get(sessionId);
}

// ── Interrupt handling ─────────────────────────────────────────────────────

const interruptBus = new InterruptBus(intSub, app.log);

interruptBus.on('interrupt', ({ sessionId }) => {
  const sess = sessions.get(sessionId);
  if (!sess) return;

  const { sm, ctx, llm } = sess;

  app.log.info({ sessionId, state: sm.state }, '[ORCH] INTERRUPT received → aborting LLM + marking context');

  // Abort in-flight LLM stream
  llm.abort();

  // Mark partial response as [interrupted]
  ctx.markInterrupted();

  // Transition state machine
  sm.tryTransition(States.INTERRUPTED);
  sm.tryTransition(States.LISTENING);

  app.log.info({ sessionId, state: sm.state }, '[ORCH] interrupt handled → state LISTENING');
});

await interruptBus.start();

// ── Transcript → LLM pipeline ──────────────────────────────────────────────

// TranscriptEmitter requires a ContextStore argument but each session manages its
// own per-session context. Pass null to signal in-process-only mode so the emitter
// never writes to a shared ghost store.
const txEmitter = new TranscriptEmitter(txSub, null, app.log);

/**
 * Run one LLM turn for a session. Called from both the transcript handler
 * and the POST /api/speak endpoint.
 */
/** POST a transcript entry to metrics-service (fire-and-forget). */
function postTranscript(sessionId, text, role, interrupted = false) {
  fetch(`${METRICS_URL}/api/transcript`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ sessionId, text, role, interrupted }),
  }).catch(() => {});
}

async function runLlmTurn(sessionId, text) {
  const sess = getSession(sessionId);
  const { sm, ctx, llm } = sess;

  app.log.info({ sessionId, text, state: sm.state },
    '[ORCH] STEP 4 — transcript received → starting LLM turn');

  // Inject transcript into per-session context
  ctx.addUser(text);
  postTranscript(sessionId, text, 'user');

  // Recover from states that can precede a new turn:
  //   TTS_STREAMING → LISTENING  (user spoke while AI audio was still playing)
  //   IDLE          → LISTENING  (first turn or after reset)
  if (sm.state === States.TTS_STREAMING) {
    app.log.info({ sessionId }, '[ORCH] state was TTS_STREAMING → recovering to LISTENING');
    sm.tryTransition(States.LISTENING);
  } else if (sm.state === States.IDLE) {
    app.log.info({ sessionId }, '[ORCH] state was IDLE → transitioning to LISTENING');
    sm.tryTransition(States.LISTENING);
  }

  // Transition to LLM_STREAMING
  if (!sm.tryTransition(States.LLM_STREAMING)) {
    app.log.warn({ sessionId, state: sm.state },
      '[ORCH] cannot start LLM — wrong state (transcript dropped)');
    return;
  }

  app.log.info({ sessionId, model: process.env.LLM_MODEL ?? 'qwen2.5:3b', msgCount: ctx.getMessages().length },
    '[ORCH] STEP 5 — calling Ollama LLM...');

  // Remove stale handlers from previous turns (prevents N² firing on turn N)
  llm.removeAllListeners('token');
  llm.removeAllListeners('done');
  llm.removeAllListeners('abort');
  llm.removeAllListeners('error');

  // LLM tokens go directly to tts-controller via HTTP (fire-and-forget per token).
  // Redis pub/sub has race conditions with per-token bursts; HTTP is simpler here.
  let tokenCount = 0;
  llm.on('token', (token) => {
    tokenCount++;
    if (tokenCount === 1) {
      app.log.info({ sessionId }, '[ORCH] STEP 5a — first LLM token → HTTP to tts-controller');
    }
    fetch(`${TTS_CONTROLLER_URL}/api/tokens`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ sessionId, token, done: false }),
    }).catch((e) => app.log.warn({ err: e.message, sessionId, tokenCount }, '[ORCH] token POST failed'));
  });

  llm.on('done', async (fullText) => {
    app.log.info({ sessionId, tokens: tokenCount, words: fullText.split(' ').length, text: fullText.slice(0, 80) },
      '[ORCH] STEP 5b — LLM done → EOS to tts-controller');
    ctx.addAssistant(fullText);
    postTranscript(sessionId, fullText, 'assistant');
    sm.tryTransition(States.TTS_STREAMING);

    fetch(`${TTS_CONTROLLER_URL}/api/tokens`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ sessionId, token: '', done: true }),
    }).catch((e) => app.log.warn({ err: e.message }, '[ORCH] EOS POST failed'));

    // Return to LISTENING so the next transcript can start a new turn.
    sm.tryTransition(States.LISTENING);
    app.log.info({ sessionId }, '[ORCH] state → LISTENING, ready for next utterance');
  });

  llm.on('abort', async (partialText) => {
    app.log.info({ sessionId, partial: partialText.length },
      '[ORCH] LLM stream aborted (barge-in)');
  });

  llm.on('error', (err) => {
    app.log.error({ sessionId, err: err.message }, '[ORCH] LLM emitted error event');
  });

  try {
    await llm.stream(ctx.getMessages());
  } catch (err) {
    if (err.name !== 'AbortError') {
      app.log.error({ err: err.message, sessionId }, '[ORCH] LLM stream ERROR — check Ollama is running');
      sm.tryTransition(States.LISTENING);
    }
  }
}

txEmitter.on('transcript', async ({ sessionId, text }) => {
  await runLlmTurn(sessionId, text);
});

await txEmitter.start();

// ── HTTP ───────────────────────────────────────────────────────────────────

app.get('/health', async () => ({
  service:  'orchestrator',
  status:   'ok',
  port:     PORT,
  sessions: sessions.size,
  redis:    publisher ? 'connected' : 'disabled',
}));

// ── POST /api/session — pre-initialize a session with a custom system prompt ─
// Called by the frontend before audio.start() to set the scenario system prompt.
app.post('/api/session', async (req, reply) => {
  const { sessionId, systemPrompt } = req.body ?? {};
  if (!sessionId) return reply.code(400).send({ error: 'sessionId required' });
  if (!sessions.has(sessionId)) {
    getSession(sessionId, systemPrompt ?? SYSTEM_PROMPT);
    app.log.info({ sessionId }, 'session pre-initialized via /api/session');
  }
  return { ok: true };
});

// ── POST /api/speak — STT fallback (used when Deepgram not configured) ─────
// Frontend WebSpeech API posts transcribed text here when no server-side STT.
app.post('/api/speak', async (req, reply) => {
  const { sessionId, text } = req.body ?? {};
  if (!sessionId || !text) return reply.code(400).send({ error: 'sessionId and text required' });
  app.log.info({ sessionId, text }, '/api/speak → runLlmTurn');
  // runLlmTurn also calls postTranscript(sessionId, text, 'user')
  runLlmTurn(sessionId, text).catch((err) => app.log.error({ err, sessionId }, 'runLlmTurn error'));
  return { ok: true };
});

app.get('/sessions/:sessionId', async (req, reply) => {
  const sess = sessions.get(req.params.sessionId);
  if (!sess) return reply.code(404).send({ error: 'not found' });
  return {
    sessionId: req.params.sessionId,
    state:     sess.sm.state,
    history:   sess.ctx.getMessages(),
  };
});

try {
  await app.listen({ port: PORT, host: '0.0.0.0' });
  app.log.info(`orchestrator listening on :${PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
