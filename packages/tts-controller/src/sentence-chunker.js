/**
 * sentence-chunker.js — Stream token accumulator that emits complete sentences.
 *
 * ElevenLabs performs best when given complete sentences rather than individual
 * tokens. This class buffers streaming LLM tokens and flushes when it detects
 * a sentence boundary (. ! ? followed by whitespace or end-of-stream).
 *
 * Also supports comma/semicolon pauses for long clauses (configurable).
 *
 * Usage:
 *   const chunker = new SentenceChunker();
 *   chunker.on('chunk', (text) => sendToElevenLabs(text));
 *   for (const token of tokens) chunker.push(token);
 *   chunker.flush(); // send any remaining text
 *
 * Emits:
 *   'chunk' (text: string) — one complete sentence or forced flush
 */

import { EventEmitter } from 'node:events';

/** Sentence-ending punctuation that causes a flush. */
const SENTENCE_END = /[.!?]/;

/** Mid-sentence pause punctuation (optional — only flush when buffer is long). */
const PAUSE_PUNCT  = /[,;]/;
const PAUSE_MIN_LEN = 80; // only break on comma if buffer is this long

export class SentenceChunker extends EventEmitter {
  /**
   * @param {{ pauseOnComma?: boolean, pauseMinLen?: number }} opts
   */
  constructor({ pauseOnComma = false, pauseMinLen = PAUSE_MIN_LEN } = {}) {
    super();
    this._buf         = '';
    this._pauseOnComma = pauseOnComma;
    this._pauseMinLen  = pauseMinLen;
  }

  /**
   * Push a token into the chunker.
   * May synchronously emit 'chunk' if a sentence boundary is detected.
   * @param {string} token
   */
  push(token) {
    this._buf += token;
    this._tryFlush();
  }

  /**
   * Flush any remaining buffered text as a final chunk.
   * Call at end-of-stream or on interrupt.
   * @returns {string} the flushed text (empty string if nothing buffered)
   */
  flush() {
    const text = this._buf.trim();
    this._buf  = '';
    if (text) {
      this.emit('chunk', text);
    }
    return text;
  }

  /** Current accumulated buffer (before flush). */
  get buffer() { return this._buf; }

  /** True if there is un-flushed content. */
  get hasContent() { return this._buf.trim().length > 0; }

  // ── private ──────────────────────────────────────────────────────────────

  _tryFlush() {
    // Find positions of sentence-ending and comma/pause boundaries
    const sentenceRe = /[.!?](?:\s|$)/s;
    const sentenceIdx = this._buf.search(sentenceRe);

    // Optional comma break: only when buffer is long enough AND comma comes first
    if (this._pauseOnComma && this._buf.length >= this._pauseMinLen) {
      const pauseRe  = /[,;]\s/s;
      const pauseIdx = this._buf.search(pauseRe);
      if (pauseIdx !== -1 && (sentenceIdx === -1 || pauseIdx < sentenceIdx)) {
        const match = this._buf.match(/^(.*?[,;])\s/s);
        if (match) {
          const chunk = match[1].trim();
          this._buf   = this._buf.slice(match[0].length);
          if (chunk) {
            this.emit('chunk', chunk);
            this._tryFlush();
          }
          return;
        }
      }
    }

    // Sentence-ending punctuation followed by space/newline/end-of-string
    if (sentenceIdx !== -1) {
      const match = this._buf.match(/^(.*?[.!?])(\s|$)/s);
      if (match) {
        const chunk = match[1].trim();
        this._buf   = this._buf.slice(match[0].length);
        if (chunk) {
          this.emit('chunk', chunk);
          this._tryFlush();
        }
      }
    }
  }
}
