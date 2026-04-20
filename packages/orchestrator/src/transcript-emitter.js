/**
 * transcript-emitter.js — Redis publisher for finalized transcripts.
 *
 * Subscribes to Redis channel `barge-in:transcript` (published by audio-gateway)
 * and re-emits final transcripts as EventEmitter events after injecting them
 * into the ContextStore.
 *
 * Emits:
 *   'transcript' { sessionId, text }  — on every final Deepgram transcript
 */

import { EventEmitter } from 'node:events';

export const TRANSCRIPT_CHANNEL = 'barge-in:transcript';

export class TranscriptEmitter extends EventEmitter {
  /**
   * @param {import('ioredis').Redis | null} redisSubscriber  Dedicated subscriber connection
   * @param {import('./context-store.js').ContextStore} contextStore
   * @param {import('pino').Logger} logger
   */
  constructor(redisSubscriber, contextStore, logger) {
    super();
    this._sub     = redisSubscriber;
    this._ctx     = contextStore;
    this._log     = logger;
    this._started = false;
  }

  /** Subscribe to the transcript channel. Resolves once subscribed. */
  async start() {
    if (this._started) return;
    this._started = true;

    if (!this._sub) {
      this._log.debug('TranscriptEmitter: no Redis — in-process only');
      return;
    }

    await this._sub.subscribe(TRANSCRIPT_CHANNEL);
    this._sub.on('message', (channel, message) => {
      if (channel !== TRANSCRIPT_CHANNEL) return;
      let ev;
      try {
        ev = JSON.parse(message);
      } catch {
        this._log.warn({ message }, 'TranscriptEmitter: invalid JSON');
        return;
      }
      // With endpointing enabled Deepgram fires two is_final:true events:
      //   1. is_final:true, speech_final:false  — segment done, utterance continues
      //   2. is_final:true, speech_final:true   — utterance complete (300ms silence)
      // We must only process the speech_final event to avoid double LLM turns.
      // Fallback: when endpointing is disabled, speech_final is undefined — use is_final.
      const isComplete = ev.speechFinal === true ||
                         (ev.speechFinal === undefined && ev.isFinal);
      if (!isComplete) return;
      // Per-session context is managed by runLlmTurn; skip shared-store write.
      this._ctx?.addUser(ev.text);
      this._log.debug({ sessionId: ev.sessionId, text: ev.text }, 'transcript → context');
      this.emit('transcript', { sessionId: ev.sessionId, text: ev.text });
    });
  }

  /**
   * Inject a transcript directly (used in tests / non-Redis mode).
   * @param {string} sessionId
   * @param {string} text
   */
  injectTranscript(sessionId, text) {
    this._ctx.addUser(text);
    this.emit('transcript', { sessionId, text });
  }

  async stop() {
    if (this._sub) {
      await this._sub.unsubscribe(TRANSCRIPT_CHANNEL);
    }
    this._started = false;
  }
}
