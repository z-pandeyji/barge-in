/**
 * MetricsDashboard.jsx — Precision instrument readout panel.
 *
 * Three large monospace numbers with unit labels.
 * Latency color-codes: green (<200ms), amber (200-300ms), red (>300ms).
 */

export function MetricsDashboard({ bargeInTotal, avgLatencyMs, activeSessions, loading }) {
  const lat = avgLatencyMs;
  const latColor = lat === 0 ? '#1a4a5e'
    : lat < 200 ? '#00e5b4'
    : lat < 300 ? '#f7c948'
    : '#f72585';

  const latTarget = lat > 0 && lat < 300 ? '< 300ms ✓' : lat >= 300 ? '> 300ms ✗' : '';

  return (
    <div style={grid}>
      <ReadoutCard
        label="BARGE-INS"
        value={loading ? '···' : bargeInTotal}
        unit=""
        color="#4cc9f0"
        subtext="total"
      />
      <ReadoutCard
        label="AVG LATENCY"
        value={loading || lat === 0 ? '—' : lat}
        unit={lat > 0 ? 'ms' : ''}
        color={latColor}
        subtext={latTarget}
      />
      <ReadoutCard
        label="SESSIONS"
        value={loading ? '···' : activeSessions}
        unit=""
        color="#00e5b4"
        subtext="active"
      />
    </div>
  );
}

function ReadoutCard({ label, value, unit, color, subtext }) {
  return (
    <div style={card}>
      <div style={{ fontFamily: 'Space Mono', fontSize: 8, letterSpacing: '0.2em', color: '#1e3d50', marginBottom: 6 }}>
        {label}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 3 }}>
        <span style={{
          fontFamily: 'Space Mono',
          fontSize: 22,
          fontWeight: 700,
          color,
          lineHeight: 1,
          textShadow: color !== '#1a4a5e' ? `0 0 20px ${color}40` : 'none',
          transition: 'color 0.4s, text-shadow 0.4s',
        }}>
          {value}
        </span>
        {unit && (
          <span style={{ fontFamily: 'Space Mono', fontSize: 9, color: '#1e3d50', letterSpacing: '0.1em' }}>
            {unit}
          </span>
        )}
      </div>
      {subtext && (
        <div style={{ fontFamily: 'Barlow Condensed', fontSize: 11, color: '#1e3d50', marginTop: 3, letterSpacing: '0.05em' }}>
          {subtext}
        </div>
      )}
    </div>
  );
}

const grid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(3, 1fr)',
  gap: 8,
};

const card = {
  background: '#060810',
  border: '1px solid #0e1d2b',
  borderRadius: 3,
  padding: '10px 10px 8px',
};
