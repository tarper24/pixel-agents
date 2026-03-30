const RECONNECT_DELAY_MS = 3000;

export type ConnectionState = 'connected' | 'reconnecting' | 'disconnected';

type StateCallback = (state: ConnectionState) => void;
let stateCallback: StateCallback | null = null;

export function onConnectionStateChange(cb: StateCallback): void {
  stateCallback = cb;
}

export function connectWebSocket(): void {
  connect();
}

function connect(): void {
  const url = `ws://${window.location.host}/ws`;
  const ws = new WebSocket(url);

  ws.addEventListener('open', () => {
    stateCallback?.('connected');
  });

  ws.addEventListener('message', (event: MessageEvent<string>) => {
    const data: unknown = JSON.parse(event.data);
    window.dispatchEvent(new MessageEvent('message', { data }));
  });

  ws.addEventListener('close', () => {
    stateCallback?.('reconnecting');
    setTimeout(connect, RECONNECT_DELAY_MS);
  });

  ws.addEventListener('error', () => {
    ws.close();
  });
}
