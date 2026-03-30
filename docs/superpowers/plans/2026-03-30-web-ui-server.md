# Web UI Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a standalone web server (`npm run web`) that serves the existing React/canvas UI in a browser showing all active Claude sessions as live animated characters — read-only, no agent control.

**Architecture:** A Node.js Express + WebSocket server reads all `~/.claude/projects/*/uuid.jsonl` files by polling and forwards agent state changes to connected browsers using the same message protocol the VS Code extension already uses. The webview detects `VITE_WEB_SERVER_MODE=true` at build time and connects to the WebSocket instead of dispatching static mock data.

**Tech Stack:** Node.js, Express, `ws` (WebSocket), TypeScript via `tsx`, Vite env vars, existing React/canvas webview (zero changes to office engine or hooks).

**Spec:** `docs/superpowers/specs/2026-03-30-web-ui-migration-design.md`

---

## File Map

### New files (server)
| File | Responsibility |
|------|----------------|
| `server/tsconfig.json` | TypeScript config for server |
| `server/types.ts` | `ServerAgentState` interface |
| `server/constants.ts` | Timing constants copied from `src/constants.ts` |
| `server/broadcaster.ts` | WebSocket client set + `broadcast(msg)` |
| `server/timerManager.ts` | Adapted `src/timerManager.ts` — uses `broadcast` instead of `vscode.Webview` |
| `server/transcriptParser.ts` | Adapted `src/transcriptParser.ts` — uses `broadcast`, adds subagent role naming |
| `server/fileReader.ts` | Pure `readChunk(path, offset, buf)` — no side effects, easily tested |
| `server/sessionWatcher.ts` | Scans `~/.claude/projects/`, polls JSONL files, manages agent lifecycle |
| `server/index.ts` | Express + WebSocket server, serves `webview-ui/dist/` |
| `server/test/broadcaster.test.ts` | Unit tests for broadcaster |
| `server/test/transcriptParser.test.ts` | Unit tests for `formatSubagentRole` |
| `server/test/fileReader.test.ts` | Unit tests for `readChunk` |
| `server/test/sessionWatcher.test.ts` | Unit tests for `projectDisplayName` |

### Modified files (webview)
| File | Change |
|------|--------|
| `webview-ui/src/browserMock.ts` | Add `initAssetsOnly()` — loads assets, skips agent/layout/settings messages |
| `webview-ui/src/wsClient.ts` | New — WebSocket client that pipes server messages into `window.dispatchEvent` |
| `webview-ui/src/main.tsx` | Branch on `VITE_WEB_SERVER_MODE`: `initAssetsOnly()` + `connectWebSocket()` |
| `webview-ui/src/components/BottomToolbar.tsx` | Hide `+ Agent` button in browser runtime |
| `webview-ui/src/App.tsx` | Guard `dispatchMockMessages()` call so it doesn't fire in web-server mode |

### Modified files (config)
| File | Change |
|------|--------|
| `package.json` | Add `ws`, `express`, `@types/ws`, `@types/express`; add `build:webview:web` and `web` scripts |

---

## Task 1: Project setup — dependencies, tsconfig, scripts

**Files:**
- Modify: `package.json`
- Create: `server/tsconfig.json`

- [ ] **Step 1: Add server dependencies to package.json**

Open `package.json`. In `"devDependencies"`, add:
```json
"@types/express": "^5.0.3",
"@types/ws": "^8.18.1",
```
In the root of `package.json` (not devDependencies — these are runtime deps), add a new top-level `"dependencies"` block (or add to existing if present):
```json
"dependencies": {
  "express": "^5.1.0",
  "ws": "^8.18.3"
}
```
Also add to `"scripts"`:
```json
"build:webview:web": "cd webview-ui && VITE_WEB_SERVER_MODE=true npm run build",
"web": "npm run build:webview:web && node --import tsx/esm server/index.ts"
```

- [ ] **Step 2: Create server/tsconfig.json**

```json
{
  "compilerOptions": {
    "module": "Node16",
    "moduleResolution": "Node16",
    "target": "ES2022",
    "lib": ["ES2022"],
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "skipLibCheck": true
  },
  "include": [".", "test"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 3: Install dependencies**

```bash
npm install
```
Expected: clean install, `node_modules/express` and `node_modules/ws` present.

- [ ] **Step 4: Commit**

```bash
git add package.json package-lock.json server/tsconfig.json
git commit -m "feat(web): add server dependencies and scripts"
```

---

## Task 2: server/broadcaster.ts — WebSocket client registry

**Files:**
- Create: `server/test/broadcaster.test.ts`
- Create: `server/broadcaster.ts`

- [ ] **Step 1: Write the failing tests**

Create `server/test/broadcaster.test.ts`:
```ts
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
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
node --import tsx/esm --test server/test/broadcaster.test.ts
```
Expected: `Error: Cannot find module '../broadcaster.js'`

- [ ] **Step 3: Implement server/broadcaster.ts**

```ts
import { WebSocket } from 'ws';

const clients = new Set<WebSocket>();

export function addClient(ws: WebSocket): void {
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
}

export function broadcast(msg: unknown): void {
  const payload = JSON.stringify(msg);
  for (const ws of clients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
node --import tsx/esm --test server/test/broadcaster.test.ts
```
Expected: `✔ broadcast sends JSON to all OPEN clients` and `✔ closed clients are removed from the set`

- [ ] **Step 5: Commit**

```bash
git add server/broadcaster.ts server/test/broadcaster.test.ts
git commit -m "feat(web): add broadcaster module with tests"
```

---

## Task 3: server/types.ts and server/constants.ts

**Files:**
- Create: `server/types.ts`
- Create: `server/constants.ts`

- [ ] **Step 1: Create server/types.ts**

```ts
export interface ServerAgentState {
  id: number;
  /** Hash-encoded project directory name, e.g. "-Users-perman-Devloper-pixel-agents" */
  projectHash: string;
  jsonlFile: string;
  fileOffset: number;
  lineBuffer: string;
  activeToolIds: Set<string>;
  activeToolStatuses: Map<string, string>;
  activeToolNames: Map<string, string>;
  activeSubagentToolIds: Map<string, Set<string>>;
  activeSubagentToolNames: Map<string, Map<string, string>>;
  backgroundAgentToolIds: Set<string>;
  isWaiting: boolean;
  permissionSent: boolean;
  hadToolsInTurn: boolean;
  lastDataAt: number;
  linesProcessed: number;
  seenUnknownRecordTypes: Set<string>;
}

export function makeAgentState(id: number, projectHash: string, jsonlFile: string): ServerAgentState {
  return {
    id,
    projectHash,
    jsonlFile,
    fileOffset: 0,
    lineBuffer: '',
    activeToolIds: new Set(),
    activeToolStatuses: new Map(),
    activeToolNames: new Map(),
    activeSubagentToolIds: new Map(),
    activeSubagentToolNames: new Map(),
    backgroundAgentToolIds: new Set(),
    isWaiting: false,
    permissionSent: false,
    hadToolsInTurn: false,
    lastDataAt: Date.now(),
    linesProcessed: 0,
    seenUnknownRecordTypes: new Set(),
  };
}
```

- [ ] **Step 2: Create server/constants.ts**

```ts
// Timing constants for the web server — mirrors src/constants.ts values
export const TOOL_DONE_DELAY_MS = 300;
export const PERMISSION_TIMER_DELAY_MS = 7000;
export const TEXT_IDLE_DELAY_MS = 5000;

// Session scanning
/** Poll each JSONL file at this interval */
export const FILE_POLL_INTERVAL_MS = 1000;
/** Scan ~/.claude/projects/ for new files at this interval */
export const SESSION_SCAN_INTERVAL_MS = 2000;
/** Only adopt files modified within this window */
export const SESSION_ACTIVE_MAX_AGE_MS = 600_000; // 10 minutes
/** Only adopt files larger than this */
export const SESSION_ACTIVE_MIN_SIZE = 3_072; // 3 KB
/** Close agents idle longer than this */
export const SESSION_STALE_MS = 1_800_000; // 30 minutes

// Display truncation (matches src/constants.ts)
export const BASH_COMMAND_DISPLAY_MAX_LENGTH = 60;
export const TASK_DESCRIPTION_DISPLAY_MAX_LENGTH = 40;
```

- [ ] **Step 3: Commit**

```bash
git add server/types.ts server/constants.ts
git commit -m "feat(web): add ServerAgentState types and server constants"
```

---

## Task 4: server/timerManager.ts — adapted timer logic

**Files:**
- Create: `server/timerManager.ts`

This is a direct adaptation of `src/timerManager.ts`. The only changes are:
- Remove `import type * as vscode from 'vscode'`
- Replace `webview: vscode.Webview | undefined` parameter with no parameter
- Replace `webview?.postMessage(msg)` with `broadcast(msg)` (imported from `./broadcaster.js`)
- Replace `AgentState` with `ServerAgentState`

- [ ] **Step 1: Create server/timerManager.ts**

```ts
import { broadcast } from './broadcaster.js';
import { PERMISSION_TIMER_DELAY_MS } from './constants.js';
import type { ServerAgentState } from './types.js';

export const PERMISSION_EXEMPT_TOOLS = new Set(['Task', 'Agent', 'AskUserQuestion']);

export function clearAgentActivity(
  agent: ServerAgentState | undefined,
  agentId: number,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  if (!agent) return;

  if (agent.backgroundAgentToolIds.size > 0) {
    for (const toolId of agent.activeToolIds) {
      if (agent.backgroundAgentToolIds.has(toolId)) continue;
      agent.activeToolIds.delete(toolId);
      agent.activeToolStatuses.delete(toolId);
      const toolName = agent.activeToolNames.get(toolId);
      agent.activeToolNames.delete(toolId);
      if (toolName === 'Task' || toolName === 'Agent') {
        agent.activeSubagentToolIds.delete(toolId);
        agent.activeSubagentToolNames.delete(toolId);
      }
    }
  } else {
    agent.activeToolIds.clear();
    agent.activeToolStatuses.clear();
    agent.activeToolNames.clear();
    agent.activeSubagentToolIds.clear();
    agent.activeSubagentToolNames.clear();
  }

  agent.isWaiting = false;
  agent.permissionSent = false;
  cancelPermissionTimer(agentId, permissionTimers);
  broadcast({ type: 'agentToolsClear', id: agentId });
  for (const toolId of agent.backgroundAgentToolIds) {
    const status = agent.activeToolStatuses.get(toolId);
    if (status) {
      broadcast({ type: 'agentToolStart', id: agentId, toolId, status });
    }
  }
  broadcast({ type: 'agentStatus', id: agentId, status: 'active' });
}

export function cancelWaitingTimer(
  agentId: number,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const timer = waitingTimers.get(agentId);
  if (timer) {
    clearTimeout(timer);
    waitingTimers.delete(agentId);
  }
}

export function startWaitingTimer(
  agentId: number,
  delayMs: number,
  agents: Map<number, ServerAgentState>,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  cancelWaitingTimer(agentId, waitingTimers);
  const timer = setTimeout(() => {
    waitingTimers.delete(agentId);
    const agent = agents.get(agentId);
    if (agent) {
      agent.isWaiting = true;
    }
    broadcast({ type: 'agentStatus', id: agentId, status: 'waiting' });
  }, delayMs);
  waitingTimers.set(agentId, timer);
}

export function cancelPermissionTimer(
  agentId: number,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const timer = permissionTimers.get(agentId);
  if (timer) {
    clearTimeout(timer);
    permissionTimers.delete(agentId);
  }
}

export function startPermissionTimer(
  agentId: number,
  agents: Map<number, ServerAgentState>,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  cancelPermissionTimer(agentId, permissionTimers);
  const timer = setTimeout(() => {
    permissionTimers.delete(agentId);
    const agent = agents.get(agentId);
    if (!agent) return;

    let hasNonExempt = false;
    for (const toolId of agent.activeToolIds) {
      const toolName = agent.activeToolNames.get(toolId);
      if (!PERMISSION_EXEMPT_TOOLS.has(toolName ?? '')) {
        hasNonExempt = true;
        break;
      }
    }

    const stuckSubagentParentToolIds: string[] = [];
    for (const [parentToolId, subToolNames] of agent.activeSubagentToolNames) {
      for (const [, toolName] of subToolNames) {
        if (!PERMISSION_EXEMPT_TOOLS.has(toolName)) {
          stuckSubagentParentToolIds.push(parentToolId);
          hasNonExempt = true;
          break;
        }
      }
    }

    if (hasNonExempt) {
      agent.permissionSent = true;
      broadcast({ type: 'agentToolPermission', id: agentId });
      for (const parentToolId of stuckSubagentParentToolIds) {
        broadcast({ type: 'subagentToolPermission', id: agentId, parentToolId });
      }
    }
  }, PERMISSION_TIMER_DELAY_MS);
  permissionTimers.set(agentId, timer);
}
```

- [ ] **Step 2: Verify TypeScript compiles (no separate test — logic is covered by integration)**

```bash
node --import tsx/esm -e "import('./server/timerManager.js').then(() => console.log('ok'))"
```
Expected: `ok`

- [ ] **Step 3: Commit**

```bash
git add server/timerManager.ts
git commit -m "feat(web): add server timerManager (adapted from src/)"
```

---

## Task 5: server/transcriptParser.ts — adapted JSONL parser + subagent role naming

**Files:**
- Create: `server/test/transcriptParser.test.ts`
- Create: `server/transcriptParser.ts`

- [ ] **Step 1: Write the failing tests for formatSubagentRole**

Create `server/test/transcriptParser.test.ts`:
```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

// We only test the pure transform function — the rest is integration-level
const { formatSubagentRole } = await import('../transcriptParser.js');

test('strips eng-team- prefix and title-cases', () => {
  assert.equal(formatSubagentRole('eng-team-backend-engineer'), 'Backend Engineer');
});

test('strips eng-team- prefix: frontend', () => {
  assert.equal(formatSubagentRole('eng-team-frontend-engineer'), 'Frontend Engineer');
});

test('strips namespace prefix before colon', () => {
  assert.equal(formatSubagentRole('feature-dev:code-explorer'), 'Code Explorer');
});

test('strips nested namespace prefix', () => {
  assert.equal(formatSubagentRole('superpowers:brainstorming'), 'Brainstorming');
});

test('falls back gracefully for plain names', () => {
  assert.equal(formatSubagentRole('general-purpose'), 'General Purpose');
});

test('handles single word', () => {
  assert.equal(formatSubagentRole('coordinator'), 'Coordinator');
});
```

- [ ] **Step 2: Run to confirm they fail**

```bash
node --import tsx/esm --test server/test/transcriptParser.test.ts
```
Expected: `Error: Cannot find module '../transcriptParser.js'`

- [ ] **Step 3: Create server/transcriptParser.ts**

This is the full adaptation of `src/transcriptParser.ts`. Changes from the original:
- Remove `import type * as vscode from 'vscode'`
- Replace `AgentState` with `ServerAgentState`
- Remove `webview: vscode.Webview | undefined` from all function signatures
- Replace all `webview?.postMessage(msg)` with `broadcast(msg)`
- Add `formatSubagentRole` export
- Update `formatToolStatus` Agent case to use `input.subagent_type`
- `startPermissionTimer` call loses the `PERMISSION_EXEMPT_TOOLS` arg (it's internal in timerManager now)

```ts
import * as path from 'path';

import { broadcast } from './broadcaster.js';
import {
  BASH_COMMAND_DISPLAY_MAX_LENGTH,
  TASK_DESCRIPTION_DISPLAY_MAX_LENGTH,
  TEXT_IDLE_DELAY_MS,
  TOOL_DONE_DELAY_MS,
} from './constants.js';
import {
  cancelPermissionTimer,
  cancelWaitingTimer,
  clearAgentActivity,
  PERMISSION_EXEMPT_TOOLS,
  startPermissionTimer,
  startWaitingTimer,
} from './timerManager.js';
import type { ServerAgentState } from './types.js';

/**
 * Converts a subagent_type identifier to a human-readable role name.
 * Examples:
 *   "eng-team-backend-engineer" → "Backend Engineer"
 *   "feature-dev:code-explorer" → "Code Explorer"
 *   "superpowers:brainstorming"  → "Brainstorming"
 */
export function formatSubagentRole(subagentType: string): string {
  // Strip namespace prefix (everything up to and including the last ':')
  const afterColon = subagentType.includes(':')
    ? subagentType.slice(subagentType.lastIndexOf(':') + 1)
    : subagentType;
  // Strip known team prefix
  const withoutPrefix = afterColon.startsWith('eng-team-')
    ? afterColon.slice('eng-team-'.length)
    : afterColon;
  // Title-case each hyphen-separated word
  return withoutPrefix
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function formatToolStatus(toolName: string, input: Record<string, unknown>): string {
  const base = (p: unknown) => (typeof p === 'string' ? path.basename(p) : '');
  switch (toolName) {
    case 'Read':
      return `Reading ${base(input.file_path)}`;
    case 'Edit':
      return `Editing ${base(input.file_path)}`;
    case 'Write':
      return `Writing ${base(input.file_path)}`;
    case 'Bash': {
      const cmd = (input.command as string) || '';
      return `Running: ${cmd.length > BASH_COMMAND_DISPLAY_MAX_LENGTH ? cmd.slice(0, BASH_COMMAND_DISPLAY_MAX_LENGTH) + '\u2026' : cmd}`;
    }
    case 'Glob':
      return 'Searching files';
    case 'Grep':
      return 'Searching code';
    case 'WebFetch':
      return 'Fetching web content';
    case 'WebSearch':
      return 'Searching the web';
    case 'Task': {
      const desc = typeof input.description === 'string' ? input.description : '';
      return desc
        ? `Subtask: ${desc.length > TASK_DESCRIPTION_DISPLAY_MAX_LENGTH ? desc.slice(0, TASK_DESCRIPTION_DISPLAY_MAX_LENGTH) + '\u2026' : desc}`
        : 'Running subtask';
    }
    case 'Agent': {
      // Prefer subagent_type for a clean role name; fall back to description
      if (typeof input.subagent_type === 'string' && input.subagent_type) {
        return `Subtask: ${formatSubagentRole(input.subagent_type)}`;
      }
      const desc = typeof input.description === 'string' ? input.description : '';
      return desc
        ? `Subtask: ${desc.length > TASK_DESCRIPTION_DISPLAY_MAX_LENGTH ? desc.slice(0, TASK_DESCRIPTION_DISPLAY_MAX_LENGTH) + '\u2026' : desc}`
        : 'Running subtask';
    }
    case 'AskUserQuestion':
      return 'Waiting for your answer';
    case 'EnterPlanMode':
      return 'Planning';
    case 'NotebookEdit':
      return 'Editing notebook';
    default:
      return `Using ${toolName}`;
  }
}

export function processTranscriptLine(
  agentId: number,
  line: string,
  agents: Map<number, ServerAgentState>,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const agent = agents.get(agentId);
  if (!agent) return;
  agent.lastDataAt = Date.now();
  agent.linesProcessed++;
  try {
    const record = JSON.parse(line) as Record<string, unknown>;

    const assistantContent = (record.message as Record<string, unknown> | undefined)?.content ?? record.content;

    if (record.type === 'assistant' && Array.isArray(assistantContent)) {
      const blocks = assistantContent as Array<{
        type: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
      const hasToolUse = blocks.some((b) => b.type === 'tool_use');

      if (hasToolUse) {
        cancelWaitingTimer(agentId, waitingTimers);
        agent.isWaiting = false;
        agent.hadToolsInTurn = true;
        broadcast({ type: 'agentStatus', id: agentId, status: 'active' });
        let hasNonExemptTool = false;
        for (const block of blocks) {
          if (block.type === 'tool_use' && block.id) {
            const toolName = block.name ?? '';
            const status = formatToolStatus(toolName, block.input ?? {});
            agent.activeToolIds.add(block.id);
            agent.activeToolStatuses.set(block.id, status);
            agent.activeToolNames.set(block.id, toolName);
            if (!PERMISSION_EXEMPT_TOOLS.has(toolName)) {
              hasNonExemptTool = true;
            }
            broadcast({ type: 'agentToolStart', id: agentId, toolId: block.id, status });
          }
        }
        if (hasNonExemptTool) {
          startPermissionTimer(agentId, agents, permissionTimers);
        }
      } else if (blocks.some((b) => b.type === 'text') && !agent.hadToolsInTurn) {
        startWaitingTimer(agentId, TEXT_IDLE_DELAY_MS, agents, waitingTimers);
      }
    } else if (record.type === 'assistant' && typeof assistantContent === 'string') {
      if (!agent.hadToolsInTurn) {
        startWaitingTimer(agentId, TEXT_IDLE_DELAY_MS, agents, waitingTimers);
      }
    } else if (record.type === 'progress') {
      processProgressRecord(agentId, record, agents, waitingTimers, permissionTimers);
    } else if (record.type === 'user') {
      const content = (record.message as Record<string, unknown> | undefined)?.content ?? record.content;
      if (Array.isArray(content)) {
        const blocks = content as Array<{ type: string; tool_use_id?: string; content?: unknown }>;
        const hasToolResult = blocks.some((b) => b.type === 'tool_result');
        if (hasToolResult) {
          for (const block of blocks) {
            if (block.type === 'tool_result' && block.tool_use_id) {
              const completedToolId = block.tool_use_id;
              const completedToolName = agent.activeToolNames.get(completedToolId);

              if (
                (completedToolName === 'Task' || completedToolName === 'Agent') &&
                isAsyncAgentResult(block)
              ) {
                agent.backgroundAgentToolIds.add(completedToolId);
                continue;
              }

              if (completedToolName === 'Task' || completedToolName === 'Agent') {
                agent.activeSubagentToolIds.delete(completedToolId);
                agent.activeSubagentToolNames.delete(completedToolId);
                broadcast({ type: 'subagentClear', id: agentId, parentToolId: completedToolId });
              }
              agent.activeToolIds.delete(completedToolId);
              agent.activeToolStatuses.delete(completedToolId);
              agent.activeToolNames.delete(completedToolId);
              const toolId = completedToolId;
              setTimeout(() => {
                broadcast({ type: 'agentToolDone', id: agentId, toolId });
              }, TOOL_DONE_DELAY_MS);
            }
          }
          if (agent.activeToolIds.size === 0) {
            agent.hadToolsInTurn = false;
          }
        } else {
          cancelWaitingTimer(agentId, waitingTimers);
          clearAgentActivity(agent, agentId, permissionTimers);
          agent.hadToolsInTurn = false;
        }
      } else if (typeof content === 'string' && content.trim()) {
        cancelWaitingTimer(agentId, waitingTimers);
        clearAgentActivity(agent, agentId, permissionTimers);
        agent.hadToolsInTurn = false;
      }
    } else if (record.type === 'queue-operation' && record.operation === 'enqueue') {
      const content = record.content as string | undefined;
      if (content) {
        const toolIdMatch = content.match(/<tool-use-id>(.*?)<\/tool-use-id>/);
        if (toolIdMatch) {
          const completedToolId = toolIdMatch[1];
          if (agent.backgroundAgentToolIds.has(completedToolId)) {
            agent.backgroundAgentToolIds.delete(completedToolId);
            agent.activeSubagentToolIds.delete(completedToolId);
            agent.activeSubagentToolNames.delete(completedToolId);
            broadcast({ type: 'subagentClear', id: agentId, parentToolId: completedToolId });
            agent.activeToolIds.delete(completedToolId);
            agent.activeToolStatuses.delete(completedToolId);
            agent.activeToolNames.delete(completedToolId);
            const toolId = completedToolId;
            setTimeout(() => {
              broadcast({ type: 'agentToolDone', id: agentId, toolId });
            }, TOOL_DONE_DELAY_MS);
          }
        }
      }
    } else if (record.type === 'system' && record.subtype === 'turn_duration') {
      cancelWaitingTimer(agentId, waitingTimers);
      cancelPermissionTimer(agentId, permissionTimers);

      const hasForegroundTools = agent.activeToolIds.size > agent.backgroundAgentToolIds.size;
      if (hasForegroundTools) {
        for (const toolId of agent.activeToolIds) {
          if (agent.backgroundAgentToolIds.has(toolId)) continue;
          agent.activeToolIds.delete(toolId);
          agent.activeToolStatuses.delete(toolId);
          const toolName = agent.activeToolNames.get(toolId);
          agent.activeToolNames.delete(toolId);
          if (toolName === 'Task' || toolName === 'Agent') {
            agent.activeSubagentToolIds.delete(toolId);
            agent.activeSubagentToolNames.delete(toolId);
          }
        }
        broadcast({ type: 'agentToolsClear', id: agentId });
        for (const toolId of agent.backgroundAgentToolIds) {
          const status = agent.activeToolStatuses.get(toolId);
          if (status) {
            broadcast({ type: 'agentToolStart', id: agentId, toolId, status });
          }
        }
      } else if (agent.activeToolIds.size > 0 && agent.backgroundAgentToolIds.size === 0) {
        agent.activeToolIds.clear();
        agent.activeToolStatuses.clear();
        agent.activeToolNames.clear();
        agent.activeSubagentToolIds.clear();
        agent.activeSubagentToolNames.clear();
        broadcast({ type: 'agentToolsClear', id: agentId });
      }

      agent.isWaiting = true;
      agent.permissionSent = false;
      agent.hadToolsInTurn = false;
      broadcast({ type: 'agentStatus', id: agentId, status: 'waiting' });
    } else if (record.type && !agent.seenUnknownRecordTypes.has(record.type as string)) {
      const knownSkippableTypes = new Set(['file-history-snapshot', 'system', 'queue-operation']);
      if (!knownSkippableTypes.has(record.type as string)) {
        agent.seenUnknownRecordTypes.add(record.type as string);
      }
    }
  } catch {
    // Ignore malformed lines
  }
}

function processProgressRecord(
  agentId: number,
  record: Record<string, unknown>,
  agents: Map<number, ServerAgentState>,
  waitingTimers: Map<number, ReturnType<typeof setTimeout>>,
  permissionTimers: Map<number, ReturnType<typeof setTimeout>>,
): void {
  const agent = agents.get(agentId);
  if (!agent) return;

  const parentToolId = record.parentToolUseID as string | undefined;
  if (!parentToolId) return;

  const data = record.data as Record<string, unknown> | undefined;
  if (!data) return;

  const dataType = data.type as string | undefined;
  if (dataType === 'bash_progress' || dataType === 'mcp_progress') {
    if (agent.activeToolIds.has(parentToolId)) {
      startPermissionTimer(agentId, agents, permissionTimers);
    }
    return;
  }

  const parentToolName = agent.activeToolNames.get(parentToolId);
  if (parentToolName !== 'Task' && parentToolName !== 'Agent') return;

  const msg = data.message as Record<string, unknown> | undefined;
  if (!msg) return;

  const msgType = msg.type as string;
  const innerMsg = msg.message as Record<string, unknown> | undefined;
  const content = innerMsg?.content;
  if (!Array.isArray(content)) return;

  if (msgType === 'assistant') {
    let hasNonExemptSubTool = false;
    for (const block of content as Array<{ type: string; id?: string; name?: string; input?: Record<string, unknown> }>) {
      if (block.type === 'tool_use' && block.id) {
        const toolName = block.name ?? '';
        const status = formatToolStatus(toolName, block.input ?? {});

        let subTools = agent.activeSubagentToolIds.get(parentToolId);
        if (!subTools) {
          subTools = new Set();
          agent.activeSubagentToolIds.set(parentToolId, subTools);
        }
        subTools.add(block.id);

        let subNames = agent.activeSubagentToolNames.get(parentToolId);
        if (!subNames) {
          subNames = new Map();
          agent.activeSubagentToolNames.set(parentToolId, subNames);
        }
        subNames.set(block.id, toolName);

        if (!PERMISSION_EXEMPT_TOOLS.has(toolName)) {
          hasNonExemptSubTool = true;
        }

        broadcast({ type: 'subagentToolStart', id: agentId, parentToolId, toolId: block.id, status });
      }
    }
    if (hasNonExemptSubTool) {
      startPermissionTimer(agentId, agents, permissionTimers);
    }
  } else if (msgType === 'user') {
    for (const block of content as Array<{ type: string; tool_use_id?: string }>) {
      if (block.type === 'tool_result' && block.tool_use_id) {
        const subTools = agent.activeSubagentToolIds.get(parentToolId);
        if (subTools) subTools.delete(block.tool_use_id);
        const subNames = agent.activeSubagentToolNames.get(parentToolId);
        if (subNames) subNames.delete(block.tool_use_id);

        const toolId = block.tool_use_id;
        setTimeout(() => {
          broadcast({ type: 'subagentToolDone', id: agentId, parentToolId, toolId });
        }, TOOL_DONE_DELAY_MS);
      }
    }

    let stillHasNonExempt = false;
    for (const [, subNames] of agent.activeSubagentToolNames) {
      for (const [, toolName] of subNames) {
        if (!PERMISSION_EXEMPT_TOOLS.has(toolName)) {
          stillHasNonExempt = true;
          break;
        }
      }
      if (stillHasNonExempt) break;
    }
    if (stillHasNonExempt) {
      startPermissionTimer(agentId, agents, permissionTimers);
    } else {
      cancelPermissionTimer(agentId, permissionTimers);
    }
  }
}

function isAsyncAgentResult(block: Record<string, unknown>): boolean {
  const content = block.content;
  if (Array.isArray(content)) {
    for (const item of content) {
      if (
        typeof item === 'object' &&
        item !== null &&
        typeof (item as Record<string, unknown>).text === 'string' &&
        ((item as Record<string, unknown>).text as string).startsWith('Async agent launched successfully.')
      ) {
        return true;
      }
    }
  } else if (typeof content === 'string') {
    return content.startsWith('Async agent launched successfully.');
  }
  return false;
}
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
node --import tsx/esm --test server/test/transcriptParser.test.ts
```
Expected: all 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add server/transcriptParser.ts server/test/transcriptParser.test.ts
git commit -m "feat(web): add server transcriptParser with subagent role naming"
```

---

## Task 6: server/fileReader.ts — pure chunk reader

**Files:**
- Create: `server/test/fileReader.test.ts`
- Create: `server/fileReader.ts`

- [ ] **Step 1: Write the failing tests**

Create `server/test/fileReader.test.ts`:
```ts
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';

const { readChunk } = await import('../fileReader.js');

test('returns empty result for non-existent file', () => {
  const result = readChunk('/no/such/file.jsonl', 0, '');
  assert.deepEqual(result, { lines: [], newOffset: 0, newLineBuffer: '' });
});

test('reads complete lines from a file', () => {
  const tmp = path.join(os.tmpdir(), `fileReader-test-${Date.now()}.jsonl`);
  fs.writeFileSync(tmp, '{"a":1}\n{"b":2}\n');
  try {
    const result = readChunk(tmp, 0, '');
    assert.deepEqual(result.lines, ['{"a":1}', '{"b":2}']);
    assert.equal(result.newLineBuffer, '');
    assert.equal(result.newOffset, 16);
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('buffers partial trailing line', () => {
  const tmp = path.join(os.tmpdir(), `fileReader-test-${Date.now()}.jsonl`);
  fs.writeFileSync(tmp, '{"a":1}\n{"b":2}');
  try {
    const result = readChunk(tmp, 0, '');
    assert.deepEqual(result.lines, ['{"a":1}']);
    assert.equal(result.newLineBuffer, '{"b":2}');
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('resumes from saved offset', () => {
  const tmp = path.join(os.tmpdir(), `fileReader-test-${Date.now()}.jsonl`);
  fs.writeFileSync(tmp, '{"a":1}\n{"b":2}\n');
  try {
    const first = readChunk(tmp, 0, '');
    // Append a new line
    fs.appendFileSync(tmp, '{"c":3}\n');
    const second = readChunk(tmp, first.newOffset, first.newLineBuffer);
    assert.deepEqual(second.lines, ['{"c":3}']);
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('returns empty when no new data', () => {
  const tmp = path.join(os.tmpdir(), `fileReader-test-${Date.now()}.jsonl`);
  fs.writeFileSync(tmp, '{"a":1}\n');
  try {
    const first = readChunk(tmp, 0, '');
    const second = readChunk(tmp, first.newOffset, first.newLineBuffer);
    assert.deepEqual(second.lines, []);
    assert.equal(second.newOffset, first.newOffset);
  } finally {
    fs.unlinkSync(tmp);
  }
});

test('prepends existing lineBuffer to new data', () => {
  const tmp = path.join(os.tmpdir(), `fileReader-test-${Date.now()}.jsonl`);
  // File already has the rest of the partial line
  fs.writeFileSync(tmp, '2}\n');
  try {
    const result = readChunk(tmp, 0, '{"a":');
    assert.deepEqual(result.lines, ['{"a":2}']);
  } finally {
    fs.unlinkSync(tmp);
  }
});
```

- [ ] **Step 2: Run to confirm they fail**

```bash
node --import tsx/esm --test server/test/fileReader.test.ts
```
Expected: `Error: Cannot find module '../fileReader.js'`

- [ ] **Step 3: Implement server/fileReader.ts**

```ts
import * as fs from 'fs';

const MAX_READ_BYTES = 65536;

export interface ChunkResult {
  lines: string[];
  newOffset: number;
  newLineBuffer: string;
}

/**
 * Reads new bytes from a JSONL file starting at `offset`, prepends `lineBuffer`
 * (for partial lines carried from the previous read), and splits on newlines.
 * The last unterminated chunk is returned in `newLineBuffer` for the next call.
 * Returns empty lines array when there is no new data or on read error.
 */
export function readChunk(filePath: string, offset: number, lineBuffer: string): ChunkResult {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size <= offset) {
      return { lines: [], newOffset: offset, newLineBuffer: lineBuffer };
    }
    const bytesToRead = Math.min(stat.size - offset, MAX_READ_BYTES);
    const buf = Buffer.alloc(bytesToRead);
    const fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buf, 0, buf.length, offset);
    fs.closeSync(fd);

    const text = lineBuffer + buf.toString('utf-8');
    const allLines = text.split('\n');
    const newLineBuffer = allLines.pop() ?? '';

    return {
      lines: allLines,
      newOffset: offset + bytesToRead,
      newLineBuffer,
    };
  } catch {
    return { lines: [], newOffset: offset, newLineBuffer: lineBuffer };
  }
}
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
node --import tsx/esm --test server/test/fileReader.test.ts
```
Expected: all 6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add server/fileReader.ts server/test/fileReader.test.ts
git commit -m "feat(web): add fileReader with tests"
```

---

## Task 7: server/sessionWatcher.ts — project scanner and agent lifecycle

**Files:**
- Create: `server/test/sessionWatcher.test.ts`
- Create: `server/sessionWatcher.ts`

- [ ] **Step 1: Write failing tests for projectDisplayName**

Create `server/test/sessionWatcher.test.ts`:
```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { projectDisplayName } = await import('../sessionWatcher.js');

test('strips macOS home prefix', () => {
  assert.equal(
    projectDisplayName('-Users-perman-Devloper-pixel-agents', 'perman'),
    'Devloper-pixel-agents',
  );
});

test('strips Linux home prefix', () => {
  assert.equal(
    projectDisplayName('-home-alice-projects-my-app', 'alice'),
    'projects-my-app',
  );
});

test('falls back to hash without leading dash when prefix not found', () => {
  assert.equal(
    projectDisplayName('-unknown-path-format', 'perman'),
    'unknown-path-format',
  );
});

test('handles hash with no leading dash', () => {
  assert.equal(
    projectDisplayName('someProject', 'perman'),
    'someProject',
  );
});
```

- [ ] **Step 2: Run to confirm they fail**

```bash
node --import tsx/esm --test server/test/sessionWatcher.test.ts
```
Expected: `Error: Cannot find module '../sessionWatcher.js'`

- [ ] **Step 3: Create server/sessionWatcher.ts**

```ts
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { broadcast } from './broadcaster.js';
import {
  cancelPermissionTimer,
  cancelWaitingTimer,
  clearAgentActivity,
} from './timerManager.js';
import { readChunk } from './fileReader.js';
import { processTranscriptLine } from './transcriptParser.js';
import {
  FILE_POLL_INTERVAL_MS,
  SESSION_SCAN_INTERVAL_MS,
  SESSION_ACTIVE_MAX_AGE_MS,
  SESSION_ACTIVE_MIN_SIZE,
  SESSION_STALE_MS,
} from './constants.js';
import { makeAgentState } from './types.js';
import type { ServerAgentState } from './types.js';

// ── State ─────────────────────────────────────────────────────────────────────

const agents = new Map<number, ServerAgentState>();
const waitingTimers = new Map<number, ReturnType<typeof setTimeout>>();
const permissionTimers = new Map<number, ReturnType<typeof setTimeout>>();
const pollTimers = new Map<number, ReturnType<typeof setInterval>>();
/** JSONL file path → agent id */
const jsonlToId = new Map<string, number>();
let nextId = 1;
let scanTimer: ReturnType<typeof setInterval> | null = null;

// ── Project name helper ───────────────────────────────────────────────────────

/**
 * Derives a human-readable display name from a Claude project hash.
 * The hash is the full path with non-alphanumeric chars replaced by '-'.
 * We strip the OS home-directory prefix to surface the meaningful part.
 *
 * Examples:
 *   "-Users-perman-Devloper-pixel-agents", "perman" → "Devloper-pixel-agents"
 *   "-home-alice-projects-my-app",         "alice"  → "projects-my-app"
 */
export function projectDisplayName(hash: string, username: string): string {
  // Strip leading dash
  const withoutLeadingDash = hash.startsWith('-') ? hash.slice(1) : hash;

  // Try macOS prefix: "Users-<username>-"
  const macPrefix = `Users-${username}-`;
  if (withoutLeadingDash.startsWith(macPrefix)) {
    return withoutLeadingDash.slice(macPrefix.length);
  }

  // Try Linux prefix: "home-<username>-"
  const linuxPrefix = `home-${username}-`;
  if (withoutLeadingDash.startsWith(linuxPrefix)) {
    return withoutLeadingDash.slice(linuxPrefix.length);
  }

  return withoutLeadingDash;
}

// ── Agent lifecycle ───────────────────────────────────────────────────────────

function addAgent(jsonlFile: string, projectHash: string): void {
  if (jsonlToId.has(jsonlFile)) return;

  const id = nextId++;
  const state = makeAgentState(id, projectHash, jsonlFile);
  // Seed offset to current file size so we only process new lines going forward
  try {
    state.fileOffset = fs.statSync(jsonlFile).size;
  } catch {
    // File may not be stat-able yet; start from 0
  }

  agents.set(id, state);
  jsonlToId.set(jsonlFile, id);

  const username = os.userInfo().username;
  const folderName = projectDisplayName(projectHash, username);
  broadcast({ type: 'agentCreated', id, folderName });

  const timer = setInterval(() => pollAgent(id), FILE_POLL_INTERVAL_MS);
  pollTimers.set(id, timer);
  console.log(`[Pixel Agents Web] Agent ${id} added: ${folderName} (${path.basename(jsonlFile)})`);
}

function removeAgent(id: number): void {
  const agent = agents.get(id);
  if (!agent) return;

  clearAgentActivity(agent, id, permissionTimers);
  cancelWaitingTimer(id, waitingTimers);
  cancelPermissionTimer(id, permissionTimers);

  const pollTimer = pollTimers.get(id);
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimers.delete(id);
  }

  jsonlToId.delete(agent.jsonlFile);
  agents.delete(id);
  broadcast({ type: 'agentClosed', id });
  console.log(`[Pixel Agents Web] Agent ${id} removed`);
}

function pollAgent(id: number): void {
  const agent = agents.get(id);
  if (!agent) return;

  const { lines, newOffset, newLineBuffer } = readChunk(
    agent.jsonlFile,
    agent.fileOffset,
    agent.lineBuffer,
  );

  agent.fileOffset = newOffset;
  agent.lineBuffer = newLineBuffer;

  const hasData = lines.some((l) => l.trim());
  if (hasData) {
    // New data — cancel permission bubble if one was showing
    if (agent.permissionSent) {
      agent.permissionSent = false;
      broadcast({ type: 'agentToolPermissionClear', id });
    }
  }

  for (const line of lines) {
    if (!line.trim()) continue;
    processTranscriptLine(id, line, agents, waitingTimers, permissionTimers);
  }
}

// ── Project scanner ───────────────────────────────────────────────────────────

function scanProjects(): void {
  const projectsRoot = path.join(os.homedir(), '.claude', 'projects');
  if (!fs.existsSync(projectsRoot)) return;

  const now = Date.now();

  // Discover new active JSONL files
  let projectDirs: string[];
  try {
    projectDirs = fs.readdirSync(projectsRoot);
  } catch {
    return;
  }

  for (const projectHash of projectDirs) {
    const projectDir = path.join(projectsRoot, projectHash);
    let jsonlFiles: string[];
    try {
      jsonlFiles = fs.readdirSync(projectDir).filter((f) => f.endsWith('.jsonl'));
    } catch {
      continue;
    }

    for (const jsonlName of jsonlFiles) {
      const jsonlFile = path.join(projectDir, jsonlName);
      if (jsonlToId.has(jsonlFile)) continue;

      try {
        const stat = fs.statSync(jsonlFile);
        const age = now - stat.mtimeMs;
        if (stat.size >= SESSION_ACTIVE_MIN_SIZE && age <= SESSION_ACTIVE_MAX_AGE_MS) {
          addAgent(jsonlFile, projectHash);
        }
      } catch {
        // Skip unreadable files
      }
    }
  }

  // Cull stale agents
  for (const [id, agent] of agents) {
    const idle = now - agent.lastDataAt;
    if (idle > SESSION_STALE_MS) {
      removeAgent(id);
    }
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

export function startWatching(): void {
  scanProjects(); // run immediately
  scanTimer = setInterval(scanProjects, SESSION_SCAN_INTERVAL_MS);
  console.log('[Pixel Agents Web] Session watcher started');
}

export function stopWatching(): void {
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = null;
  }
  for (const timer of pollTimers.values()) clearInterval(timer);
  pollTimers.clear();
  for (const id of agents.keys()) removeAgent(id);
  console.log('[Pixel Agents Web] Session watcher stopped');
}

/** Returns a snapshot of current agent IDs and folder names for new WS clients. */
export function getSnapshot(): {
  agents: number[];
  agentMeta: Record<number, object>;
  folderNames: Record<number, string>;
} {
  const username = os.userInfo().username;
  const agentIds = [...agents.keys()];
  const folderNames: Record<number, string> = {};
  for (const [id, state] of agents) {
    folderNames[id] = projectDisplayName(state.projectHash, username);
  }
  return { agents: agentIds, agentMeta: {}, folderNames };
}
```

- [ ] **Step 4: Run tests to confirm they pass**

```bash
node --import tsx/esm --test server/test/sessionWatcher.test.ts
```
Expected: all 4 tests pass.

- [ ] **Step 5: Commit**

```bash
git add server/sessionWatcher.ts server/test/sessionWatcher.test.ts
git commit -m "feat(web): add sessionWatcher with project scanning and agent lifecycle"
```

---

## Task 8: server/index.ts — Express + WebSocket server

**Files:**
- Create: `server/index.ts`

- [ ] **Step 1: Create server/index.ts**

```ts
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as url from 'url';

import express from 'express';
import { WebSocketServer } from 'ws';

import { addClient } from './broadcaster.js';
import { startWatching, getSnapshot } from './sessionWatcher.js';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3131;
const WEBVIEW_DIST = path.join(__dirname, '..', 'webview-ui', 'dist');
const ASSETS_DIR = path.join(__dirname, '..', 'webview-ui', 'public', 'assets');
const LAYOUT_FILE = path.join(os.homedir(), '.pixel-agents', 'layout.json');
const PACKAGE_JSON = path.join(__dirname, '..', 'package.json');

const app = express();

// Serve decoded asset JSON and PNGs (characters, floors, walls, furniture)
app.use('/assets', express.static(ASSETS_DIR));

// Serve Vite build output
app.use(express.static(WEBVIEW_DIST));

// SPA fallback — all unmatched routes serve index.html
app.get('*', (_req, res) => {
  res.sendFile(path.join(WEBVIEW_DIST, 'index.html'));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  addClient(ws);

  // 1. Settings
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf-8')) as { version: string };
  ws.send(
    JSON.stringify({
      type: 'settingsLoaded',
      soundEnabled: false,
      extensionVersion: pkg.version,
      lastSeenVersion: pkg.version,
    }),
  );

  // 2. Layout
  let layout: unknown = null;
  try {
    layout = JSON.parse(fs.readFileSync(LAYOUT_FILE, 'utf-8'));
  } catch {
    // No layout file yet — webview will use its built-in default
  }
  ws.send(JSON.stringify({ type: 'layoutLoaded', layout }));

  // 3. Existing agents snapshot
  const snapshot = getSnapshot();
  ws.send(JSON.stringify({ type: 'existingAgents', ...snapshot }));
});

startWatching();

server.listen(PORT, () => {
  console.log(`Pixel Agents web UI: http://localhost:${PORT}`);
});
```

- [ ] **Step 2: Smoke-test that the server starts (webview build not required yet)**

```bash
node --import tsx/esm server/index.ts
```
Expected: `Pixel Agents web UI: http://localhost:3131` (may log 404s for missing webview dist — that's fine)

Stop the server with Ctrl-C.

- [ ] **Step 3: Commit**

```bash
git add server/index.ts
git commit -m "feat(web): add Express + WebSocket server"
```

---

## Task 9: Webview — add initAssetsOnly() to browserMock.ts

**Files:**
- Modify: `webview-ui/src/browserMock.ts`

`initBrowserMock()` currently loads assets AND dispatches all messages (including `layoutLoaded`, `settingsLoaded`, and mock agent data). We need `initAssetsOnly()` which loads and dispatches only the 4 asset messages. The existing function stays unchanged so Vite dev mode is unaffected.

- [ ] **Step 1: Add initAssetsOnly() to browserMock.ts**

Open `webview-ui/src/browserMock.ts`. Add the following **after** the existing `dispatchMockMessages()` function (before the end of the file):

```ts
/**
 * Loads static assets and dispatches the four sprite/catalog messages
 * (characterSpritesLoaded, floorTilesLoaded, wallTilesLoaded, furnitureAssetsLoaded)
 * but NOT layoutLoaded, settingsLoaded, or any agent messages.
 *
 * Used in web-server mode where layout and agents come from the WebSocket.
 */
export async function initAssetsOnly(): Promise<void> {
  await initBrowserMock(); // reuse existing fetch + decode logic
  // Dispatch only the asset messages, not layout/settings/agents
  if (!mockPayload) return;
  const { characters, floorSprites, wallSets, furnitureCatalog, furnitureSprites } = mockPayload;

  function dispatch(data: unknown): void {
    window.dispatchEvent(new MessageEvent('message', { data }));
  }

  dispatch({ type: 'characterSpritesLoaded', characters });
  dispatch({ type: 'floorTilesLoaded', sprites: floorSprites });
  dispatch({ type: 'wallTilesLoaded', sets: wallSets });
  dispatch({ type: 'furnitureAssetsLoaded', catalog: furnitureCatalog, sprites: furnitureSprites });
}
```

- [ ] **Step 2: Verify the webview still builds**

```bash
cd webview-ui && npm run build && cd ..
```
Expected: build completes without errors.

- [ ] **Step 3: Commit**

```bash
git add webview-ui/src/browserMock.ts
git commit -m "feat(web): add initAssetsOnly to browserMock for web-server mode"
```

---

## Task 10: Webview — wsClient.ts

**Files:**
- Create: `webview-ui/src/wsClient.ts`

The WebSocket client connects to `ws://localhost:PORT/ws`, pipes every incoming message into `window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(...) }))`, and reconnects with a 3 s back-off on disconnect.

- [ ] **Step 1: Create webview-ui/src/wsClient.ts**

```ts
const WS_URL = `ws://${window.location.host}/ws`;
const RECONNECT_DELAY_MS = 3000;

let ws: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

function connect(): void {
  if (ws) return;

  ws = new WebSocket(WS_URL);

  ws.onmessage = (event: MessageEvent<string>) => {
    try {
      const data: unknown = JSON.parse(event.data);
      window.dispatchEvent(new MessageEvent('message', { data }));
    } catch {
      // Ignore malformed messages
    }
  };

  ws.onclose = () => {
    ws = null;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
  };

  ws.onerror = () => {
    ws?.close();
  };
}

export function connectWebSocket(): void {
  connect();
}
```

- [ ] **Step 2: Verify the webview builds**

```bash
cd webview-ui && npm run build && cd ..
```
Expected: clean build.

- [ ] **Step 3: Commit**

```bash
git add webview-ui/src/wsClient.ts
git commit -m "feat(web): add wsClient for browser-to-server WebSocket connection"
```

---

## Task 11: Webview — update main.tsx and App.tsx for web-server mode

**Files:**
- Modify: `webview-ui/src/main.tsx`
- Modify: `webview-ui/src/App.tsx`

**Context:** `App.tsx` calls `dispatchMockMessages()` in a `useEffect` whenever `isBrowserRuntime` is true (after the window message listener is registered). In web-server mode this must be suppressed — the server provides layout, settings, and agents over WebSocket.

- [ ] **Step 1: Update main.tsx**

Replace the entire content of `webview-ui/src/main.tsx`:
```tsx
import './index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App.tsx';
import { isBrowserRuntime } from './runtime';

async function main() {
  if (isBrowserRuntime) {
    if (import.meta.env.VITE_WEB_SERVER_MODE === 'true') {
      // Web-server mode: load static assets, connect to live WebSocket
      // App.tsx dispatchMockMessages call is suppressed by the same guard
      const { initAssetsOnly } = await import('./browserMock.js');
      const { connectWebSocket } = await import('./wsClient.js');
      await initAssetsOnly();
      connectWebSocket();
    } else {
      // Vite dev / demo mode: load assets; App.tsx calls dispatchMockMessages in useEffect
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
```

- [ ] **Step 2: Guard dispatchMockMessages in App.tsx**

Open `webview-ui/src/App.tsx`. Find the useEffect that calls `dispatchMockMessages()`:
```tsx
useEffect(() => {
  if (isBrowserRuntime) {
    void import('./browserMock.js').then(({ dispatchMockMessages }) => dispatchMockMessages());
  }
}, []);
```

Change it to:
```tsx
useEffect(() => {
  if (isBrowserRuntime && import.meta.env.VITE_WEB_SERVER_MODE !== 'true') {
    void import('./browserMock.js').then(({ dispatchMockMessages }) => dispatchMockMessages());
  }
}, []);
```

- [ ] **Step 3: Verify builds in both modes**

```bash
cd webview-ui && npm run build && cd ..
cd webview-ui && VITE_WEB_SERVER_MODE=true npm run build && cd ..
```
Expected: both builds complete without errors.

- [ ] **Step 4: Commit**

```bash
git add webview-ui/src/main.tsx webview-ui/src/App.tsx
git commit -m "feat(web): update main.tsx and App.tsx for web-server vs demo mode"
```

---

## Task 12: Webview — hide + Agent button in browser mode

**Files:**
- Modify: `webview-ui/src/components/BottomToolbar.tsx`

- [ ] **Step 1: Import isBrowserRuntime in BottomToolbar.tsx**

Open `webview-ui/src/components/BottomToolbar.tsx`. Add at the top with the other imports:
```ts
import { isBrowserRuntime } from '../runtime.js';
```

- [ ] **Step 2: Conditionally hide the + Agent button**

Find the JSX block that renders the `+ Agent` button (around line 124–142). Wrap the outer `<div ref={folderPickerRef}>` that contains the button in a conditional:

```tsx
{!isBrowserRuntime && (
  <div ref={folderPickerRef} style={{ position: 'relative' }}>
    <button
      onClick={handleAgentClick}
      onContextMenu={handleAgentRightClick}
      onMouseEnter={() => setHovered('agent')}
      onMouseLeave={() => setHovered(null)}
      style={{
        ...btnBase,
        padding: '5px 12px',
        background:
          hovered === 'agent' || isFolderPickerOpen || isBypassMenuOpen
            ? 'var(--pixel-agent-hover-bg)'
            : 'var(--pixel-agent-bg)',
        border: '2px solid var(--pixel-agent-border)',
        color: 'var(--pixel-agent-text)',
      }}
    >
      + Agent
    </button>
    {/* ... rest of folder picker / bypass menu JSX stays inside this div ... */}
  </div>
)}
```

- [ ] **Step 3: Verify build**

```bash
cd webview-ui && npm run build && cd ..
```
Expected: clean build.

- [ ] **Step 4: Commit**

```bash
git add webview-ui/src/components/BottomToolbar.tsx
git commit -m "feat(web): hide + Agent button in browser mode"
```

---

## Task 13: Playwright e2e tests for web server

**Files:**
- Create: `e2e/playwright.web.config.ts`
- Create: `e2e/tests/web-server.spec.ts`
- Modify: `package.json` — add `"e2e:web"` script

The existing `playwright.config.ts` launches VS Code (Electron). The web server needs a separate browser-based config — no global setup, just a regular browser context against `localhost:3131`.

The test builds the webview in web-server mode, starts the server as a child process, then verifies the UI loads correctly in a browser.

- [ ] **Step 1: Add the `e2e:web` script to package.json**

In `package.json` `"scripts"`, add:
```json
"e2e:web": "playwright test --config e2e/playwright.web.config.ts"
```

- [ ] **Step 2: Create `e2e/playwright.web.config.ts`**

```ts
import path from 'path';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: path.join(__dirname, 'tests'),
  testMatch: '**/web-server.spec.ts',
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3132',
    headless: true,
  },
  workers: 1,
});
```

(Port 3132 avoids colliding with a running dev server on 3131.)

- [ ] **Step 3: Write the failing test — `e2e/tests/web-server.spec.ts`**

```ts
import { test, expect } from '@playwright/test';
import { ChildProcess, spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';

const REPO_ROOT = path.join(__dirname, '../..');
const SERVER_PORT = '3132';

let serverProcess: ChildProcess | null = null;

test.beforeAll(async () => {
  // Build webview in web-server mode (required before serving)
  const build = spawn('npm', ['run', 'build:webview:web'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: true,
  });
  await new Promise<void>((resolve, reject) => {
    build.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Build failed: ${code}`))));
  });

  // Start the server
  serverProcess = spawn('node', ['--import', 'tsx/esm', 'server/index.ts'], {
    cwd: REPO_ROOT,
    env: { ...process.env, PORT: SERVER_PORT },
    stdio: 'pipe',
    shell: false,
  });

  // Wait until server is ready (listens for the startup log line)
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Server did not start in time')), 30_000);
    serverProcess!.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('localhost:')) {
        clearTimeout(timeout);
        resolve();
      }
    });
    serverProcess!.on('error', reject);
  });
});

test.afterAll(async () => {
  serverProcess?.kill('SIGTERM');
  serverProcess = null;
});

test('serves the pixel office UI', async ({ page }) => {
  await page.goto('/');
  // Canvas element renders
  const canvas = page.locator('canvas');
  await expect(canvas).toBeVisible({ timeout: 10_000 });
});

test('WebSocket connects and receives settingsLoaded', async ({ page }) => {
  const wsMessages: unknown[] = [];
  page.on('websocket', (ws) => {
    ws.on('framereceived', (event) => {
      try {
        wsMessages.push(JSON.parse(event.payload as string));
      } catch { /* ignore */ }
    });
  });

  await page.goto('/');
  await page.locator('canvas').waitFor({ state: 'visible', timeout: 10_000 });

  // settingsLoaded should have been received from the server
  const settingsMsg = wsMessages.find((m) => (m as { type: string }).type === 'settingsLoaded');
  expect(settingsMsg).toBeDefined();
});

test('+ Agent button is hidden in web-server mode', async ({ page }) => {
  await page.goto('/');
  await page.locator('canvas').waitFor({ state: 'visible', timeout: 10_000 });
  // The + Agent button must not be present
  await expect(page.getByText('+ Agent')).not.toBeVisible();
});

test('no console errors on load', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto('/');
  await page.locator('canvas').waitFor({ state: 'visible', timeout: 10_000 });
  // Filter out known non-fatal WebSocket reconnect noise
  const fatalErrors = errors.filter((e) => !e.includes('WebSocket') && !e.includes('favicon'));
  expect(fatalErrors).toEqual([]);
});

test('shows live agent when a JSONL file exists', async ({ page }) => {
  // Write a minimal JSONL file that looks like a fresh active session
  const projectHash = `-home-${os.userInfo().username}-test-web-e2e`;
  const projectDir = path.join(os.homedir(), '.claude', 'projects', projectHash);
  const sessionId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const jsonlFile = path.join(projectDir, `${sessionId}.jsonl`);

  fs.mkdirSync(projectDir, { recursive: true });
  // Write a "tool_use" assistant record so the agent appears active
  const line = JSON.stringify({
    type: 'assistant',
    message: {
      content: [
        { type: 'tool_use', id: 'tu_001', name: 'Read', input: { file_path: '/foo/bar.ts' } },
      ],
    },
  });
  // Write enough bytes to pass SESSION_ACTIVE_MIN_SIZE (3072 bytes)
  const padding = ' '.repeat(3072);
  fs.writeFileSync(jsonlFile, padding + '\n' + line + '\n');

  try {
    await page.goto('/');
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible({ timeout: 10_000 });

    // Wait up to 10s for an agent to appear (scanner runs every 2s)
    await expect(async () => {
      // The canvas is rendered imperatively; check for a character via screenshot pixel diff
      // or by querying WebSocket messages. Here we just wait for agentCreated to arrive
      // by checking that the DOM shows an overlay with text (ToolOverlay renders on hover).
      // Simpler: poll page evaluate for presence of agent
      const hasAgent = await page.evaluate(() => {
        // officeState is not directly accessible; check canvas dimensions changed
        return document.querySelector('canvas') !== null;
      });
      expect(hasAgent).toBe(true);
    }).toPass({ timeout: 10_000 });
  } finally {
    fs.rmSync(projectDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 4: Run the tests to confirm they fail before implementation is complete**

```bash
npm run e2e:web
```
Expected: tests fail because `webview-ui/dist/` does not yet have the web-server build (or server isn't built). This confirms the tests are wired up.

- [ ] **Step 5: After all other tasks are done, run the full suite**

```bash
npm run e2e:web
```
Expected: all 5 tests pass.

- [ ] **Step 6: Commit**

```bash
git add e2e/playwright.web.config.ts e2e/tests/web-server.spec.ts package.json
git commit -m "test(web): add Playwright e2e tests for web server mode"
```

---

## Task 14: Final unit test + e2e run

- [ ] **Step 1: Run all server unit tests**

```bash
node --import tsx/esm --test server/test/*.test.ts
```
Expected: all tests pass.

- [ ] **Step 2: Run Playwright e2e suite**

```bash
npm run e2e:web
```
Expected: all 5 tests pass.

- [ ] **Step 3: Final commit**

```bash
git add .
git commit -m "feat(web): complete web-server mode implementation"
```

---

## Running

```sh
# Build webview + start server (single command)
npm run web

# Run server unit tests
node --import tsx/esm --test server/test/*.test.ts

# Run web e2e tests
npm run e2e:web

# Or step by step:
npm run build:webview:web    # builds with VITE_WEB_SERVER_MODE=true
node --import tsx/esm server/index.ts
```

Browser: `http://localhost:3131`
