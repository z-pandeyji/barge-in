/**
 * llm-controller.js — Ollama NDJSON streaming LLM client.
 *
 * Streams tokens from a local Ollama instance using the native `/api/chat` endpoint
 * (NOT the OpenAI-compatible endpoint — we POST directly to NDJSON stream).
 *
 * Response format: newline-delimited JSON, each line:
 *   { "message": { "role": "assistant", "content": "<token>" }, "done": false }
 * Final line:
 *   { "done": true, "total_duration": ..., ... }
 *
 * Supports abort via AbortController — on interrupt, the in-flight fetch is
 * cancelled and the accumulated partial response is returned with [interrupted].
 *
 * Emits events (EventEmitter) for use by the orchestrator:
 *   'token'    (token: string)                   — each streamed token
 *   'done'     (fullText: string)                — stream completed normally
 *   'abort'    (partialText: string)             — stream cancelled mid-stream
 *   'error'    (err: Error)                      — fetch or parse error
 */

import { EventEmitter } from 'node:events';

const DEFAULT_BASE_URL = 'http://localhost:11434/api/chat';
const DEFAULT_MODEL    = 'qwen2:2b';

export class LLMController extends EventEmitter {
  /**
   * @param {{ baseUrl?: string, model?: string, logger?: import('pino').Logger }} opts
   */
  constructor({ baseUrl, model, logger } = {}) {
    super();
    this._baseUrl = baseUrl ?? process.env.LLM_BASE_URL ?? DEFAULT_BASE_URL;
    this._model   = model   ?? process.env.LLM_MODEL    ?? DEFAULT_MODEL;
    this._log     = logger  ?? { info: () => {}, debug: () => {}, warn: () => {}, error: () => {} };
    this._abort   = null;
  }

  /**
   * Stream a chat completion from Ollama.
   *
   * @param {Array<{role:string, content:string}>} messages  OpenAI-format message array
   * @returns {Promise<string>}  Full response text (resolves after done:true or abort)
   */
  async stream(messages) {
    // Cancel any in-flight request
    this._abort?.abort();
    const controller = new AbortController();
    this._abort = controller;

    let accumulated = '';

    try {
      const res = await fetch(this._baseUrl, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ model: this._model, messages, stream: true }),
        signal:  controller.signal,
      });

      if (!res.ok) {
        const body = await res.text();
        this._log.error({ status: res.status, body }, '[LLM] Ollama error response');
        throw new Error(`Ollama HTTP ${res.status}: ${body}`);
      }

      const reader  = res.body.getReader();
      const decoder = new TextDecoder();
      let   buf     = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop(); // keep incomplete last line

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          let parsed;
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            this._log.warn({ line: trimmed }, 'LLM: failed to parse NDJSON line');
            continue;
          }

          if (parsed.done) {
            this.emit('done', accumulated);
            this._abort = null;
            return accumulated;
          }

          const token = parsed.message?.content ?? '';
          if (token) {
            accumulated += token;
            this.emit('token', token);
          }
        }
      }

      // Stream ended without done:true (shouldn't happen with Ollama)
      this.emit('done', accumulated);
      this._abort = null;
      return accumulated;

    } catch (err) {
      if (err.name === 'AbortError') {
        const partial = accumulated;
        this.emit('abort', partial);
        this._abort = null;
        return partial;
      }
      this.emit('error', err);
      this._abort = null;
      throw err;
    }
  }

  /**
   * Abort the current in-flight stream immediately.
   * The stream() promise resolves with the partial text accumulated so far.
   */
  abort() {
    if (this._abort) {
      this._abort.abort();
      this._abort = null;
    }
  }

  get isStreaming() { return this._abort !== null; }
}
