/**
 * TranscriptTimeline.jsx — Terminal-style scrolling log.
 *
 * Each line looks like a structured log entry with timestamp prefix.
 * Interrupted turns show a hot-pink CUT marker.
 */

import { useEffect, useRef } from 'react';

function formatTime(ts) {
  return new Date(ts).toLocaleTimeString('en-US', {
    hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function LogEntry({ entry, idx }) {
  const isUser  = entry.role === 'user' || (!entry.role && entry.sessionId);
  const isInter = entry.interrupted || entry.text?.includes('[interrupted]');
  const text    = entry.text?.replace('[interrupted]', '').trim() ?? '';

  const roleColor  = isUser ? '#4cc9f0' : '#00e5b4';
  const roleLabel  = isUser ? 'USR' : 'AST';
  const lineNum    = String(idx + 1).padStart(3, '0');

  return (
    <div style={{
      display: 'flex',
      gap: 0,
      padding: '4px 0',
      borderBottom: '1px solid #0b141d',
      animation: `fadeIn 0.2s ease-out`,
    }}>
      {/* Line number */}
      <span style={{
        fontFamily: 'Space Mono',
        fontSize: 10,
        color: '#1a3040',
        minWidth: 30,
        paddingRight: 8,
        userSelect: 'none',
        paddingTop: 1,
      }}>
        {lineNum}
      </span>

      {/* Timestamp */}
      {entry.ts && (
        <span style={{
          fontFamily: 'Space Mono',
          fontSize: 10,
          color: '#1e4258',
          minWidth: 72,
          paddingRight: 10,
          paddingTop: 1,
          flexShrink: 0,
        }}>
          {formatTime(entry.ts)}
        </span>
      )}

      {/* Role badge */}
      <span style={{
        fontFamily: 'Space Mono',
        fontSize: 9,
        letterSpacing: '0.1em',
        color: roleColor,
        minWidth: 28,
        paddingRight: 10,
        paddingTop: 2,
        flexShrink: 0,
        opacity: 0.8,
      }}>
        {roleLabel}
      </span>

      {/* Content */}
      <span style={{
        fontFamily: 'Barlow Condensed',
        fontSize: 14,
        fontWeight: 400,
        color: isInter ? '#8a9faa' : '#b8cfe0',
        lineHeight: '1.45',
        flex: 1,
        fontStyle: isInter ? 'italic' : 'normal',
      }}>
        {text}
        {isInter && (
          <span style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 3,
            marginLeft: 8,
            fontFamily: 'Space Mono',
            fontSize: 8,
            letterSpacing: '0.12em',
            color: '#f72585',
            background: 'rgba(247,37,133,0.1)',
            border: '1px solid rgba(247,37,133,0.3)',
            padding: '1px 5px',
            borderRadius: 2,
            fontStyle: 'normal',
            verticalAlign: 'middle',
          }}>
            CUT
          </span>
        )}
      </span>
    </div>
  );
}

export function TranscriptTimeline({ entries = [] }) {
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length]);

  return (
    <div style={container}>
      <style>{`
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
      `}</style>

      {entries.length === 0 ? (
        <div style={empty}>
          <div style={emptyLine}>
            <span style={{ color: '#1a3040', fontFamily: 'Space Mono', fontSize: 10 }}>{'>'}</span>
            <span style={{ color: '#1e4258', fontFamily: 'Space Mono', fontSize: 10, letterSpacing: '0.1em' }}>
              AWAITING SIGNAL<BlinkCursor />
            </span>
          </div>
          <div style={{ fontFamily: 'Barlow Condensed', fontSize: 13, color: '#1a3040', marginTop: 8 }}>
            Start a session and begin speaking to see transcript here.
          </div>
        </div>
      ) : (
        entries.map((entry, i) => (
          <LogEntry key={`${entry.ts ?? i}-${i}`} entry={entry} idx={i} />
        ))
      )}
      <div ref={bottomRef} />
    </div>
  );
}

function BlinkCursor() {
  return (
    <>
      <style>{`@keyframes blink { 0%,100%{opacity:1} 50%{opacity:0} }`}</style>
      <span style={{ animation: 'blink 1.1s step-end infinite', marginLeft: 2 }}>_</span>
    </>
  );
}

const container = {
  flex: 1,
  overflowY: 'auto',
  fontVariantNumeric: 'tabular-nums',
};

const empty = {
  padding: '20px 0',
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
};

const emptyLine = {
  display: 'flex',
  gap: 8,
  alignItems: 'center',
};
