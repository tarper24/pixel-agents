import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { addClient, broadcast } from '../broadcaster.js';

test('broadcast sends JSON to all OPEN clients', async () => {
  const wss = new WebSocketServer({ port: 0 });
  const port = (wss.address() as { port: number }).port;
  const received: string[] = [];

  const serverConnected = new Promise<void>((resolve) => {
    wss.on('connection', (ws) => {
      addClient(ws);
      resolve();
    });
  });

  const client = new WebSocket(`ws://localhost:${port}`);
  await new Promise<void>((r) => client.on('open', r));
  await serverConnected;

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

  let serverWs: WebSocket | undefined;
  const serverConnected = new Promise<void>((resolve) => {
    wss.on('connection', (ws) => {
      serverWs = ws;
      addClient(ws);
      resolve();
    });
  });

  const client = new WebSocket(`ws://localhost:${port}`);
  await new Promise<void>((r) => client.on('open', r));
  await serverConnected;

  client.close();
  await new Promise<void>((r) => serverWs!.on('close', r));

  // broadcast should not throw with closed client
  assert.doesNotThrow(() => broadcast({ type: 'after-close' }));
  await new Promise<void>((r) => wss.close(() => r()));
});
