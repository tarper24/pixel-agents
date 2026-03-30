import { expect, test } from '@playwright/test';

// Augment the browser Window type for the message capture global
declare global {
  interface Window {
    __messages: Array<Record<string, unknown>>;
  }
}

/** Injects a window.message listener before the page loads. */
async function injectMessageCapture(page: import('@playwright/test').Page): Promise<void> {
  await page.addInitScript(() => {
    window.__messages = [];
    window.addEventListener('message', (e: MessageEvent<unknown>) => {
      if (e.data && typeof e.data === 'object') {
        window.__messages.push(e.data as Record<string, unknown>);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Test 1: Canvas is visible
// ---------------------------------------------------------------------------
test('canvas element is present and visible', async ({ page }) => {
  await page.goto('/');
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible({ timeout: 10_000 });
});

// ---------------------------------------------------------------------------
// Test 2: WebSocket delivers settingsLoaded with soundEnabled: false
// ---------------------------------------------------------------------------
test('WebSocket delivers settingsLoaded message with soundEnabled false', async ({ page }) => {
  await injectMessageCapture(page);
  await page.goto('/');

  await page.waitForFunction(() => window.__messages.some((m) => m['type'] === 'settingsLoaded'), {
    timeout: 5_000,
  });

  const msg = await page.evaluate(() =>
    window.__messages.find((m) => m['type'] === 'settingsLoaded'),
  );

  expect(msg).toBeDefined();
  expect(msg!['soundEnabled']).toBe(false);
});

// ---------------------------------------------------------------------------
// Test 3: "+ Agent" button is NOT present (isBrowserRuntime guard)
// ---------------------------------------------------------------------------
test('+ Agent button is absent in browser runtime mode', async ({ page }) => {
  await page.goto('/');
  // Wait for the toolbar to render — the canvas being visible is enough
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 10_000 });

  // Neither exact text "+ Agent" nor a button containing just "Agent" should exist
  const agentButton = page.getByRole('button', { name: /^\+?\s*Agent$/i });
  await expect(agentButton).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Test 4: No critical JS errors in console during load
// ---------------------------------------------------------------------------
test('no critical JavaScript errors on load', async ({ page }) => {
  const errors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    errors.push(err.message);
  });

  await page.goto('/');
  // Allow time for async initialisation to complete
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 10_000 });

  const criticalPatterns = [
    /TypeError/i,
    /ReferenceError/i,
    /SyntaxError/i,
    /Cannot read/i,
    /is not defined/i,
  ];

  const criticalErrors = errors.filter((msg) =>
    criticalPatterns.some((pattern) => pattern.test(msg)),
  );

  expect(criticalErrors, `Critical JS errors on load:\n${criticalErrors.join('\n')}`).toHaveLength(
    0,
  );
});

// ---------------------------------------------------------------------------
// Test 5: layoutLoaded message is received (layout value may be null)
// ---------------------------------------------------------------------------
test('WebSocket delivers layoutLoaded message', async ({ page }) => {
  await injectMessageCapture(page);
  await page.goto('/');

  await page.waitForFunction(() => window.__messages.some((m) => m['type'] === 'layoutLoaded'), {
    timeout: 5_000,
  });

  const msg = await page.evaluate(() =>
    window.__messages.find((m) => m['type'] === 'layoutLoaded'),
  );

  expect(msg).toBeDefined();
  // layout can be null when ~/.pixel-agents/layout.json does not exist — that is valid
  expect(Object.prototype.hasOwnProperty.call(msg, 'layout')).toBe(true);
});
