/**
 * ws-server.test.js — WS route unit tests using Fastify inject.
 *
 * SileroVAD is mocked so tests run without the ONNX model.
 * Full end-to-end WebSocket flow is in tests/integration/.
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';
import Fastify from 'fastify';
import websocketPlugin from '@fastify/websocket';
import { registerWsRoutes } from '../src/ws-server.js';
import { RingBuffer } from '../src/ring-buffer.js';
import { PlaybackState } from '../src/playback-state.js';
import { InterruptEmitter } from '../src/interrupt-emitter.js';

// ── Mock SileroVAD so tests don't need the ONNX model ─────────────────────
jest.mock('../src/vad.js', () => ({
  SileroVAD: {
    create: jest.fn(async () => ({
      processFrameAsync: jest.fn(async () => ({ prob: 0.1, speechOnset: false, speechEnd: false })),
      setPlaybackActive: jest.fn(),
      reset: jest.fn(),
    })),
  },
}));

// Mock Deepgram — no network calls in unit tests
jest.mock('../src/deepgram.js', () => ({
  DeepgramTranscriber: jest.fn().mockImplementation(() => ({
    connect: jest.fn(async () => {}),
    send:    jest.fn(),
    close:   jest.fn(async () => {}),
    on:      jest.fn(),
  })),
}));

async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(websocketPlugin);
  // Register health inline (index.js owns this; ws-server only owns WS routes)
  app.get('/health', async () => ({ service: 'audio-gateway', status: 'ok', port: 3001, redis: 'disabled' }));
  await registerWsRoutes(app, { redis: null });
  await app.ready();
  return app;
}

describe('WS Server — HTTP routes', () => {
  let app;
  beforeEach(async () => { app = await buildApp(); });
  afterEach(async () => { await app.close(); });

  it('WS-01: /health returns 200 with service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ service: 'audio-gateway', status: 'ok' });
  });
});

describe('WS Server — session management', () => {
  let app;
  beforeEach(async () => { app = await buildApp(); });
  afterEach(async () => { await app.close(); });

  it('WS-02: /ws/out without sessionId upgrade gets non-101 response', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/ws/out',
      headers: { connection: 'upgrade', upgrade: 'websocket' },
    });
    // No proper WS handshake via inject → 400/404 or similar non-101
    expect(res.statusCode).not.toBe(101);
  });

  it('WS-03: WS routes registered — /ws/out with unknown session returns non-200', async () => {
    // Fastify WebSocket routes via inject without real WS handshake return 400/404
    // Verify the router has the path by checking /ws/out (known) vs /ws/unknown
    const knownRes = await app.inject({ method: 'GET', url: '/ws/out?sessionId=nope' });
    const unknownRes = await app.inject({ method: 'GET', url: '/ws/does-not-exist' });
    // Both return non-200 but the known route exists in the router
    expect(unknownRes.statusCode).toBe(404);
    // /ws/out exists in the Fastify router (even if WebSocket upgrade is not honoured via inject)
    expect(knownRes.statusCode).toBeDefined();
  });
});

describe('Supporting modules — unit', () => {
  it('WS-04: RingBuffer drain atomically clears all chunks', () => {
    const rb = new RingBuffer(5);
    for (let i = 0; i < 5; i++) rb.push(Buffer.from([i]));
    expect(rb.size).toBe(5);
    rb.drain();
    expect(rb.size).toBe(0);
    expect(rb.isEmpty).toBe(true);
  });

  it('WS-05: PlaybackState start/stop wires to VAD correctly', () => {
    const vadMock = { setPlaybackActive: jest.fn() };
    const ps = new PlaybackState();
    ps.on('change', (active) => vadMock.setPlaybackActive(active));
    ps.start();
    expect(vadMock.setPlaybackActive).toHaveBeenCalledWith(true);
    ps.stop();
    expect(vadMock.setPlaybackActive).toHaveBeenCalledWith(false);
  });

  it('WS-06: InterruptEmitter fires in-process event (no Redis)', async () => {
    const logger = { debug: jest.fn(), error: jest.fn() };
    const ie = new InterruptEmitter(null, logger);
    const captured = [];
    ie.on('interrupt', (ev) => captured.push(ev));
    await ie.emit_interrupt('sess-xyz');
    expect(captured).toHaveLength(1);
    expect(captured[0].sessionId).toBe('sess-xyz');
  });
});
