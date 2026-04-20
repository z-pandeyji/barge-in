/**
 * llm-controller.test.js — LLM controller tests using Node.js http mock server.
 *
 * Uses node:http to spin up a local server that mimics Ollama's NDJSON stream.
 * No actual Ollama instance required.
 */

import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import http from 'node:http';
import { LLMController } from '../src/llm-controller.js';

// ── Mock Ollama server ─────────────────────────────────────────────────────

let server;
let serverPort;

/** Configurable response — tests set this before each request */
let mockResponder = null;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (mockResponder) {
      mockResponder(req, res);
    } else {
      res.writeHead(500);
      res.end('no mock set');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  serverPort = server.address().port;
});

afterAll(() => server.close());

function makeController() {
  return new LLMController({ baseUrl: `http://127.0.0.1:${serverPort}/api/chat`, model: 'test' });
}

function ndjsonStream(tokens, delayMs = 0) {
  return (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    let i = 0;
    function send() {
      if (i < tokens.length) {
        res.write(JSON.stringify({ message: { role: 'assistant', content: tokens[i] }, done: false }) + '\n');
        i++;
        if (delayMs > 0) setTimeout(send, delayMs);
        else setImmediate(send);
      } else {
        res.write(JSON.stringify({ done: true }) + '\n');
        res.end();
      }
    }
    send();
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('LLMController', () => {
  it('LLM-01: streams tokens and resolves with full text', async () => {
    mockResponder = ndjsonStream(['Hello', ', ', 'world', '!']);
    const ctrl   = makeController();
    const tokens = [];
    ctrl.on('token', (t) => tokens.push(t));
    const result = await ctrl.stream([{ role: 'user', content: 'hi' }]);
    expect(result).toBe('Hello, world!');
    expect(tokens).toEqual(['Hello', ', ', 'world', '!']);
  });

  it('LLM-02: emits done event with full text', async () => {
    mockResponder = ndjsonStream(['foo', 'bar']);
    const ctrl  = makeController();
    const dones = [];
    ctrl.on('done', (t) => dones.push(t));
    await ctrl.stream([{ role: 'user', content: 'test' }]);
    expect(dones).toEqual(['foobar']);
  });

  it('LLM-03: abort() cancels in-flight stream and emits abort event', async () => {
    // Slow stream — 50ms between tokens
    mockResponder = ndjsonStream(['tok1', 'tok2', 'tok3'], 50);
    const ctrl    = makeController();
    const aborts  = [];
    ctrl.on('abort', (partial) => aborts.push(partial));

    const streamPromise = ctrl.stream([{ role: 'user', content: 'go' }]);

    // Abort after first token has (likely) arrived
    await new Promise((r) => setTimeout(r, 30));
    ctrl.abort();

    const result = await streamPromise;
    expect(typeof result).toBe('string'); // partial text returned
    expect(aborts).toHaveLength(1);
    expect(ctrl.isStreaming).toBe(false);
  });

  it('LLM-04: HTTP error emits error event and throws', async () => {
    mockResponder = (req, res) => { res.writeHead(503); res.end('unavailable'); };
    const ctrl   = makeController();
    const errors = [];
    ctrl.on('error', (e) => errors.push(e));
    await expect(ctrl.stream([{ role: 'user', content: 'hi' }])).rejects.toThrow('503');
    expect(errors).toHaveLength(1);
  });

  it('LLM-05: handles empty token content without emitting token event', async () => {
    mockResponder = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: false }) + '\n');
      res.write(JSON.stringify({ message: { role: 'assistant', content: 'Hi' }, done: false }) + '\n');
      res.write(JSON.stringify({ done: true }) + '\n');
      res.end();
    };
    const ctrl   = makeController();
    const tokens = [];
    ctrl.on('token', (t) => tokens.push(t));
    const result = await ctrl.stream([{ role: 'user', content: 'hey' }]);
    expect(tokens).toEqual(['Hi']); // empty token not emitted
    expect(result).toBe('Hi');
  });

  it('LLM-06: isStreaming is true during stream, false after', async () => {
    mockResponder = ndjsonStream(['a', 'b'], 10);
    const ctrl = makeController();
    const promise = ctrl.stream([{ role: 'user', content: 'x' }]);
    expect(ctrl.isStreaming).toBe(true);
    await promise;
    expect(ctrl.isStreaming).toBe(false);
  });

  it('LLM-07: second stream() call aborts the first', async () => {
    mockResponder = ndjsonStream(['slow1', 'slow2', 'slow3'], 50);
    const ctrl   = makeController();
    const aborts = [];
    ctrl.on('abort', (p) => aborts.push(p));

    const first  = ctrl.stream([{ role: 'user', content: 'first' }]);
    await new Promise((r) => setTimeout(r, 20));

    // Change mock to fast stream for second call
    mockResponder = ndjsonStream(['fast']);
    const second = ctrl.stream([{ role: 'user', content: 'second' }]);

    await first;  // resolves with abort
    const result = await second;
    expect(result).toBe('fast');
    expect(aborts).toHaveLength(1);
  });
});
