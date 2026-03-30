import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.tsx';
import { isBrowserRuntime } from './runtime';

async function main() {
  if (isBrowserRuntime) {
    if (import.meta.env.VITE_WEB_SERVER_MODE === 'true') {
      const { initAssetsOnly } = await import('./browserMock.js');
      const { connectWebSocket } = await import('./wsClient.js');
      await initAssetsOnly();
      connectWebSocket();
    } else {
      // existing demo path — keep unchanged
      const { initBrowserMock } = await import('./browserMock.js');
      await initBrowserMock();
    }
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

main().catch(console.error);
