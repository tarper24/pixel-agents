import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readChunk } from '../fileReader.js';

test('reads complete lines from a file', async () => {
  const path = join(tmpdir(), `fileReader-test-${Date.now()}.txt`);
  writeFileSync(path, 'line1\nline2\nline3\n');
  const result = await readChunk(path, 0, '');
  assert.deepEqual(result.lines, ['line1', 'line2', 'line3']);
  assert.equal(result.lineBuffer, '');
  unlinkSync(path);
});

test('carries partial line in lineBuffer', async () => {
  const path = join(tmpdir(), `fileReader-test-${Date.now()}.txt`);
  writeFileSync(path, 'line1\npartial');
  const result = await readChunk(path, 0, '');
  assert.deepEqual(result.lines, ['line1']);
  assert.equal(result.lineBuffer, 'partial');
  unlinkSync(path);
});

test('reads from offset, carries prior lineBuffer', async () => {
  const path = join(tmpdir(), `fileReader-test-${Date.now()}.txt`);
  writeFileSync(path, 'line1\nline2\n');
  // Simulate partial first read: read only "line1\n"
  const first = await readChunk(path, 0, '');
  assert.deepEqual(first.lines, ['line1', 'line2']);
  // Write more
  const { appendFileSync } = await import('node:fs');
  appendFileSync(path, 'line3\n');
  const second = await readChunk(path, first.newOffset, first.lineBuffer);
  assert.deepEqual(second.lines, ['line3']);
  unlinkSync(path);
});
