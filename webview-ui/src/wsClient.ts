const RECONNECT_DELAY_MS = 3000;

export function connectWebSocket(): void {
  connect();
}

function connect(): void {
  const url = `ws://${window.location.host}/ws`;
  const ws = new WebSocket(url);

  ws.addEventListener('message', (event: MessageEvent<string>) => {
    const data: unknown = JSON.parse(event.data);
    window.dispatchEvent(new MessageEvent('message', { data }));
  });

  ws.addEventListener('close', () => {
    setTimeout(connect, RECONNECT_DELAY_MS);
  });

  ws.addEventListener('error', () => {
    ws.close();
  });
}
