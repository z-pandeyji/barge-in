/**
 * useAudioSession.js — React hook for the full audio I/O session.
 *
 * Manages:
 *   - getUserMedia with echoCancellation:true (AEC layer 1)
 *   - AudioContext + AudioWorklet (VoiceProcessor)
 *   - WS-IN WebSocket (mic PCM → audio-gateway)
 *   - WS-OUT WebSocket (ElevenLabs TTS audio ← audio-gateway)
 *   - AudioContext playback of TTS PCM chunks
 *   - WebSpeech API fallback STT (when VITE_DEEPGRAM_ENABLED != 'true')
 *
 * Returns:
 *   { connected, connecting, error, start, stop, isPlayingTts, isSpeaking }
 */

import { useState, useRef, useCallback } from 'react';

const WS_IN_URL     = import.meta.env.VITE_WS_IN_URL     ?? 'ws://localhost:3001/ws/in';
const WS_OUT_URL    = import.meta.env.VITE_WS_OUT_URL    ?? 'ws://localhost:3001/ws/out';
const SPEAK_URL     = import.meta.env.VITE_SPEAK_URL     ?? 'http://localhost:3002/api/speak';
const DEEPGRAM_ON   = import.meta.env.VITE_DEEPGRAM_ENABLED === 'true';
const SAMPLE_RATE   = 16000;

export function useAudioSession(sessionId) {
  const [connected,    setConnected]    = useState(false);
  const [connecting,   setConnecting]   = useState(false);
  const [error,        setError]        = useState(null);
  const [isPlayingTts, setIsPlayingTts] = useState(false);
  const [isSpeaking,   setIsSpeaking]   = useState(false);

  const audioCtxRef      = useRef(null);
  const streamRef        = useRef(null);
  const wsInRef          = useRef(null);
  const wsOutRef         = useRef(null);
  const workletRef       = useRef(null);
  const scheduledAt      = useRef(0); // next TTS chunk scheduled time
  const speechRecRef     = useRef(null); // WebSpeech fallback recognition
  const activeSourcesRef  = useRef(new Set()); // AudioBufferSourceNodes in-flight
  const ignoreAudioRef    = useRef(false);      // true while user is speaking (barge-in)

  const start = useCallback(async () => {
    if (connected || connecting) return;
    setConnecting(true);
    setError(null);

    try {
      // 1. Get microphone with echo cancellation (AEC layer 1)
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation:    true,
          noiseSuppression:    true,
          autoGainControl:     true,
          channelCount:        1,
          sampleRate:          { ideal: 16000 },
        },
      });
      streamRef.current = stream;

      // 2. AudioContext at 16kHz
      const audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE });
      audioCtxRef.current = audioCtx;

      // 3. Load AudioWorklet processor
      const workletUrl = new URL('../worklets/voice-processor.worklet.js', import.meta.url).href;
      await audioCtx.audioWorklet.addModule(workletUrl);
      const source  = audioCtx.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(audioCtx, 'voice-processor');
      workletRef.current = worklet;

      // 4. Connect WS-IN
      const wsIn = new WebSocket(`${WS_IN_URL}?sessionId=${encodeURIComponent(sessionId)}`);
      wsInRef.current = wsIn;
      wsIn.binaryType = 'arraybuffer';

      await new Promise((resolve, reject) => {
        wsIn.onopen  = () => resolve();
        wsIn.onerror = reject;
      });

      // 5. Pipe worklet frames → WS-IN; also handle VAD state messages from server
      worklet.port.onmessage = (ev) => {
        if (wsIn.readyState === WebSocket.OPEN) {
          wsIn.send(ev.data);
        }
      };

      // VAD back-channel: server sends { type:'vad', speech:bool } on speech onset/end
      wsIn.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'vad') {
              setIsSpeaking(msg.speech);

              if (msg.speech) {
                // Barge-in: immediately stop all in-flight TTS audio nodes,
                // reset the schedule pointer, and gate out any in-flight chunks.
                activeSourcesRef.current.forEach((src) => {
                  try { src.stop(); } catch (_) {}
                });
                activeSourcesRef.current.clear();
                scheduledAt.current = 0;
                ignoreAudioRef.current = true;  // suppress stale chunks still arriving
                setIsPlayingTts(false);
              } else {
                // User finished speaking — allow next TTS response to play
                ignoreAudioRef.current = false;
              }
            }
          } catch (_) {}
        }
      };

      source.connect(worklet);
      // Don't connect worklet to destination — we don't want mic playback

      // 6. Connect WS-OUT for TTS audio
      const wsOut = new WebSocket(`${WS_OUT_URL}?sessionId=${encodeURIComponent(sessionId)}`);
      wsOutRef.current = wsOut;
      wsOut.binaryType = 'arraybuffer';
      scheduledAt.current = 0;

      wsOut.onopen  = () => {};
      wsOut.onmessage = (ev) => { playPcmChunk(audioCtx, ev.data); };
      wsOut.onclose = () => {};
      wsOut.onerror = () => { console.error('[WS-OUT] audio stream error'); };

      // 7. WebSpeech fallback STT (no Deepgram key on server)
      if (!DEEPGRAM_ON && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)) {
        const SR = window.SpeechRecognition ?? window.webkitSpeechRecognition;
        const rec = new SR();
        rec.lang = 'en-US';
        rec.continuous = true;
        rec.interimResults = false;
        rec.onresult = (ev) => {
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            if (ev.results[i].isFinal) {
              const text = ev.results[i][0].transcript.trim();
              if (text) {
                fetch(SPEAK_URL, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ sessionId, text }),
                }).catch(() => {});
              }
            }
          }
        };
        rec.onerror = (ev) => {
          if (ev.error !== 'aborted') {
            try { rec.start(); } catch (_) {}
          }
        };
        rec.onend = () => {
          // Auto-restart unless we were stopped intentionally
          if (speechRecRef.current) {
            try { rec.start(); } catch (_) {}
          }
        };
        rec.start();
        speechRecRef.current = rec;
      }

      setConnected(true);
      setConnecting(false);
    } catch (err) {
      setError(err.message ?? 'Failed to start audio session');
      setConnecting(false);
      await stop();
    }
  }, [sessionId, connected, connecting]);

  const stop = useCallback(async () => {
    // Stop WebSpeech fallback first (setting null prevents auto-restart)
    if (speechRecRef.current) {
      const rec = speechRecRef.current;
      speechRecRef.current = null;
      try { rec.abort(); } catch (_) {}
    }

    // Stop any in-flight TTS audio nodes
    activeSourcesRef.current.forEach((src) => {
      try { src.stop(); } catch (_) {}
    });
    activeSourcesRef.current.clear();
    ignoreAudioRef.current = false;

    wsInRef.current?.close();
    wsOutRef.current?.close();
    workletRef.current?.disconnect();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    audioCtxRef.current?.close();

    wsInRef.current    = null;
    wsOutRef.current   = null;
    workletRef.current = null;
    streamRef.current  = null;
    audioCtxRef.current = null;
    scheduledAt.current = 0;

    setConnected(false);
    setIsPlayingTts(false);
    setIsSpeaking(false);
  }, []);

  /**
   * Schedule an Int16LE PCM chunk for seamless gapless playback.
   * @param {AudioContext} ctx
   * @param {ArrayBuffer}  buffer  Raw Int16LE PCM at 16kHz mono
   */
  function playPcmChunk(ctx, buffer) {
    if (ignoreAudioRef.current) return;
    const int16   = new Int16Array(buffer);
    const f32     = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) f32[i] = int16[i] / 32768;

    const audioBuf = ctx.createBuffer(1, f32.length, SAMPLE_RATE);
    audioBuf.copyToChannel(f32, 0);

    const source    = ctx.createBufferSource();
    source.buffer   = audioBuf;
    source.connect(ctx.destination);

    const now  = ctx.currentTime;
    const when = Math.max(now, scheduledAt.current);
    source.start(when);
    scheduledAt.current = when + audioBuf.duration;

    // Track active source so barge-in can stop it immediately
    activeSourcesRef.current.add(source);

    setIsPlayingTts(true);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (scheduledAt.current <= ctx.currentTime) setIsPlayingTts(false);
    };
  }

  return { connected, connecting, error, start, stop, isPlayingTts, isSpeaking };
}
