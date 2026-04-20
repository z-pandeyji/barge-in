/**
 * useTranscript.js — Polls the metrics-service /transcripts endpoint.
 *
 * Returns the latest transcript entries for the current session,
 * refreshed every 1 second while connected.
 *
 * Returns:
 *   { entries: Array<{sessionId, text, ts, interrupted}>, loading }
 */

import { useState, useEffect } from 'react';

const TRANSCRIPTS_URL = import.meta.env.VITE_METRICS_URL
  ? `${import.meta.env.VITE_METRICS_URL}/transcripts`
  : 'http://localhost:3004/transcripts';

export function useTranscript(sessionId, { enabled = true } = {}) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !sessionId) return;

    let cancelled = false;

    async function poll() {
      setLoading(true);
      try {
        const url = sessionId
          ? `${TRANSCRIPTS_URL}?sessionId=${encodeURIComponent(sessionId)}`
          : TRANSCRIPTS_URL;
        const res  = await fetch(url, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) setEntries(data.entries ?? []);
      } catch {
        // silently ignore — metrics-service may not be running
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    poll();
    const id = setInterval(poll, 1000);
    return () => { cancelled = true; clearInterval(id); };
  }, [sessionId, enabled]);

  return { entries, loading };
}
