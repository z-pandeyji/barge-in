/**
 * session.js — Voice session state machine
 *
 * States:
 *   IDLE          → waiting for first utterance
 *   LISTENING     → VAD active, capturing user speech
 *   LLM_STREAMING → LLM generating response tokens
 *   TTS_STREAMING → ElevenLabs synthesizing / playing audio
 *   INTERRUPTED   → barge-in detected; draining and resetting
 *
 * Transitions (legal edges):
 *   IDLE         → LISTENING
 *   LISTENING    → LLM_STREAMING
 *   LLM_STREAMING→ TTS_STREAMING
 *   LLM_STREAMING→ INTERRUPTED   (barge-in during generation)
 *   TTS_STREAMING→ INTERRUPTED   (barge-in during playback)
 *   TTS_STREAMING→ IDLE          (natural speech end)
 *   INTERRUPTED  → LISTENING     (ready for next utterance)
 *   INTERRUPTED  → IDLE          (session torn down)
 *
 * Any other transition throws TransitionError.
 */

import { EventEmitter } from 'node:events';

export const States = Object.freeze({
  IDLE:          'IDLE',
  LISTENING:     'LISTENING',
  LLM_STREAMING: 'LLM_STREAMING',
  TTS_STREAMING: 'TTS_STREAMING',
  INTERRUPTED:   'INTERRUPTED',
});

/** Thrown when an illegal state transition is attempted. */
export class TransitionError extends Error {
  constructor(from, to) {
    super(`Illegal transition: ${from} → ${to}`);
    this.name = 'TransitionError';
    this.from = from;
    this.to   = to;
  }
}

const LEGAL = new Map([
  [States.IDLE,          new Set([States.LISTENING])],
  [States.LISTENING,     new Set([States.LLM_STREAMING])],
  [States.LLM_STREAMING, new Set([States.TTS_STREAMING, States.INTERRUPTED, States.LISTENING])],
  [States.TTS_STREAMING, new Set([States.INTERRUPTED, States.IDLE, States.LISTENING])],
  [States.INTERRUPTED,   new Set([States.LISTENING, States.IDLE])],
]);

export class SessionStateMachine extends EventEmitter {
  /**
   * @param {string} sessionId
   */
  constructor(sessionId) {
    super();
    this.sessionId = sessionId;
    this._state    = States.IDLE;
    this._history  = [{ state: States.IDLE, ts: Date.now() }];
  }

  get state() { return this._state; }

  /**
   * Transition to `next` state.
   * @param {string} next  One of the States constants
   * @throws {TransitionError} if transition is illegal
   */
  transition(next) {
    const allowed = LEGAL.get(this._state);
    if (!allowed || !allowed.has(next)) {
      throw new TransitionError(this._state, next);
    }
    const prev     = this._state;
    this._state    = next;
    const entry    = { state: next, ts: Date.now() };
    this._history.push(entry);
    this.emit('transition', { sessionId: this.sessionId, from: prev, to: next, ts: entry.ts });
    return this;
  }

  /** Try to transition; returns false instead of throwing on illegal transition. */
  tryTransition(next) {
    try {
      this.transition(next);
      return true;
    } catch {
      return false;
    }
  }

  /** Full transition history [{ state, ts }] */
  get history() { return this._history.slice(); }

  /** Reset to IDLE — use when session ends or on fatal error. */
  reset() {
    const prev  = this._state;
    this._state = States.IDLE;
    this._history = [{ state: States.IDLE, ts: Date.now() }];
    this.emit('reset', { sessionId: this.sessionId, from: prev });
  }
}
