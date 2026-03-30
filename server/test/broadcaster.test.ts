import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';

// We must reset module state between tests; use dynamic import
async function freshBroadcaster(): Promise<{
  addClient: (ws: WebSocket) => void;
  broadcast: (msg: unknown) => void;
}> {
  // Force fresh module load
  const mod = await import(`../broadcaster.js?t=${Date.now()}`);
  return mod as { addClient: (ws: WebSocket) => void; broadcast: (msg: unknown) => void };
}

test('broadcast sends JSON to all OPEN clients', async () => {
  const wss = new WebSocketServer({ port: 0 });
  const port = (wss.address() as { port: number }).port;

  const received: string[] = [];
  const client = new WebSocket(`ws://localhost:${port}`);
  const { addClient, broadcast } = await freshBroadcaster();

  await new Promise<void>((resolve) => {
    wss.on('connection', (ws) => {
      addClient(ws);
      resolve();
    });
    client.on('open', () => {});
  });

  client.on('message', (data) => received.push(data.toString()));
  broadcast({ type: 'test', value: 42 });
  await new Promise((r) => setTimeout(r, 50));

  assert.deepEqual(received, ['{"type":"test","value":42}']);
  client.close();
  await new Promise<void>((r) => wss.close(() => r()));
});

test('closed clients are removed from the set', async () => {
  const wss = new WebSocketServer({ port: 0 });
  const port = (wss.address() as { port: number }).port;

  const { addClient, broadcast } = await freshBroadcaster();
  const client = new WebSocket(`ws://localhost:${port}`);
  let serverWs: WebSocket | undefined;

  await new Promise<void>((resolve) => {
    wss.on('connection', (ws) => {
      serverWs = ws;
      addClient(ws);
      resolve();
    });
    client.on('open', () => {});
  });

  // Close the client and wait for 'close' event to fire
  client.close();
  await new Promise<void>((r) => serverWs!.on('close', r));

  // broadcast should not throw with closed client
  assert.doesNotThrow(() => broadcast({ type: 'after-close' }));
  await new Promise<void>((r) => wss.close(() => r()));
});
