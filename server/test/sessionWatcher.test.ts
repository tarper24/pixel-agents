import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectDisplayName } from '../sessionWatcher.js';

test('strips macOS home prefix', () => {
  assert.equal(
    projectDisplayName('-Users-perman-Devloper-pixel-agents', 'perman'),
    'Devloper-pixel-agents',
  );
});

test('strips Linux home prefix', () => {
  assert.equal(projectDisplayName('-home-alice-projects-myapp', 'alice'), 'projects-myapp');
});

test('fallback: returns hash without leading dash', () => {
  assert.equal(projectDisplayName('-unknown-path', 'nobody'), 'unknown-path');
});

test('no leading dash: returns as-is', () => {
  assert.equal(projectDisplayName('nohome-path', 'perman'), 'nohome-path');
});
