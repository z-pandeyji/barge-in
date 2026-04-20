/**
 * transcript-store.js — In-memory ring buffer of recent transcript events.
 *
 * Keeps the last N transcript entries (default 500) for the /transcripts
 * REST endpoint and frontend streaming.
 *
 * Each entry:
 *   { sessionId, text, ts, interrupted: boolean }
 */

export class TranscriptStore {
  /**
   * @param {number} maxEntries  Maximum entries to retain (circular eviction)
   */
  constructor(maxEntries = 500) {
    this._max     = maxEntries;
    this._entries = [];
  }

  /**
   * Append a transcript entry.
   * @param {{ sessionId: string, text: string, role?: 'user'|'assistant', interrupted?: boolean }} ev
   */
  add({ sessionId, text, role = 'user', interrupted = false }) {
    const entry = { sessionId, text, role, ts: Date.now(), interrupted };
    this._entries.push(entry);
    if (this._entries.length > this._max) {
      this._entries.shift(); // evict oldest
    }
    return entry;
  }

  /**
   * Get all entries, optionally filtered by sessionId.
   * @param {string} [sessionId]
   * @returns {Array}
   */
  getAll(sessionId) {
    if (sessionId) return this._entries.filter((e) => e.sessionId === sessionId);
    return this._entries.slice();
  }

  /** Number of stored entries. */
  get size() { return this._entries.length; }

  /** Clear all entries. */
  clear() { this._entries = []; }
}
