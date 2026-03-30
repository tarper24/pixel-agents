import path from 'path';

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: path.join(__dirname, 'tests-web'),
  timeout: 30_000,
  reporter: [
    ['list'],
    [
      'html',
      {
        outputFolder: path.join(__dirname, '../playwright-report/e2e-web'),
        open: 'never',
      },
    ],
  ],
  outputDir: path.join(__dirname, '../test-results/e2e-web'),
  use: {
    baseURL: 'http://localhost:3132',
    headless: true,
  },
  webServer: {
    command: `npm --prefix webview-ui install --no-save @rolldown/binding-darwin-arm64 2>/dev/null; PORT=3132 npm run build:webview:web && PORT=3132 node --import tsx/esm ${path.join(__dirname, '../server/index.ts')}`,
    cwd: path.join(__dirname, '..'),
    port: 3132,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
