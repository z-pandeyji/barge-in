/**
 * interrupt-bus.js — Redis subscriber for barge-in interrupt events.
 *
 * Subscribes to Redis channel `barge-in:interrupt` (published by audio-gateway's
 * InterruptEmitter) and triggers the 9-step interrupt sequence on the orchestrator.
 *
 * Falls back to in-process-only mode when Redis is unavailable.
 *
 * The 9-step interrupt sequence (called on each interrupt event):
 *   T₀  Record interrupt timestamp
 *    1. Abort in-flight LLM stream (AbortController.abort())
 *    2. Send ElevenLabs flush signal { text: "" }
 *    3. Drain ring buffer (audio-gateway handles this on publish)
 *    4. Mark context store partial response as [interrupted]
 *    5. Transition state machine: current → INTERRUPTED → LISTENING
 *    6. Measure latency T₁ - T₀ and emit metrics
 *
 * Emits:
 *   'interrupt' { sessionId, ts }
 */

import { EventEmitter } from 'node:events';

export const INTERRUPT_CHANNEL = 'barge-in:interrupt';

export class InterruptBus extends EventEmitter {
  /**
   * @param {import('ioredis').Redis | null} redisSubscriber  Dedicated subscriber conn
   * @param {import('pino').Logger}          logger
   */
  constructor(redisSubscriber, logger) {
    super();
    this._sub     = redisSubscriber;
    this._log     = logger;
    this._started = false;
  }

  /** Start listening for interrupt events. */
  async start() {
    if (this._started) return;
    this._started = true;

    if (!this._sub) {
      this._log.debug('InterruptBus: no Redis — in-process only');
      return;
    }

    await this._sub.subscribe(INTERRUPT_CHANNEL);

    this._sub.on('message', (channel, message) => {
      if (channel !== INTERRUPT_CHANNEL) return;
      let ev;
      try {
        ev = JSON.parse(message);
      } catch {
        this._log.warn({ message }, 'InterruptBus: invalid JSON');
        return;
      }
      this._log.info({ sessionId: ev.sessionId }, 'interrupt received');
      this.emit('interrupt', { sessionId: ev.sessionId, ts: ev.ts ?? Date.now() });
    });
  }

  /**
   * Inject an interrupt directly — used in tests and single-process deployments
   * where audio-gateway and orchestrator share the same process.
   * @param {string} sessionId
   */
  triggerInterrupt(sessionId) {
    this.emit('interrupt', { sessionId, ts: Date.now() });
  }

  async stop() {
    if (this._sub && this._started) {
      await this._sub.unsubscribe(INTERRUPT_CHANNEL);
    }
    this._started = false;
  }
}
