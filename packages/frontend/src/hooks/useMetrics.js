/**
 * useMetrics.js — Fetches and parses Prometheus metrics from metrics-service.
 *
 * Parses the text/plain Prometheus exposition format into a usable object.
 *
 * Returns:
 *   {
 *     bargeInTotal:   number,
 *     avgLatencyMs:   number,
 *     activeSessions: number,
 *     loading:        boolean,
 *   }
 */

import { useState, useEffect } from 'react';

const METRICS_URL = import.meta.env.VITE_METRICS_URL
  ? `${import.meta.env.VITE_METRICS_URL}/metrics`
  : 'http://localhost:3004/metrics';

function parsePrometheus(text) {
  const result = {
    bargeInTotal:   0,
    avgLatencyMs:   0,
    activeSessions: 0,
  };

  const lines = text.split('\n').filter((l) => !l.startsWith('#') && l.trim());

  for (const line of lines) {
    const [metric, value] = line.split(/\s+/);
    const num = parseFloat(value);
    if (isNaN(num)) continue;

    if (metric === 'barge_in_total') {
      result.bargeInTotal += num;
    } else if (metric === 'barge_in_latency_ms_sum') {
      result._latencySum = num;
    } else if (metric === 'barge_in_latency_ms_count') {
      result._latencyCount = num;
    } else if (metric === 'active_sessions') {
      result.activeSessions = num;
    }
  }

  if (result._latencyCount > 0) {
    result.avgLatencyMs = Math.round(result._latencySum / result._latencyCount);
  }
  delete result._latencySum;
  delete result._latencyCount;

  return result;
}

export function useMetrics({ pollIntervalMs = 2000 } = {}) {
  const [metrics, setMetrics] = useState({
    bargeInTotal: 0, avgLatencyMs: 0, activeSessions: 0,
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      setLoading(true);
      try {
        const res  = await fetch(METRICS_URL, { signal: AbortSignal.timeout(3000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        if (!cancelled) setMetrics(parsePrometheus(text));
      } catch {
        // silently ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    poll();
    const id = setInterval(poll, pollIntervalMs);
    return () => { cancelled = true; clearInterval(id); };
  }, [pollIntervalMs]);

  return { ...metrics, loading };
}
