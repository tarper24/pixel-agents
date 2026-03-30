import type { ConnectionState } from '../wsClient.js';

interface ConnectionStatusProps {
  state: ConnectionState;
}

const DOT_COLORS: Record<ConnectionState, string> = {
  connected: '#50fa7b',
  reconnecting: '#ffb86c',
  disconnected: '#ff5555',
};

const LABELS: Record<ConnectionState, string> = {
  connected: 'Live',
  reconnecting: 'Reconnecting\u2026',
  disconnected: 'Disconnected',
};

export function ConnectionStatus({ state }: ConnectionStatusProps) {
  return (
    <div
      style={{
        position: 'fixed',
        top: 12,
        right: 60,
        zIndex: 'var(--pixel-controls-z)' as unknown as number,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        background: 'var(--pixel-bg)',
        border: '2px solid var(--pixel-border)',
        borderRadius: 0,
        padding: '5px 10px',
        boxShadow: '2px 2px 0px #0a0a14',
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          width: 10,
          height: 10,
          background: DOT_COLORS[state],
          flexShrink: 0,
        }}
      />
      <span
        style={{
          fontSize: 13,
          color: 'var(--pixel-text)',
          fontFamily: 'inherit',
          lineHeight: 1,
        }}
      >
        {LABELS[state]}
      </span>
    </div>
  );
}
