/**
 * playback-state.js — Tracks whether TTS audio is currently playing on the client.
 *
 * Used by the VAD to switch between quiescent (0.50) and playback (0.82) thresholds,
 * providing a software-level AEC layer on top of the browser's getUserMedia AEC.
 *
 * Emits 'change' events so the VAD and WS server can react synchronously.
 */

import { EventEmitter } from 'node:events';

export class PlaybackState extends EventEmitter {
  constructor() {
    super();
    this._active = false;
    this._startedAt = null;
  }

  /** Mark TTS playback as started (called when first audio chunk sent to client). */
  start() {
    if (this._active) return;
    this._active = true;
    this._startedAt = Date.now();
    this.emit('change', true);
  }

  /** Mark TTS playback as stopped (called on interrupt or natural end of speech). */
  stop() {
    if (!this._active) return;
    this._active = false;
    this._startedAt = null;
    this.emit('change', false);
  }

  get isActive() { return this._active; }

  /** How long (ms) playback has been running; null if not active. */
  get durationMs() {
    return this._active ? Date.now() - this._startedAt : null;
  }
}
