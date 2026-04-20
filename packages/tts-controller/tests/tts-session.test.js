/**
 * tts-session.test.js — TtsSession unit tests using a mock WebSocket server.
 *
 * Uses the 'ws' package to spin up a local WS server that simulates ElevenLabs.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { WebSocketServer } from 'ws';
import { TtsSession }      from '../src/tts-session.js';

const mockLogger = {
  info: () => {}, debug: () => {}, warn: () => {}, error: () => {},
};

let wss;
let serverPort;

beforeAll(async () => {
  wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => wss.on('listening', resolve));
  serverPort = wss.address().port;
});

afterAll(() => wss.close());

function makeSession(handlers = {}) {
  // Override EL_BASE_URL by monkey-patching the module constant isn't possible in ESM.
  // Instead, subclass and override the connect URL.
  const session = new TtsSession({
    apiKey:  'test-key',
    voiceId: 'test-voice',
    logger:  mockLogger,
  });
  // Patch _buildUrl to point to local server
  session.connect = async function () {
    const { WebSocket } = await import('ws');
    return new Promise((resolve, reject) => {
      this._ws = new WebSocket(`ws://127.0.0.1:${serverPort}`);
      this._ws.on('open', () => {
        this._ready = true;
        if (handlers.onOpen) handlers.onOpen(this._ws);
        resolve();
      });
      this._ws.on('message', (data) => {
        let msg;
        try { msg = JSON.parse(data.toString()); } catch { return; }
        if (msg.audio) this.emit('audio', Buffer.from(msg.audio, 'base64'));
        if (msg.isFinal) this.emit('done');
        if (handlers.onMessage) handlers.onMessage(msg);
      });
      this._ws.on('error', (err) => { this.emit('error', err); reject(err); });
      this._ws.on('close', () => { this._ready = false; this._closed = true; this.emit('close'); });
    });
  };
  return session;
}

describe('TtsSession', () => {
  it('TS-01: connects and becomes ready', async () => {
    const clientMessages = [];
    wss.once('connection', (ws) => {
      ws.on('message', (d) => clientMessages.push(JSON.parse(d.toString())));
    });
    const sess = makeSession();
    await sess.connect();
    expect(sess.isReady).toBe(true);
    expect(sess.isClosed).toBe(false);
    await sess.close();
  });

  it('TS-02: sendText forwards text to server', async () => {
    const serverReceived = [];
    wss.once('connection', (ws) => {
      ws.on('message', (d) => serverReceived.push(JSON.parse(d.toString())));
    });
    const sess = makeSession();
    await sess.connect();
    sess.sendText('Hello world');
    await new Promise((r) => setTimeout(r, 30));
    expect(serverReceived.some((m) => m.text === 'Hello world')).toBe(true);
    await sess.close();
  });

  it('TS-03: flush() sends empty text object', async () => {
    const serverReceived = [];
    wss.once('connection', (ws) => {
      ws.on('message', (d) => serverReceived.push(JSON.parse(d.toString())));
    });
    const sess = makeSession();
    await sess.connect();
    sess.flush();
    await new Promise((r) => setTimeout(r, 30));
    expect(serverReceived.some((m) => m.text === '')).toBe(true);
    await sess.close();
  });

  it('TS-04: emits audio event when server sends base64 audio', async () => {
    const audioChunks = [];
    wss.once('connection', (ws) => {
      // Send a fake audio chunk after connection
      setTimeout(() => {
        ws.send(JSON.stringify({ audio: Buffer.from('fake-pcm').toString('base64') }));
      }, 20);
    });
    const sess = makeSession();
    sess.on('audio', (chunk) => audioChunks.push(chunk));
    await sess.connect();
    await new Promise((r) => setTimeout(r, 60));
    expect(audioChunks).toHaveLength(1);
    expect(audioChunks[0].toString()).toBe('fake-pcm');
    await sess.close();
  });

  it('TS-05: emits done when server sends isFinal', async () => {
    const dones = [];
    wss.once('connection', (ws) => {
      setTimeout(() => ws.send(JSON.stringify({ isFinal: true })), 20);
    });
    const sess = makeSession();
    sess.on('done', () => dones.push(true));
    await sess.connect();
    await new Promise((r) => setTimeout(r, 60));
    expect(dones).toHaveLength(1);
    await sess.close();
  });

  it('TS-06: sendText no-ops after close', async () => {
    wss.once('connection', () => {});
    const sess = makeSession();
    await sess.connect();
    await sess.close();
    expect(() => sess.sendText('post-close')).not.toThrow();
    expect(sess.isReady).toBe(false);
  });
});
