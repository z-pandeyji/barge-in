/**
 * interrupt-emitter.js — Redis publisher for barge-in interrupt events.
 *
 * Publishes to Redis channel `barge-in:interrupt` with a JSON payload:
 *   { sessionId, ts, source: 'vad' }
 *
 * The orchestrator subscribes to this channel and triggers the 9-step
 * interrupt sequence (LLM abort → EL flush → context injection → state reset).
 *
 * Falls back to in-process EventEmitter when Redis is unavailable (dev mode).
 */

import { EventEmitter } from 'node:events';

export const INTERRUPT_CHANNEL = 'barge-in:interrupt';

export class InterruptEmitter extends EventEmitter {
  /**
   * @param {import('ioredis').Redis | null} redisClient  null = in-process only
   * @param {import('pino').Logger}           logger
   */
  constructor(redisClient, logger) {
    super();
    this._redis  = redisClient;
    this._log    = logger;
  }

  /**
   * Publish an interrupt event for the given session.
   * @param {string} sessionId
   * @returns {Promise<void>}
   */
  async emit_interrupt(sessionId) {
    const payload = JSON.stringify({ sessionId, ts: Date.now(), source: 'vad' });

    // Always emit locally so in-process subscribers (e.g. integration tests) receive it.
    this.emit('interrupt', { sessionId });

    if (this._redis) {
      try {
        await this._redis.publish(INTERRUPT_CHANNEL, payload);
        this._log.debug({ sessionId }, 'interrupt published to Redis');
      } catch (err) {
        this._log.error({ err, sessionId }, 'Redis publish failed — interrupt local-only');
      }
    } else {
      this._log.debug({ sessionId }, 'interrupt emitted in-process (no Redis)');
    }
  }
}
