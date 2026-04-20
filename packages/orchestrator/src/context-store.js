/**
 * context-store.js — In-memory conversation history per session.
 *
 * Stores OpenAI-compatible message objects:
 *   { role: 'system'|'user'|'assistant', content: string }
 *
 * Key behaviour:
 *   - addUser(text)         → pushes { role: 'user', content: text }
 *   - addAssistant(text)    → pushes { role: 'assistant', content: text }
 *   - markInterrupted()     → appends ' [interrupted]' to the last assistant message
 *                             (or adds an empty assistant [interrupted] if none exists)
 *   - getMessages()         → returns a snapshot for LLM consumption
 *   - clear()               → resets history (keeps system message if set)
 *
 * The [interrupted] marker is understood natively by GPT-4o, Qwen2, and other
 * instruction-tuned models — they treat it as a mid-sentence pause and maintain
 * conversational continuity.
 */

export class ContextStore {
  /**
   * @param {string} [systemPrompt]  Optional system message prepended to every getMessages() call
   */
  constructor(systemPrompt) {
    this._system  = systemPrompt ?? null;
    this._history = [];
  }

  /** Append a user turn. */
  addUser(text) {
    this._history.push({ role: 'user', content: String(text) });
    return this;
  }

  /** Append a completed assistant turn. */
  addAssistant(text) {
    this._history.push({ role: 'assistant', content: String(text) });
    return this;
  }

  /**
   * Mark the last assistant turn as interrupted.
   * If the last message is already an assistant turn, appends ' [interrupted]'.
   * If the last message is a user turn (LLM hadn't started yet), inserts
   * a minimal assistant placeholder so context is coherent.
   */
  markInterrupted() {
    const last = this._history[this._history.length - 1];
    if (last && last.role === 'assistant') {
      last.content = last.content.trimEnd() + ' [interrupted]';
    } else {
      // LLM hadn't produced any tokens yet — still log that it was interrupted
      this._history.push({ role: 'assistant', content: '[interrupted]' });
    }
    return this;
  }

  /**
   * Return messages snapshot suitable for passing to an LLM.
   * Prepends system message if configured.
   * @returns {Array<{role: string, content: string}>}
   */
  getMessages() {
    const msgs = this._system
      ? [{ role: 'system', content: this._system }, ...this._history]
      : this._history.slice();
    return msgs;
  }

  /** Number of turns (not counting system message). */
  get length() { return this._history.length; }

  /** Clear history. System prompt is retained. */
  clear() {
    this._history = [];
    return this;
  }

  /** Update system prompt. */
  setSystemPrompt(text) {
    this._system = String(text);
    return this;
  }
}
