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

// ── Additional tests ──────────────────────────────────────────────────────────

test('non-existent file rejects the promise', async () => {
  await assert.rejects(() => readChunk('/tmp/__no_such_file_pixel_agents__.jsonl', 0, ''), {
    code: 'ENOENT',
  });
});

test('empty file returns no lines and empty lineBuffer', async () => {
  const path = join(tmpdir(), `fileReader-test-empty-${Date.now()}.txt`);
  writeFileSync(path, '');
  const result = await readChunk(path, 0, '');
  assert.deepEqual(result.lines, []);
  assert.equal(result.lineBuffer, '');
  assert.equal(result.newOffset, 0);
  unlinkSync(path);
});

test('priorLineBuffer is prepended to new content', async () => {
  const path = join(tmpdir(), `fileReader-test-buf-${Date.now()}.txt`);
  // The file contains the second half of a line, then a complete line
  writeFileSync(path, 'omplete\nline2\n');
  // lineBuffer holds the partial first half
  const result = await readChunk(path, 0, 'inc');
  assert.deepEqual(result.lines, ['incomplete', 'line2']);
  assert.equal(result.lineBuffer, '');
  unlinkSync(path);
});

test('offset beyond file size returns no lines', async () => {
  const path = join(tmpdir(), `fileReader-test-offset-${Date.now()}.txt`);
  writeFileSync(path, 'hello\n');
  const first = await readChunk(path, 0, '');
  // Simulate: offset is already at EOF
  const second = await readChunk(path, first.newOffset, '');
  assert.deepEqual(second.lines, []);
  assert.equal(second.lineBuffer, '');
  assert.equal(second.newOffset, first.newOffset);
  unlinkSync(path);
});

test('multi-byte UTF-8 content advances offset correctly', async () => {
  const path = join(tmpdir(), `fileReader-test-utf8-${Date.now()}.txt`);
  // "café" is 5 bytes in UTF-8 (é = 2 bytes)
  writeFileSync(path, 'café\n', 'utf8');
  const result = await readChunk(path, 0, '');
  assert.deepEqual(result.lines, ['café']);
  assert.equal(result.lineBuffer, '');
  // Verify offset equals actual byte length (5 + 1 newline = 6 bytes)
  assert.equal(result.newOffset, Buffer.byteLength('café\n', 'utf8'));

  // A second read from that offset should return nothing new
  const second = await readChunk(path, result.newOffset, '');
  assert.deepEqual(second.lines, []);
  unlinkSync(path);
});

test('file with only a newline returns one empty string line', async () => {
  const path = join(tmpdir(), `fileReader-test-newline-${Date.now()}.txt`);
  writeFileSync(path, '\n');
  const result = await readChunk(path, 0, '');
  // split('\n') on '\n' → ['', ''], pop removes trailing '' into lineBuffer
  assert.deepEqual(result.lines, ['']);
  assert.equal(result.lineBuffer, '');
  unlinkSync(path);
});
