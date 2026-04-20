/**
 * deepgram.js — Deepgram Nova-2 live transcription wrapper.
 *
 * Opens a persistent WebSocket to Deepgram for the duration of a session.
 * Sends raw PCM 16kHz mono Int16LE audio and receives word-level transcripts.
 *
 * Emits:
 *   'transcript' { sessionId, text, isFinal, words }
 *   'error'      { err }
 *   'close'      {}
 */

import { createClient, LiveTranscriptionEvents } from '@deepgram/sdk';
import { EventEmitter } from 'node:events';

const SAMPLE_RATE     = 16000;
const CHANNELS        = 1;
const ENCODING        = 'linear16';
const MODEL           = process.env.DEEPGRAM_MODEL    ?? 'nova-2';
const LANGUAGE        = process.env.DEEPGRAM_LANGUAGE ?? 'en-US';
const INTERIM_RESULTS = true;
const ENDPOINTING     = 300; // ms — send final after 300ms silence

export class DeepgramTranscriber extends EventEmitter {
  /**
   * @param {string} apiKey     Deepgram API key
   * @param {string} sessionId  Owning session identifier
   * @param {import('pino').Logger} logger
   */
  constructor(apiKey, sessionId, logger) {
    super();
    this._apiKey    = apiKey;
    this._sessionId = sessionId;
    this._log       = logger;
    this._live      = null;
    this._open      = false;
  }

  /** Connect to Deepgram. Resolves when the connection is ready to receive audio. */
  async connect() {
    const dg   = createClient(this._apiKey);
    this._live = dg.listen.live({
      model:           MODEL,
      language:        LANGUAGE,
      encoding:        ENCODING,
      sample_rate:     SAMPLE_RATE,
      channels:        CHANNELS,
      interim_results: INTERIM_RESULTS,
      endpointing:     ENDPOINTING,
    });

    return new Promise((resolve, reject) => {
      this._live.on(LiveTranscriptionEvents.Open, () => {
        this._open = true;
        this._log.info({ sessionId: this._sessionId }, 'Deepgram connection open');
        resolve();
      });

      this._live.on(LiveTranscriptionEvents.Transcript, (data) => {
        const alt  = data?.channel?.alternatives?.[0];
        const text = alt?.transcript ?? '';
        if (!text) return;

        this.emit('transcript', {
          sessionId:  this._sessionId,
          text,
          isFinal:    data.is_final    ?? false,
          // speech_final is set by Deepgram when endpointing detects end-of-utterance.
          // Undefined when endpointing is disabled (not provided by the API).
          speechFinal: data.speech_final,
          words:       alt.words ?? [],
        });
      });

      this._live.on(LiveTranscriptionEvents.Error, (err) => {
        this._log.error({ err, sessionId: this._sessionId }, 'Deepgram error');
        this.emit('error', { err });
        reject(err);
      });

      this._live.on(LiveTranscriptionEvents.Close, () => {
        this._open = false;
        this._log.info({ sessionId: this._sessionId }, 'Deepgram connection closed');
        this.emit('close', {});
      });
    });
  }

  /**
   * Send a PCM audio buffer to Deepgram.
   * @param {Buffer | ArrayBuffer | Uint8Array} audioBuffer  Raw Int16LE PCM
   */
  send(audioBuffer) {
    if (!this._open || !this._live) return;
    this._live.send(audioBuffer);
  }

  /** Gracefully close the Deepgram connection. */
  async close() {
    if (!this._live) return;
    this._open = false;
    this._live.requestClose();
  }
}
