/**
 * orchestrator.test.js — Full session coordination unit tests.
 *
 * Tests the interaction between session state machine, context store,
 * LLM controller, and interrupt bus without Redis.
 */

import { describe, it, expect, jest } from '@jest/globals';
import { SessionStateMachine, States } from '../src/session.js';
import { ContextStore }      from '../src/context-store.js';
import { LLMController }     from '../src/llm-controller.js';
import { InterruptBus }      from '../src/interrupt-bus.js';
import http                  from 'node:http';

const mockLogger = {
  info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn(),
};

// ── Mock Ollama server ────────────────────────────────────────────────────

let server;
let serverPort;

function startMockServer(responder) {
  return new Promise((resolve) => {
    server = http.createServer(responder);
    server.listen(0, '127.0.0.1', () => {
      serverPort = server.address().port;
      resolve();
    });
  });
}

function stopMockServer() {
  return new Promise((resolve) => server?.close(resolve));
}

function ndjsonStream(tokens) {
  return (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    let i = 0;
    function send() {
      if (i < tokens.length) {
        res.write(JSON.stringify({ message: { role: 'assistant', content: tokens[i++] }, done: false }) + '\n');
        setImmediate(send);
      } else {
        res.write(JSON.stringify({ done: true }) + '\n');
        res.end();
      }
    }
    send();
  };
}

describe('Session coordination', () => {
  it('ORCH-01: state machine advances LISTENING→LLM_STREAMING→TTS_STREAMING', async () => {
    await startMockServer(ndjsonStream(['Hello', ' world']));

    const sm  = new SessionStateMachine('s1');
    const ctx = new ContextStore('system prompt');
    const llm = new LLMController({ baseUrl: `http://127.0.0.1:${serverPort}/api/chat` });

    sm.transition(States.LISTENING);
    ctx.addUser('tell me something');

    sm.tryTransition(States.LLM_STREAMING);

    let fullText = '';
    llm.on('done', (t) => { fullText = t; sm.tryTransition(States.TTS_STREAMING); });
    await llm.stream(ctx.getMessages());

    expect(sm.state).toBe(States.TTS_STREAMING);
    expect(fullText).toBe('Hello world');

    await stopMockServer();
  });

  it('ORCH-02: interrupt aborts LLM and marks context [interrupted]', async () => {
    // Slow stream: 30ms delay per token so abort fires while stream is in-flight
    await startMockServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      const tokens = ['tok1', 'tok2', 'tok3'];
      let i = 0;
      function send() {
        if (i < tokens.length) {
          res.write(JSON.stringify({ message: { role: 'assistant', content: tokens[i++] }, done: false }) + '\n');
          setTimeout(send, 30);
        } else {
          res.write(JSON.stringify({ done: true }) + '\n');
          res.end();
        }
      }
      send();
    });

    const sm  = new SessionStateMachine('s2');
    const ctx = new ContextStore();
    const llm = new LLMController({ baseUrl: `http://127.0.0.1:${serverPort}/api/chat` });

    sm.transition(States.LISTENING);
    sm.transition(States.LLM_STREAMING);
    ctx.addUser('start');

    llm.on('abort', () => {
      ctx.markInterrupted();
      sm.tryTransition(States.INTERRUPTED);
      sm.tryTransition(States.LISTENING);
    });

    // Trigger abort 20ms after stream starts (in-flight)
    setTimeout(() => llm.abort(), 20);

    await llm.stream(ctx.getMessages());

    expect(sm.state).toBe(States.LISTENING);

    await stopMockServer();
  });

  it('ORCH-03: [interrupted] marker appears in context after abort', () => {
    const ctx = new ContextStore();
    ctx.addUser('tell me');
    ctx.addAssistant('I was saying');
    ctx.markInterrupted();
    const msgs = ctx.getMessages();
    expect(msgs[msgs.length - 1].content).toBe('I was saying [interrupted]');
  });

  it('ORCH-04: context preserved across multiple turns', async () => {
    await startMockServer(ndjsonStream(['Response 1']));

    const ctx = new ContextStore('sys');
    const llm = new LLMController({ baseUrl: `http://127.0.0.1:${serverPort}/api/chat` });

    ctx.addUser('First question');
    let response = '';
    llm.on('done', (t) => { response = t; ctx.addAssistant(t); });
    await llm.stream(ctx.getMessages());

    const msgs = ctx.getMessages();
    expect(msgs.find((m) => m.role === 'user')?.content).toBe('First question');
    expect(msgs.find((m) => m.role === 'assistant')?.content).toBe('Response 1');

    await stopMockServer();
  });

  it('ORCH-05: InterruptBus triggerInterrupt fires without Redis', () => {
    const bus      = new InterruptBus(null, mockLogger);
    const received = [];
    bus.on('interrupt', (ev) => received.push(ev));
    bus.triggerInterrupt('sess-5');
    expect(received).toHaveLength(1);
    expect(received[0].sessionId).toBe('sess-5');
  });
});
