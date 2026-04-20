/**
 * VADOscilloscope.jsx — Phosphor-glow oscilloscope hero component.
 *
 * Renders a real-time sinusoidal waveform with phosphor afterglow effect.
 * Uses canvas layering: dark CRT background + green grid graticule + glowing signal.
 *
 * States:
 *   idle     → slow, low-amplitude wave in dim teal
 *   speaking → fast, high-amplitude wave in bright cyan with hard glow
 *   tts      → smooth mid-amplitude wave in blue
 */

import { useEffect, useRef } from 'react';

export function VADOscilloscope({ isSpeaking, isPlayingTts, connected }) {
  const canvasRef = useRef(null);
  const frameRef  = useRef(null);
  const stateRef  = useRef({ amp: 0.05, freq: 0.8, phase: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const MID = H / 2;

    // Target state
    const target = isSpeaking
      ? { amp: 0.42, freq: 3.2, color: '#00e5b4', glow: '#00e5b4', glowPx: 12 }
      : isPlayingTts
      ? { amp: 0.22, freq: 1.8, color: '#4cc9f0', glow: '#4cc9f0', glowPx: 8 }
      : connected
      ? { amp: 0.06, freq: 0.9, color: '#1a5c6e', glow: '#1a5c6e', glowPx: 4 }
      : { amp: 0.03, freq: 0.4, color: '#0f2e38', glow: '#0f2e38', glowPx: 2 };

    const cur = stateRef.current;

    function lerp(a, b, t) { return a + (b - a) * t; }

    function drawGrid() {
      ctx.strokeStyle = '#0b1e2a';
      ctx.lineWidth = 0.5;

      // Horizontal grid lines (6 divisions)
      for (let i = 0; i <= 6; i++) {
        const y = (H / 6) * i;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      // Vertical grid lines (10 divisions)
      for (let i = 0; i <= 10; i++) {
        const x = (W / 10) * i;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }

      // Center crosshairs slightly brighter
      ctx.strokeStyle = '#0f2a38';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, MID); ctx.lineTo(W, MID); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
    }

    function draw(ts) {
      const t = ts / 1000;

      // Smooth state transitions
      cur.amp  = lerp(cur.amp,  target.amp,  0.06);
      cur.freq = lerp(cur.freq, target.freq, 0.04);
      cur.phase += cur.freq * 0.06;

      // Background with afterglow (semi-transparent clear)
      ctx.fillStyle = 'rgba(4, 6, 9, 0.55)';
      ctx.fillRect(0, 0, W, H);

      drawGrid();

      // Draw phosphor trace — two passes for glow effect
      for (let pass = 0; pass < 2; pass++) {
        const isGlow = pass === 0;
        ctx.beginPath();
        ctx.strokeStyle = isGlow ? target.glow : target.color;
        ctx.lineWidth   = isGlow ? target.glowPx : 1.5;
        ctx.globalAlpha = isGlow ? 0.15 : 0.95;

        if (isGlow) {
          ctx.filter = `blur(${target.glowPx / 2}px)`;
        } else {
          ctx.filter = 'none';
          // Hard bright core with shadow
          ctx.shadowColor = target.glow;
          ctx.shadowBlur  = 6;
        }

        for (let x = 0; x <= W; x += 2) {
          const phase = cur.phase + (x / W) * Math.PI * 6;
          // Add harmonics for more organic waveform
          const y = MID
            - cur.amp * H * Math.sin(phase)
            - cur.amp * 0.3 * H * Math.sin(phase * 2.1 + 0.4)
            - cur.amp * 0.12 * H * Math.sin(phase * 3.7 + 0.9);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.stroke();
      }

      ctx.filter = 'none';
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;

      // CRT vignette overlay
      const vignette = ctx.createRadialGradient(W/2, H/2, H*0.2, W/2, H/2, H*0.85);
      vignette.addColorStop(0, 'rgba(0,0,0,0)');
      vignette.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, W, H);

      // State label
      const label = isSpeaking ? 'SPEAKING' : isPlayingTts ? 'AI SPEAKING' : connected ? 'LISTENING' : 'STANDBY';
      const labelColor = isSpeaking ? '#00e5b4' : isPlayingTts ? '#4cc9f0' : connected ? '#1a5c6e' : '#0f2e38';
      ctx.font = '700 9px "Space Mono", monospace';
      ctx.letterSpacing = '0.18em';
      ctx.fillStyle = labelColor;
      ctx.globalAlpha = 0.85;
      ctx.fillText(label, 10, H - 10);
      ctx.globalAlpha = 1;

      // VAD probability display (simulated)
      const probDisplay = isSpeaking ? (0.75 + Math.random() * 0.24).toFixed(3)
                        : isPlayingTts ? (0.15 + Math.random() * 0.1).toFixed(3)
                        : (Math.random() * 0.08).toFixed(3);
      ctx.font = '400 9px "Space Mono", monospace';
      ctx.fillStyle = labelColor;
      ctx.globalAlpha = 0.6;
      ctx.fillText(`VAD ${probDisplay}`, W - 80, H - 10);
      ctx.globalAlpha = 1;

      frameRef.current = requestAnimationFrame(draw);
    }

    frameRef.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frameRef.current);
      ctx.filter = 'none';
      ctx.shadowBlur = 0;
    };
  }, [isSpeaking, isPlayingTts, connected]);

  return (
    <div style={wrapper}>
      <canvas
        ref={canvasRef}
        width={252}
        height={110}
        style={canvasStyle}
      />
    </div>
  );
}

const wrapper = {
  position: 'relative',
  lineHeight: 0,
};

const canvasStyle = {
  display: 'block',
  width: '100%',
  borderRadius: 2,
  background: '#040609',
  border: '1px solid #0e1d2b',
  boxShadow: 'inset 0 0 30px rgba(0,0,0,0.8)',
};
