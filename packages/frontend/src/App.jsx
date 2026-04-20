/**
 * App.jsx — ElevenLabs Barge-In Engine — Mission Control UI
 *
 * Aesthetic: Deep-space phosphor terminal. Space Mono + Barlow Condensed.
 * Cyan signal on near-black. Hot-pink interrupt flash. Oscilloscope hero.
 */

import { useState, useCallback, useEffect, useRef } from 'react';
import { ConnectionStatus }   from './components/ConnectionStatus.jsx';
import { TranscriptTimeline } from './components/TranscriptTimeline.jsx';
import { MetricsDashboard }   from './components/MetricsDashboard.jsx';
import { VADOscilloscope }    from './components/VADOscilloscope.jsx';
import { ScenarioSelector, SCENARIOS } from './components/ScenarioSelector.jsx';
import { useAudioSession }    from './hooks/useAudioSession.js';
import { useTranscript }      from './hooks/useTranscript.js';
import { useMetrics }         from './hooks/useMetrics.js';

const SESSION_ID       = `sess-${Date.now().toString(36)}`;
const ORCHESTRATOR_URL = import.meta.env.VITE_ORCHESTRATOR_URL ?? 'http://localhost:3002';

/* ── Google Fonts + global reset injected once ──────────────────────── */
const GLOBAL_STYLE = `
  @import url('https://fonts.googleapis.com/css2?family=Space+Mono:ital,wght@0,400;0,700;1,400&family=Barlow+Condensed:wght@300;400;500;600;700&display=swap');

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  html, body, #root {
    height: 100%;
    background: #07090d;
    color: #b8cfe0;
    font-family: 'Barlow Condensed', sans-serif;
    overflow: hidden;
  }

  ::-webkit-scrollbar { width: 4px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #1e3048; border-radius: 2px; }

  select { font-family: inherit; }
  button { font-family: inherit; cursor: pointer; }

  /* Scanline texture over the entire page */
  #root::after {
    content: '';
    position: fixed;
    inset: 0;
    background: repeating-linear-gradient(
      0deg,
      transparent,
      transparent 2px,
      rgba(0,0,0,0.07) 2px,
      rgba(0,0,0,0.07) 4px
    );
    pointer-events: none;
    z-index: 999;
  }
`;

/* ── Audio self-test ─────────────────────────────────────────────────── */
async function runAudioSelfTest(setResults) {
  const results = [];
  function check(label, pass, note = '') {
    results.push({ label, pass, note });
    setResults([...results]);
  }
  check('getUserMedia', typeof navigator?.mediaDevices?.getUserMedia === 'function');
  check('AudioContext', typeof AudioContext !== 'undefined');
  check('AudioWorklet', typeof AudioContext !== 'undefined' && 'audioWorklet' in AudioContext.prototype);
  check('WebSocket', typeof WebSocket !== 'undefined');
  check('WebAssembly', typeof WebAssembly !== 'undefined');
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach(t => t.stop());
    check('Mic permission', true);
  } catch (e) { check('Mic permission', false, e.name); }
  try {
    const ctx = new AudioContext();
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(ctx.destination); src.start();
    await ctx.close();
    check('Audio output', true);
  } catch (e) { check('Audio output', false, e.message?.slice(0, 30)); }
}

/* ── Interrupt flash overlay ─────────────────────────────────────────── */
function InterruptFlash({ active }) {
  return (
    <div style={{
      position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 900,
      background: 'rgba(247, 37, 133, 0.12)',
      opacity: active ? 1 : 0,
      transition: active ? 'opacity 0s' : 'opacity 0.4s ease-out',
      boxShadow: active ? 'inset 0 0 80px rgba(247, 37, 133, 0.4)' : 'none',
    }} />
  );
}

/* ── Main ─────────────────────────────────────────────────────────────── */
export default function App() {
  const [scenario,     setScenario]     = useState(SCENARIOS[0]);
  const [selfTestOpen, setSelfTestOpen] = useState(false);
  const [testResults,  setTestResults]  = useState([]);
  const [testRunning,  setTestRunning]  = useState(false);
  const [flashActive,  setFlashActive]  = useState(false);
  const flashTimer = useRef(null);

  const audio      = useAudioSession(SESSION_ID);
  const transcript = useTranscript(SESSION_ID, { enabled: audio.connected });
  const metrics    = useMetrics({ pollIntervalMs: 1500 });

  /* Track interrupt flashes via barge-in counter change */
  const prevBargeIn = useRef(0);
  useEffect(() => {
    if (metrics.bargeInTotal > prevBargeIn.current) {
      prevBargeIn.current = metrics.bargeInTotal;
      setFlashActive(true);
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlashActive(false), 120);
    }
  }, [metrics.bargeInTotal]);

  const handleStartStop = useCallback(async () => {
    if (audio.connected) {
      await audio.stop();
    } else {
      await fetch(`${ORCHESTRATOR_URL}/api/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: SESSION_ID, systemPrompt: scenario.prompt }),
      }).catch(() => {});
      await audio.start();
    }
  }, [audio, scenario]);

  const handleSelfTest = useCallback(async () => {
    setTestResults([]);
    setTestRunning(true);
    await runAudioSelfTest(setTestResults);
    setTestRunning(false);
  }, []);

  /* Inject global styles once */
  useEffect(() => {
    const el = document.createElement('style');
    el.textContent = GLOBAL_STYLE;
    document.head.prepend(el);
    return () => el.remove();
  }, []);

  return (
    <>
      <InterruptFlash active={flashActive} />

      <div style={s.layout}>

        {/* ── Header ── */}
        <header style={s.header}>
          <div style={s.headerBrand}>
            <span style={s.brandMark}>◈</span>
            <span style={s.brandName}>BARGE-IN ENGINE</span>
            <span style={s.brandVer}>v0.1.0</span>
          </div>
          <div style={s.headerMid}>
            <span style={s.sessionTag}>SESSION <span style={s.sessionId}>{SESSION_ID}</span></span>
          </div>
          <div style={s.headerRight}>
            <span style={s.authorLabel}>BY</span>
            <span style={s.authorName}>SHIVANSHU PANDEY</span>
          </div>
          <ConnectionStatus />
        </header>

        {/* ── Body ── */}
        <div style={s.body}>

          {/* Left column */}
          <aside style={s.left}>

            {/* Oscilloscope hero */}
            <div style={s.panel}>
              <PanelLabel>SIGNAL MONITOR</PanelLabel>
              <VADOscilloscope
                isSpeaking={audio.isSpeaking}
                isPlayingTts={audio.isPlayingTts}
                connected={audio.connected}
              />
            </div>

            {/* Scenario */}
            <div style={s.panel}>
              <PanelLabel>SCENARIO</PanelLabel>
              <ScenarioSelector value={scenario.id} onChange={setScenario} />
            </div>

            {/* Start/Stop */}
            <div style={s.panel}>
              {audio.error && <div style={s.errBox}>{audio.error}</div>}
              <button
                style={{
                  ...s.mainBtn,
                  ...(audio.connected ? s.mainBtnStop : s.mainBtnStart),
                  opacity: audio.connecting ? 0.5 : 1,
                }}
                onClick={handleStartStop}
                disabled={audio.connecting}
              >
                {audio.connecting ? '◌  CONNECTING…'
                  : audio.connected ? '■  STOP SESSION'
                  : '●  START SESSION'}
              </button>
              <div style={s.statusRow}>
                <StatusDot active={audio.connected} color="#00e5b4" label="mic" />
                <StatusDot active={audio.isPlayingTts} color="#4cc9f0" label="tts" />
                <StatusDot active={flashActive} color="#f72585" label="barge-in" pulse />
              </div>
            </div>

            {/* Metrics */}
            <div style={s.panel}>
              <PanelLabel>TELEMETRY</PanelLabel>
              <MetricsDashboard
                bargeInTotal={metrics.bargeInTotal}
                avgLatencyMs={metrics.avgLatencyMs}
                activeSessions={metrics.activeSessions}
                loading={metrics.loading}
              />
            </div>

          </aside>

          {/* Right column — transcript */}
          <main style={s.right}>
            <div style={{ ...s.panel, flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <PanelLabel>TRANSCRIPT LOG</PanelLabel>
              <TranscriptTimeline entries={transcript.entries} />
            </div>
          </main>

        </div>

        {/* ── Footer / self-test ── */}
        <footer style={s.footer}>
          <div style={s.footerRow}>
            <button
              style={s.gearBtn}
              onClick={() => { setSelfTestOpen(v => !v); if (!selfTestOpen) handleSelfTest(); }}
            >
              ⚙ AUDIO SELF-TEST
            </button>
            <span style={s.footerCredit}>
              Real-time voice barge-in · Deepgram STT · Ollama LLM · ElevenLabs TTS ·{' '}
              <span style={{ color: '#1a4a5e' }}>Built by Shivanshu Pandey</span>
            </span>
          </div>

          <div style={{ ...s.selfTestPanel, maxHeight: selfTestOpen ? '200px' : '0', overflow: 'hidden', transition: 'max-height 0.3s ease' }}>
            <div style={s.selfTestInner}>
              <div style={s.selfTestRow}>
                <span style={s.selfTestTitle}>DIAGNOSTICS</span>
                {testRunning && <span style={{ color: '#f7c948', fontSize: 11, fontFamily: 'Space Mono' }}>RUNNING…</span>}
                {!testRunning && testResults.length > 0 && (
                  <button style={s.retestBtn} onClick={handleSelfTest}>RE-RUN</button>
                )}
              </div>
              <div style={s.testGrid}>
                {testResults.map((r, i) => (
                  <div key={i} style={s.testItem}>
                    <span style={{ color: r.pass ? '#00e5b4' : '#f72585', fontFamily: 'Space Mono', fontSize: 11 }}>
                      {r.pass ? '✓' : '✗'}
                    </span>
                    <span style={{ fontSize: 12, color: '#8aabb8', letterSpacing: '0.03em' }}>{r.label}</span>
                    {r.note && <span style={{ fontSize: 10, color: '#3d5c6e', fontFamily: 'Space Mono' }}>{r.note}</span>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </footer>

      </div>
    </>
  );
}

/* ── Sub-components ── */

function PanelLabel({ children }) {
  return (
    <div style={{
      fontFamily: 'Space Mono',
      fontSize: 9,
      letterSpacing: '0.18em',
      color: '#2e5870',
      marginBottom: 10,
      paddingBottom: 6,
      borderBottom: '1px solid #111d29',
      textTransform: 'uppercase',
    }}>
      {children}
    </div>
  );
}

function StatusDot({ active, color, label, pulse }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <div style={{
        width: 6, height: 6, borderRadius: '50%',
        background: active ? color : '#1c2e3d',
        boxShadow: active ? `0 0 6px ${color}` : 'none',
        transition: 'all 0.2s',
      }} />
      <span style={{ fontSize: 10, color: '#2e5870', fontFamily: 'Space Mono', letterSpacing: '0.1em' }}>
        {label}
      </span>
    </div>
  );
}

/* ── Styles ── */

const s = {
  layout: {
    height: '100vh',
    display: 'flex',
    flexDirection: 'column',
    background: '#07090d',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 20,
    padding: '0 20px',
    height: 44,
    borderBottom: '1px solid #0e1d2b',
    background: '#060810',
    flexShrink: 0,
  },
  headerBrand: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  brandMark: {
    color: '#00e5b4',
    fontSize: 14,
    lineHeight: 1,
  },
  brandName: {
    fontFamily: 'Space Mono',
    fontSize: 11,
    letterSpacing: '0.2em',
    color: '#c8dde8',
    fontWeight: 700,
  },
  brandVer: {
    fontFamily: 'Space Mono',
    fontSize: 9,
    color: '#2e5870',
    letterSpacing: '0.1em',
  },
  headerMid: {
    flex: 1,
    display: 'flex',
    justifyContent: 'center',
  },
  sessionTag: {
    fontFamily: 'Space Mono',
    fontSize: 9,
    color: '#2e5870',
    letterSpacing: '0.12em',
  },
  sessionId: {
    color: '#1a4a5e',
    marginLeft: 6,
  },
  body: {
    display: 'flex',
    flex: 1,
    overflow: 'hidden',
    gap: 1,
    background: '#0b0e14',
  },
  left: {
    width: 280,
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
    background: '#07090d',
    borderRight: '1px solid #0e1d2b',
    overflowY: 'auto',
  },
  right: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  panel: {
    padding: '12px 14px',
    background: '#07090d',
  },
  errBox: {
    background: 'rgba(247,37,133,0.08)',
    border: '1px solid rgba(247,37,133,0.3)',
    borderRadius: 3,
    padding: '6px 10px',
    fontSize: 11,
    color: '#f72585',
    fontFamily: 'Space Mono',
    marginBottom: 8,
  },
  mainBtn: {
    width: '100%',
    padding: '11px 0',
    border: 'none',
    borderRadius: 3,
    fontFamily: 'Space Mono',
    fontSize: 11,
    letterSpacing: '0.15em',
    fontWeight: 700,
    transition: 'all 0.15s',
  },
  mainBtnStart: {
    background: 'rgba(0,229,180,0.1)',
    color: '#00e5b4',
    border: '1px solid rgba(0,229,180,0.3)',
  },
  mainBtnStop: {
    background: 'rgba(247,37,133,0.1)',
    color: '#f72585',
    border: '1px solid rgba(247,37,133,0.3)',
  },
  statusRow: {
    display: 'flex',
    gap: 14,
    marginTop: 10,
    paddingTop: 10,
    borderTop: '1px solid #0e1d2b',
  },
  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginRight: 12,
  },
  authorLabel: {
    fontFamily: 'Space Mono',
    fontSize: 8,
    letterSpacing: '0.18em',
    color: '#1c3040',
  },
  authorName: {
    fontFamily: 'Space Mono',
    fontSize: 9,
    letterSpacing: '0.14em',
    color: '#2a5068',
    fontWeight: 700,
  },
  footer: {
    flexShrink: 0,
    borderTop: '1px solid #0e1d2b',
    background: '#060810',
    padding: '6px 20px',
  },
  footerRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerCredit: {
    fontFamily: 'Space Mono',
    fontSize: 8,
    letterSpacing: '0.08em',
    color: '#152030',
  },
  gearBtn: {
    background: 'none',
    border: 'none',
    fontFamily: 'Space Mono',
    fontSize: 9,
    letterSpacing: '0.15em',
    color: '#2e5870',
    padding: '4px 0',
    transition: 'color 0.15s',
  },
  selfTestPanel: { },
  selfTestInner: {
    paddingTop: 10,
  },
  selfTestRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  selfTestTitle: {
    fontFamily: 'Space Mono',
    fontSize: 9,
    letterSpacing: '0.15em',
    color: '#2e5870',
  },
  retestBtn: {
    background: 'none',
    border: '1px solid #1c2e3d',
    borderRadius: 2,
    padding: '2px 8px',
    fontFamily: 'Space Mono',
    fontSize: 9,
    letterSpacing: '0.1em',
    color: '#3d6070',
  },
  testGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: '4px 16px',
  },
  testItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
};
