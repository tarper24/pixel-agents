import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import express from 'express';
import { WebSocketServer } from 'ws';
import { addClient } from './broadcaster.js';
import { startWatching, stopWatching, getSnapshot } from './sessionWatcher.js';

const PORT = Number(process.env.PORT ?? 3131);
const DIST = join(import.meta.dirname, '..', 'dist', 'webview');

const app = express();

// Serve webview build
app.use(express.static(DIST));
app.get('/{*path}', (_req, res) => res.sendFile(join(DIST, 'index.html')));

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  addClient(ws);

  // Load package.json for version
  let extensionVersion = '0.0.0';
  try {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'),
    ) as { version: string };
    extensionVersion = pkg.version;
  } catch {
    // Use default version if package.json is unreadable
  }

  // Send initial settings
  ws.send(JSON.stringify({ type: 'settingsLoaded', soundEnabled: false, extensionVersion }));

  // Send layout if available — fall back to bundled default
  let layout: unknown = null;
  try {
    layout = JSON.parse(readFileSync(join(homedir(), '.pixel-agents', 'layout.json'), 'utf8'));
  } catch {
    try {
      const assetIndex = JSON.parse(
        readFileSync(join(DIST, 'assets', 'asset-index.json'), 'utf8'),
      ) as { defaultLayout?: string };
      if (assetIndex.defaultLayout) {
        layout = JSON.parse(readFileSync(join(DIST, 'assets', assetIndex.defaultLayout), 'utf8'));
      }
    } catch {
      // leave as null — webview will generate a basic office
    }
  }
  ws.send(JSON.stringify({ type: 'layoutLoaded', layout }));

  // Send current agent snapshot to the newly connected client
  const { agents, agentMeta } = getSnapshot();
  if (agents.size > 0) {
    const agentList = [...agents.values()].map((a) => {
      const meta = agentMeta.get(a.id);
      return { id: a.id, label: meta?.label ?? '', folderName: meta?.folderName ?? '' };
    });
    ws.send(JSON.stringify({ type: 'existingAgents', agents: agentList }));
  }

  // Ignore inbound messages — web server is read-only
  ws.on('message', () => {});
});

startWatching();

server.listen(PORT, () => {
  console.log(`Pixel Agents web server running at http://localhost:${PORT}`);
});

process.on('SIGINT', () => {
  stopWatching();
  wss.clients.forEach((ws) => ws.terminate());
  wss.close();
  server.close();
  process.exit(0);
});
