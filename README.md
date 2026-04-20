# Barge-In Engine

**Real-time voice interruption for AI assistants.** Speak while the AI is talking — it stops immediately and listens to you.

Built by **Shivanshu Pandey**

---

## The Problem

Every voice AI today makes you wait. The assistant starts speaking and you're stuck listening until it finishes, even if you already have your answer, want to ask something else, or just need it to stop. This is the single most unnatural thing about talking to AI — human conversation never works this way.

## What This Solves

Barge-In Engine gives AI the ability to be interrupted mid-sentence, just like a real conversation:

- You ask something → AI starts responding with speech
- While it's speaking, you start talking
- The AI stops **instantly** (< 200ms), listens to what you said, and responds

No waiting. No awkward pauses. Natural conversation flow.

---

## How It Works

```
Browser Mic
    │  PCM 16kHz (WebSocket)
    ▼
audio-gateway  ──► Deepgram STT ──► barge-in:transcript (Redis)
    │                                         │
    │  VAD (Silero ONNX)                       ▼
    │  speech onset during TTS          orchestrator
    │  ──► interrupt signal ──►         (Ollama LLM)
    │                                         │
    │                                  barge-in:llm-token (Redis)
    │                                         │
    │                                         ▼
    │                                  tts-controller
    │                                  (ElevenLabs TTS)
    │                                         │
    │       PCM audio (WebSocket)              │
    ◄─────────────────────────────────────────┘
```

**Barge-in path (what makes it fast):**

1. Your mic audio streams to `audio-gateway` via WebSocket at 16kHz
2. Deepgram STT detects speech in real time — interim transcript fires within ~200ms
3. If an interim transcript arrives while TTS is playing → interrupt fires immediately
4. Redis publishes `barge-in:interrupt` → orchestrator aborts the LLM stream
5. `tts-controller` flushes the ElevenLabs buffer
6. Browser receives `{ type: 'vad', speech: true }` → all `AudioBufferSourceNode`s stopped
7. Stale TTS chunks are gated out with `ignoreAudioRef`
8. The full cycle — speech detected to audio stopped — takes **< 200ms**

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite, Web Audio API, AudioWorklet |
| WebSocket transport | Fastify + `@fastify/websocket` |
| Speech detection | Deepgram Nova-2 (streaming STT) |
| VAD (secondary) | Silero VAD v5 (ONNX, runs in Node.js) |
| Interrupt bus | Redis pub/sub |
| LLM | Ollama (local, `qwen2.5:3b` or any model) |
| TTS | ElevenLabs Turbo v2.5 (streaming WebSocket) |
| Metrics | Prometheus + Grafana |
| Infra | Docker Compose (Redis, Prometheus, Grafana) |

---

## Project Structure

```
packages/
  audio-gateway/     WebSocket server — mic in, TTS out, VAD, Deepgram
  orchestrator/      Session state machine, LLM streaming, interrupt handling
  tts-controller/    Sentence chunker, ElevenLabs WebSocket session
  metrics-service/   Prometheus metrics, transcript log, session tracking
  frontend/          React UI — oscilloscope, transcript timeline, scenario selector

infra/
  docker-compose.yml  Redis + Prometheus + Grafana
  prometheus/         Scrape config (targets metrics-service:3004)
  grafana/            Pre-provisioned dashboard

examples/
  express-integration/  Drop-in barge-in for Express apps
```

---

## Quick Start

### Prerequisites

- Node.js 20+
- Docker (for Redis, Prometheus, Grafana)
- [Ollama](https://ollama.ai) running locally
- Deepgram API key (free tier works)
- ElevenLabs API key

### 1. Clone and install

```bash
git clone git@github.com:z-pandeyji/barge-in.git
cd barge-in
npm install
```

### 2. Download the VAD model

```bash
bash scripts/download-vad-model.sh
```

### 3. Configure environment

Copy `.env.example` in each package and fill in your keys:

```bash
cp packages/audio-gateway/.env.example   packages/audio-gateway/.env
cp packages/tts-controller/.env.example  packages/tts-controller/.env
cp packages/orchestrator/.env.example    packages/orchestrator/.env
cp packages/metrics-service/.env.example packages/metrics-service/.env
cp packages/frontend/.env.example        packages/frontend/.env
```

Edit each `.env` file with your API keys:

| Key | Where to get it |
|---|---|
| `DEEPGRAM_API_KEY` | [console.deepgram.com](https://console.deepgram.com) |
| `ELEVENLABS_API_KEY` | [elevenlabs.io](https://elevenlabs.io) |
| `ELEVENLABS_VOICE_ID` | ElevenLabs voice library (pick any voice) |

### 4. Pull the LLM model

```bash
ollama pull qwen2.5:3b
```

### 5. Start infrastructure

```bash
docker compose -f infra/docker-compose.yml up -d
```

### 6. Start all services

```bash
npm run dev
```

This starts all five packages in parallel via Turborepo.

### 7. Open the UI

```
http://localhost:5173
```

Select a scenario (General, Tutor, Storyteller, etc.), click **START SESSION**, and start talking.

---

## Architecture Deep Dive

### Dual WebSocket Design

Two WebSocket connections per session:

- **WS-IN** (`/ws/in`) — browser mic PCM → server. Also carries VAD back-channel messages (JSON) from server to browser.
- **WS-OUT** (`/ws/out`) — server TTS audio → browser. Browser receives raw Int16LE PCM chunks and schedules them through the Web Audio API.

The separation means barge-in logic never blocks the audio output path.

### Why Deepgram for Barge-In (not just VAD)

Silero VAD raises its threshold during TTS playback to avoid echo false-positives. The browser's AEC (echo cancellation) removes most of the speaker signal from the mic, but the residual leaves the VAD probability in a grey zone — it can't reliably detect speech onset during playback.

Deepgram operates at the network level on raw PCM, unaffected by browser AEC artifacts. When an interim transcript arrives while `playbackState.isActive`, that's an unambiguous barge-in signal.

### Gapless TTS Playback

The `audio-gateway` maintains a ring buffer (30 slots) for in-flight TTS chunks. On barge-in:

1. Ring buffer is drained (no stale chunks forwarded)
2. `playbackState.stop()` signals the VAD to lower its threshold
3. Browser stops all tracked `AudioBufferSourceNode`s immediately
4. `ignoreAudioRef = true` gates out any chunks still in flight over WS-OUT

### Session State Machine

```
IDLE → LISTENING → LLM_STREAMING → TTS_STREAMING → LISTENING
                        ↑                    │
                        └────────────────────┘
                           (interrupt)
```

Each session is independent — multiple users can barge in simultaneously without interference.

---

## Scenarios

The frontend includes a scenario selector that pre-initializes the orchestrator with a system prompt:

| Scenario | System Prompt Style |
|---|---|
| General Assistant | Helpful, concise, voice-optimized |
| Math Tutor | Step-by-step problem solving |
| Storyteller | Dramatic narrative, immersive |
| Debate Partner | Challenges your arguments |
| Language Coach | Language learning and correction |

---

## Metrics

The metrics-service exposes Prometheus metrics at `:3004/metrics`:

| Metric | Description |
|---|---|
| `barge_in_total` | Total interruptions fired |
| `tts_chunks_total` | TTS audio chunks sent |
| `transcript_total` | Transcripts processed |
| `active_sessions` | Currently active sessions |

Grafana dashboard auto-provisions at `http://localhost:3000` (admin/admin).

---

## Running Tests

```bash
npm test
```

Individual packages:

```bash
cd packages/audio-gateway && npm test
cd packages/orchestrator && npm test
```

---

## Environment Reference

### audio-gateway

| Variable | Description | Default |
|---|---|---|
| `DEEPGRAM_API_KEY` | Deepgram API key | — |
| `ELEVENLABS_API_KEY` | ElevenLabs API key | — |
| `AUDIO_GATEWAY_PORT` | WS server port | `3001` |
| `VAD_MODEL_PATH` | Path to Silero ONNX model | `models/silero_vad.onnx` |
| `METRICS_URL` | metrics-service URL | `http://localhost:3004` |
| `REDIS_URL` | Redis connection URL | `redis://localhost:6379` |

### orchestrator

| Variable | Description | Default |
|---|---|---|
| `LLM_BASE_URL` | Ollama API base URL | `http://localhost:11434/api/chat` |
| `LLM_MODEL` | Model name | `qwen2.5:3b` |
| `ORCHESTRATOR_PORT` | HTTP port | `3002` |
| `SYSTEM_PROMPT` | Default system prompt | Built-in assistant prompt |

### tts-controller

| Variable | Description | Default |
|---|---|---|
| `ELEVENLABS_API_KEY` | ElevenLabs API key | — |
| `ELEVENLABS_VOICE_ID` | Voice ID | — |
| `ELEVENLABS_MODEL_ID` | TTS model | `eleven_turbo_v2_5` |
| `TTS_CONTROLLER_PORT` | HTTP port | `3003` |

---

## License

MIT
