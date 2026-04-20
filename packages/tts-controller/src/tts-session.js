/**
 * tts-session.js — Per-session ElevenLabs persistent WebSocket lifecycle.
 *
 * Maintains a single persistent WebSocket to ElevenLabs for a voice session.
 * This avoids the ~150ms TLS handshake cost on every utterance.
 *
 * Protocol:
 *   1. Open WebSocket to wss://api.elevenlabs.io/v1/text-to-speech/{voiceId}/stream-input
 *   2. Send BOS (beginning-of-stream) with voice settings
 *   3. Stream text chunks via { text: "...", ... }
 *   4. Flush on interrupt: { text: "" }
 *   5. Send EOS (end-of-stream) when response is complete: { text: "" }
 *
 * Emits:
 *   'audio'  (chunk: Buffer)  — PCM audio from ElevenLabs
 *   'done'   ()               — ElevenLabs signalled end of audio
 *   'error'  (err: Error)
 *   'close'  ()
 *
 * Model: eleven_turbo_v2_5 (lowest latency — other models add 200ms+)
 */

import { EventEmitter } from 'node:events';
import { WebSocket }    from 'ws';

const EL_MODEL    = process.env.ELEVENLABS_MODEL_ID ?? 'eleven_turbo_v2_5';
const EL_BASE_URL = 'wss://api.elevenlabs.io/v1/text-to-speech';
const EL_OUTPUT   = 'pcm_16000'; // 16kHz mono PCM — matches audio-gateway

export class TtsSession extends EventEmitter {
  /**
   * @param {{ apiKey: string, voiceId: string, logger: import('pino').Logger }} opts
   */
  constructor({ apiKey, voiceId, logger }) {
    super();
    this._apiKey  = apiKey;
    this._voiceId = voiceId;
    this._log     = logger;
    this._ws      = null;
    this._ready   = false;
    this._closed  = false;
  }

  /** Open the persistent connection. Resolves when ready to send text. */
  async connect() {
    const url = `${EL_BASE_URL}/${this._voiceId}/stream-input?model_id=${EL_MODEL}&output_format=${EL_OUTPUT}`;

    return new Promise((resolve, reject) => {
      this._ws = new WebSocket(url, {
        headers: { 'xi-api-key': this._apiKey },
      });

      this._ws.on('open', () => {
        // BOS: initialize with voice settings
        this._ws.send(JSON.stringify({
          text: ' ',
          voice_settings: { stability: 0.5, similarity_boost: 0.8 },
          generation_config: { chunk_length_schedule: [120, 160, 250, 290] },
        }));
        this._ready = true;
        this._log.info({ voiceId: this._voiceId }, 'ElevenLabs WS open');
        resolve();
      });

      this._ws.on('message', (data) => {
        let msg;
        try {
          msg = JSON.parse(data.toString());
        } catch {
          this._log.warn('ElevenLabs: non-JSON message received');
          return;
        }

        if (msg.audio) {
          const chunk = Buffer.from(msg.audio, 'base64');
          this.emit('audio', chunk);
        }

        if (msg.isFinal) {
          this.emit('done');
        }
      });

      this._ws.on('error', (err) => {
        this._log.error({ err }, 'ElevenLabs WS error');
        this.emit('error', err);
        reject(err);
      });

      this._ws.on('close', (code, reason) => {
        const wasReady = this._ready;
        this._ready  = false;
        this._closed = true;
        this._log.info({ voiceId: this._voiceId, code, reason: reason?.toString() }, 'ElevenLabs WS closed');
        this.emit('close');
        // Surface unexpected mid-session drops so callers can surface the error.
        if (wasReady && code !== 1000) {
          this.emit('error', new Error(`ElevenLabs WS dropped: code=${code} ${reason ?? ''}`));
        }
      });
    });
  }

  /**
   * Send a text chunk to ElevenLabs for synthesis.
   * @param {string} text
   */
  sendText(text) {
    if (!this._ready || this._closed) {
      this._log.warn({ ready: this._ready, closed: this._closed }, '[TTS-SESSION] sendText skipped — not ready');
      return;
    }
    this._ws.send(JSON.stringify({ text }));
    this._log.debug({ voiceId: this._voiceId, textLen: text.length }, 'ElevenLabs text sent');
  }

  /**
   * Signal end-of-stream to ElevenLabs — generates audio for any remaining
   * buffered text and returns it.  Call after the last text chunk.
   *
   * Also used for barge-in flush (ElevenLabs uses the same signal for both;
   * the difference is whether audio follows or not).
   */
  flush() {
    if (!this._ready || this._closed) return;
    this._ws.send(JSON.stringify({ text: '' }));
    this._log.debug({ voiceId: this._voiceId }, 'ElevenLabs EOS/flush sent');
  }

  /**
   * Close the session gracefully.
   * Sends EOS flush, then closes the WebSocket.
   */
  async close() {
    if (this._closed || !this._ws) return;
    this.flush();
    this._ws.close(1000, 'session end');
    this._ready  = false;
    this._closed = true;
  }

  get isReady()  { return this._ready; }
  get isClosed() { return this._closed; }
}
