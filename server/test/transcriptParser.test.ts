import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatSubagentRole,
  formatToolStatus,
  processTranscriptLine,
} from '../transcriptParser.js';
import type { ServerAgentState } from '../types.js';
import { makeAgentState } from '../types.js';

// ── formatSubagentRole ────────────────────────────────────────────────────────

test('strips namespace prefix and eng-team- prefix, title-cases', () => {
  assert.equal(formatSubagentRole('eng-team-backend-engineer'), 'Backend Engineer');
  assert.equal(formatSubagentRole('eng-team-frontend-engineer'), 'Frontend Engineer');
  assert.equal(formatSubagentRole('pr-review-toolkit:code-reviewer'), 'Code Reviewer');
  assert.equal(formatSubagentRole('superpowers:code-reviewer'), 'Code Reviewer');
});

test('handles plain type with no namespace and no eng-team prefix', () => {
  assert.equal(formatSubagentRole('general-purpose'), 'General Purpose');
});

test('handles single-word type', () => {
  assert.equal(formatSubagentRole('eng-team-architect'), 'Architect');
});

// ── formatToolStatus ──────────────────────────────────────────────────────────

test('formatToolStatus: Read uses basename', () => {
  assert.equal(formatToolStatus('Read', { file_path: '/a/b/foo.ts' }), 'Reading foo.ts');
});

test('formatToolStatus: Edit uses basename', () => {
  assert.equal(formatToolStatus('Edit', { file_path: '/a/b/bar.ts' }), 'Editing bar.ts');
});

test('formatToolStatus: Write uses basename', () => {
  assert.equal(formatToolStatus('Write', { file_path: '/some/baz.json' }), 'Writing baz.json');
});

test('formatToolStatus: Bash truncates long commands with ellipsis', () => {
  const longCmd = 'a'.repeat(100);
  const result = formatToolStatus('Bash', { command: longCmd });
  assert.ok(result.startsWith('Running: '));
  assert.ok(result.endsWith('\u2026'));
  assert.ok(result.length < longCmd.length + 20);
});

test('formatToolStatus: Bash short command is not truncated', () => {
  assert.equal(formatToolStatus('Bash', { command: 'ls -la' }), 'Running: ls -la');
});

test('formatToolStatus: Bash with missing command falls back to empty', () => {
  assert.equal(formatToolStatus('Bash', {}), 'Running: ');
});

test('formatToolStatus: Glob, Grep, WebFetch, WebSearch', () => {
  assert.equal(formatToolStatus('Glob', {}), 'Searching files');
  assert.equal(formatToolStatus('Grep', {}), 'Searching code');
  assert.equal(formatToolStatus('WebFetch', {}), 'Fetching web content');
  assert.equal(formatToolStatus('WebSearch', {}), 'Searching the web');
});

test('formatToolStatus: Task with subagent_type uses formatted role', () => {
  const result = formatToolStatus('Task', { subagent_type: 'eng-team-backend-engineer' });
  assert.equal(result, 'Subtask: Backend Engineer');
});

test('formatToolStatus: Task with description falls back to description', () => {
  const result = formatToolStatus('Task', { description: 'fix the bug' });
  assert.equal(result, 'Subtask: fix the bug');
});

test('formatToolStatus: Task with long description truncates', () => {
  const result = formatToolStatus('Task', { description: 'x'.repeat(60) });
  assert.ok(result.endsWith('\u2026'));
});

test('formatToolStatus: Task with no description or subagent_type', () => {
  assert.equal(formatToolStatus('Task', {}), 'Running subtask');
});

test('formatToolStatus: AskUserQuestion', () => {
  assert.equal(formatToolStatus('AskUserQuestion', {}), 'Waiting for your answer');
});

test('formatToolStatus: unknown tool', () => {
  assert.equal(formatToolStatus('CustomTool', {}), 'Using CustomTool');
});

// ── processTranscriptLine ─────────────────────────────────────────────────────

/** Capture broadcast calls during a test */
function makeBroadcastCapture() {
  const messages: unknown[] = [];
  return {
    messages,
    install(mod: { broadcast: (msg: unknown) => void }) {
      mod.broadcast = (msg) => messages.push(msg);
    },
  };
}

/**
 * Build the minimal call context for processTranscriptLine.
 * We inject a real agent but stub broadcast by monkey-patching the module.
 * Because ES modules are live bindings, we use dynamic import with cache-busting
 * — instead, we thread the broadcast mock through a shared module reference.
 *
 * Since we cannot easily mock the broadcaster module import in Node's ESM loader,
 * we test processTranscriptLine by observing side-effects on the agent state
 * (which is passed by reference) rather than intercepting broadcast calls.
 */
function makeContext(agentId = 1) {
  const agents = new Map<number, ServerAgentState>();
  const agent = makeAgentState(agentId, 'proj-hash', '/tmp/test.jsonl');
  agents.set(agentId, agent);
  const waitingTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const permissionTimers = new Map<number, ReturnType<typeof setTimeout>>();
  return { agent, agents, waitingTimers, permissionTimers };
}

function process(ctx: ReturnType<typeof makeContext>, line: string, agentId = 1) {
  processTranscriptLine(agentId, line, ctx.agents, ctx.waitingTimers, ctx.permissionTimers);
}

// ── assistant records ─────────────────────────────────────────────────────────

test('processTranscriptLine: assistant tool_use adds to activeToolIds', () => {
  const ctx = makeContext();
  process(
    ctx,
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', id: 'tu_001', name: 'Read', input: { file_path: '/a/b.ts' } },
        ],
      },
    }),
  );
  assert.ok(ctx.agent.activeToolIds.has('tu_001'));
  assert.equal(ctx.agent.activeToolNames.get('tu_001'), 'Read');
  assert.equal(ctx.agent.hadToolsInTurn, true);
});

test('processTranscriptLine: flat content array (no message wrapper) also works', () => {
  const ctx = makeContext();
  process(
    ctx,
    JSON.stringify({
      type: 'assistant',
      content: [{ type: 'tool_use', id: 'tu_002', name: 'Write', input: { file_path: '/x.ts' } }],
    }),
  );
  assert.ok(ctx.agent.activeToolIds.has('tu_002'));
});

test('processTranscriptLine: assistant with text content starts waiting timer', (t) => {
  const ctx = makeContext();
  process(
    ctx,
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'Hello!' }] },
    }),
  );
  // A waiting timer should have been scheduled (hadToolsInTurn is false)
  assert.equal(ctx.waitingTimers.size, 1);
  // Clean up timer to avoid leaking
  for (const [, timer] of ctx.waitingTimers) clearTimeout(timer);
});

test('processTranscriptLine: assistant text does NOT start waiting timer when hadToolsInTurn', () => {
  const ctx = makeContext();
  ctx.agent.hadToolsInTurn = true;
  process(
    ctx,
    JSON.stringify({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'Hello!' }] },
    }),
  );
  assert.equal(ctx.waitingTimers.size, 0);
});

test('processTranscriptLine: assistant string content starts waiting timer', () => {
  const ctx = makeContext();
  process(ctx, JSON.stringify({ type: 'assistant', content: 'Plain text response' }));
  assert.equal(ctx.waitingTimers.size, 1);
  for (const [, timer] of ctx.waitingTimers) clearTimeout(timer);
});

// ── user tool_result records ──────────────────────────────────────────────────

test('processTranscriptLine: user tool_result removes tool from activeToolIds', (t) => {
  const ctx = makeContext();
  ctx.agent.activeToolIds.add('tu_001');
  ctx.agent.activeToolNames.set('tu_001', 'Read');
  ctx.agent.activeToolStatuses.set('tu_001', 'Reading foo.ts');

  process(
    ctx,
    JSON.stringify({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'tu_001' }],
      },
    }),
  );

  assert.ok(!ctx.agent.activeToolIds.has('tu_001'), 'tool should be removed synchronously');
  assert.ok(!ctx.agent.activeToolNames.has('tu_001'));
});

test('processTranscriptLine: user tool_result clears hadToolsInTurn when all tools done', () => {
  const ctx = makeContext();
  ctx.agent.activeToolIds.add('tu_001');
  ctx.agent.activeToolNames.set('tu_001', 'Read');
  ctx.agent.activeToolStatuses.set('tu_001', 'Reading foo.ts');
  ctx.agent.hadToolsInTurn = true;

  process(
    ctx,
    JSON.stringify({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'tu_001' }],
      },
    }),
  );

  assert.equal(ctx.agent.hadToolsInTurn, false);
});

test('processTranscriptLine: user tool_result does NOT clear hadToolsInTurn if other tools remain', () => {
  const ctx = makeContext();
  ctx.agent.activeToolIds.add('tu_001');
  ctx.agent.activeToolIds.add('tu_002');
  ctx.agent.activeToolNames.set('tu_001', 'Read');
  ctx.agent.activeToolNames.set('tu_002', 'Bash');
  ctx.agent.hadToolsInTurn = true;

  process(
    ctx,
    JSON.stringify({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 'tu_001' }],
      },
    }),
  );

  assert.equal(ctx.agent.hadToolsInTurn, true, 'tu_002 still in flight');
});

// ── user text prompt (new turn) ───────────────────────────────────────────────

test('processTranscriptLine: new user text prompt clears tool state', () => {
  const ctx = makeContext();
  ctx.agent.activeToolIds.add('tu_001');
  ctx.agent.activeToolNames.set('tu_001', 'Read');
  ctx.agent.hadToolsInTurn = true;
  ctx.agent.isWaiting = true;

  process(ctx, JSON.stringify({ type: 'user', content: 'Hello, start a new task' }));

  assert.equal(ctx.agent.activeToolIds.size, 0);
  assert.equal(ctx.agent.hadToolsInTurn, false);
});

// ── turn_duration (definitive idle) ──────────────────────────────────────────

test('processTranscriptLine: turn_duration marks agent as waiting', () => {
  const ctx = makeContext();
  ctx.agent.hadToolsInTurn = true;

  process(ctx, JSON.stringify({ type: 'system', subtype: 'turn_duration', duration: 1234 }));

  assert.equal(ctx.agent.isWaiting, true);
  assert.equal(ctx.agent.hadToolsInTurn, false);
  assert.equal(ctx.agent.permissionSent, false);
});

test('processTranscriptLine: turn_duration cancels any pending waiting timer', () => {
  const ctx = makeContext();
  // Plant a fake timer
  const fakeTimer = setTimeout(() => {}, 999_999);
  ctx.waitingTimers.set(1, fakeTimer);

  process(ctx, JSON.stringify({ type: 'system', subtype: 'turn_duration', duration: 1 }));

  assert.equal(ctx.waitingTimers.size, 0);
  clearTimeout(fakeTimer);
});

// ── malformed input ───────────────────────────────────────────────────────────

test('processTranscriptLine: ignores completely invalid JSON without throwing', () => {
  const ctx = makeContext();
  assert.doesNotThrow(() => process(ctx, 'not json at all {{{'));
});

test('processTranscriptLine: ignores empty line without throwing', () => {
  const ctx = makeContext();
  assert.doesNotThrow(() => process(ctx, ''));
});

test('processTranscriptLine: no-op when agentId does not exist in map', () => {
  const ctx = makeContext(1);
  // Process for agent 999, which was never added
  assert.doesNotThrow(() =>
    processTranscriptLine(
      999,
      JSON.stringify({ type: 'system', subtype: 'turn_duration' }),
      ctx.agents,
      ctx.waitingTimers,
      ctx.permissionTimers,
    ),
  );
});

// ── async background agent detection ─────────────────────────────────────────

test('processTranscriptLine: async agent result keeps Task tool in backgroundAgentToolIds', () => {
  const ctx = makeContext();
  ctx.agent.activeToolIds.add('tu_task');
  ctx.agent.activeToolNames.set('tu_task', 'Task');
  ctx.agent.activeToolStatuses.set('tu_task', 'Subtask: something');

  const asyncResult = {
    type: 'user',
    message: {
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tu_task',
          content: [
            { type: 'text', text: 'Async agent launched successfully. Session ID: abc-123' },
          ],
        },
      ],
    },
  };

  process(ctx, JSON.stringify(asyncResult));

  // Tool should NOT be removed — it's a background agent
  assert.ok(ctx.agent.activeToolIds.has('tu_task'), 'background task tool stays active');
  assert.ok(ctx.agent.backgroundAgentToolIds.has('tu_task'));
});

// ── linesProcessed counter ────────────────────────────────────────────────────

test('processTranscriptLine: increments linesProcessed for every non-empty call', () => {
  const ctx = makeContext();
  process(ctx, JSON.stringify({ type: 'system', subtype: 'turn_duration' }));
  process(ctx, JSON.stringify({ type: 'system', subtype: 'turn_duration' }));
  assert.equal(ctx.agent.linesProcessed, 2);
});
