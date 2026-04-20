/**
 * ConnectionStatus.jsx — Service health indicator strip.
 *
 * Compact row of monospace service pills in the header.
 * Green glow = online. Dim = offline. Amber = checking.
 */

import { useState, useEffect } from 'react';

const SERVICES = [
  { name: 'gw',  label: 'GATEWAY', url: 'http://localhost:3001/health' },
  { name: 'orch',label: 'ORCH',    url: 'http://localhost:3002/health' },
  { name: 'tts', label: 'TTS',     url: 'http://localhost:3003/health' },
  { name: 'met', label: 'METRICS', url: 'http://localhost:3004/health' },
];

const COLOR = {
  ok:       { dot: '#00e5b4', glow: 'rgba(0,229,180,0.35)', text: '#1e5c48' },
  error:    { dot: '#f72585', glow: 'rgba(247,37,133,0.25)', text: '#5c1e38' },
  checking: { dot: '#f7c948', glow: 'rgba(247,201,72,0.25)', text: '#5c4a1e' },
};

function useStatuses() {
  const [s, setS] = useState(Object.fromEntries(SERVICES.map(sv => [sv.name, 'checking'])));

  useEffect(() => {
    let alive = true;
    async function poll() {
      const results = await Promise.allSettled(
        SERVICES.map(sv =>
          fetch(sv.url, { signal: AbortSignal.timeout(2000) })
            .then(r => r.ok ? 'ok' : 'error')
            .catch(() => 'error')
        )
      );
      if (!alive) return;
      const next = {};
      results.forEach((r, i) => { next[SERVICES[i].name] = r.status === 'fulfilled' ? r.value : 'error'; });
      setS(next);
    }
    poll();
    const id = setInterval(poll, 5000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  return s;
}

export function ConnectionStatus() {
  const statuses = useStatuses();

  return (
    <div style={row}>
      {SERVICES.map(sv => {
        const status = statuses[sv.name] ?? 'checking';
        const c = COLOR[status];
        return (
          <div key={sv.name} style={pill} title={`${sv.label}: ${status}`}>
            <span style={{
              display: 'inline-block',
              width: 5, height: 5,
              borderRadius: '50%',
              background: c.dot,
              boxShadow: status === 'ok' ? `0 0 5px ${c.glow}` : 'none',
              flexShrink: 0,
              transition: 'all 0.3s',
            }} />
            <span style={{
              fontFamily: 'Space Mono',
              fontSize: 8,
              letterSpacing: '0.12em',
              color: status === 'ok' ? '#2e6854' : status === 'error' ? '#5c1e38' : '#5c4a1e',
            }}>
              {sv.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const row = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
};

const pill = {
  display: 'flex',
  alignItems: 'center',
  gap: 5,
  padding: '3px 7px',
  background: '#06090f',
  border: '1px solid #0e1d2b',
  borderRadius: 2,
};
