import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { broadcast } from './broadcaster.js';
import {
  FILE_POLL_INTERVAL_MS,
  SESSION_ACTIVE_MAX_AGE_MS,
  SESSION_ACTIVE_MIN_SIZE,
  SESSION_SCAN_INTERVAL_MS,
  SESSION_STALE_MS,
} from './constants.js';
import { readChunk } from './fileReader.js';
import { processTranscriptLine } from './transcriptParser.js';
import type { ServerAgentState } from './types.js';
import { makeAgentState } from './types.js';

// Module-level state
const agents = new Map<number, ServerAgentState>();

/** Extra metadata per agent not stored in ServerAgentState */
const agentMeta = new Map<number, { label: string; folderName: string }>();

/** Maps projectHash → friendly display name */
const folderNames = new Map<string, string>();

let nextId = 1;
let scanInterval: ReturnType<typeof setInterval> | null = null;

// Per-agent polling intervals
const pollIntervals = new Map<number, ReturnType<typeof setInterval>>();

// Timer maps shared with timerManager / transcriptParser
const waitingTimers = new Map<number, ReturnType<typeof setTimeout>>();
const permissionTimers = new Map<number, ReturnType<typeof setTimeout>>();

/**
 * Derives a readable project display name from the Claude project hash.
 *
 * Hash format: '-Users-<username>-<path...>' on macOS
 *              '-home-<username>-<path...>' on Linux
 *
 * Examples:
 *   '-Users-perman-Devloper-pixel-agents', 'perman' → 'Devloper-pixel-agents'
 *   '-home-alice-projects-myapp', 'alice' → 'projects-myapp'
 *   '-unknown-path', 'nobody' → 'unknown-path'
 */
export function projectDisplayName(hash: string, username: string): string {
  const stripped = hash.startsWith('-') ? hash.slice(1) : hash;
  const macPrefix = `Users-${username}-`;
  const linuxPrefix = `home-${username}-`;
  if (stripped.startsWith(macPrefix)) return stripped.slice(macPrefix.length);
  if (stripped.startsWith(linuxPrefix)) return stripped.slice(linuxPrefix.length);
  return stripped;
}

/** Returns a snapshot of current state for new WebSocket connections. */
export function getSnapshot(): {
  agents: Map<number, ServerAgentState>;
  agentMeta: Map<number, { label: string; folderName: string }>;
  folderNames: Map<string, string>;
} {
  return { agents, agentMeta, folderNames };
}

/** Start per-agent polling loop for a JSONL file. */
function startPolling(agentId: number): void {
  if (pollIntervals.has(agentId)) return;

  const interval = setInterval(() => {
    const agent = agents.get(agentId);
    if (!agent) {
      clearInterval(interval);
      pollIntervals.delete(agentId);
      return;
    }
    pollAgent(agentId, agent).catch((e) => {
      console.error(`[Pixel Agents] Poll error for agent ${agentId}:`, e);
    });
  }, FILE_POLL_INTERVAL_MS);

  pollIntervals.set(agentId, interval);
}

async function pollAgent(agentId: number, agent: ServerAgentState): Promise<void> {
  try {
    const result = await readChunk(agent.jsonlFile, agent.fileOffset, agent.lineBuffer);

    const hasNewData = result.lines.some((l) => l.trim());
    if (hasNewData) {
      agent.lastDataAt = Date.now();
    }

    agent.fileOffset = result.newOffset;
    agent.lineBuffer = result.lineBuffer;

    for (const line of result.lines) {
      if (!line.trim()) continue;
      processTranscriptLine(agentId, line, agents, waitingTimers, permissionTimers);
    }
  } catch {
    // File may not exist yet — silently ignore, will retry next poll
  }
}

/** Remove an agent and clean up its resources. */
function removeAgent(agentId: number): void {
  const interval = pollIntervals.get(agentId);
  if (interval) {
    clearInterval(interval);
    pollIntervals.delete(agentId);
  }

  const wt = waitingTimers.get(agentId);
  if (wt) {
    clearTimeout(wt);
    waitingTimers.delete(agentId);
  }

  const pt = permissionTimers.get(agentId);
  if (pt) {
    clearTimeout(pt);
    permissionTimers.delete(agentId);
  }

  agents.delete(agentId);
  agentMeta.delete(agentId);
}

/** Single scan pass: discover new JSONL files, evict stale agents. */
function scan(): void {
  const projectsRoot = path.join(os.homedir(), '.claude', 'projects');
  const username = os.userInfo().username;
  const now = Date.now();

  let projectDirs: string[];
  try {
    projectDirs = fs
      .readdirSync(projectsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return;
  }

  // Track which JSONL files we saw this pass (to detect removed files)
  const seenFiles = new Set<string>();

  for (const projectHash of projectDirs) {
    const dirPath = path.join(projectsRoot, projectHash);
    let files: string[];
    try {
      files = fs
        .readdirSync(dirPath)
        .filter((f) => f.endsWith('.jsonl'))
        .map((f) => path.join(dirPath, f));
    } catch {
      continue;
    }

    for (const jsonlFile of files) {
      seenFiles.add(jsonlFile);

      // Skip if already tracked
      let alreadyTracked = false;
      for (const agent of agents.values()) {
        if (agent.jsonlFile === jsonlFile) {
          alreadyTracked = true;
          break;
        }
      }
      if (alreadyTracked) continue;

      // Check activity criteria
      let stat: fs.Stats;
      try {
        stat = fs.statSync(jsonlFile);
      } catch {
        continue;
      }

      if (stat.size < SESSION_ACTIVE_MIN_SIZE) continue;
      if (now - stat.mtimeMs > SESSION_ACTIVE_MAX_AGE_MS) continue;

      // Create agent and start polling from beginning of file
      const id = nextId++;
      const agent = makeAgentState(id, projectHash, jsonlFile);
      agents.set(id, agent);

      const displayName = projectDisplayName(projectHash, username);
      folderNames.set(projectHash, displayName);
      agentMeta.set(id, {
        label: path.basename(jsonlFile, '.jsonl'),
        folderName: displayName,
      });

      console.log(
        `[Pixel Agents] Discovered session: ${path.basename(jsonlFile)} (${displayName})`,
      );

      broadcast({
        type: 'agentCreated',
        id,
        label: path.basename(jsonlFile, '.jsonl'),
        folderName: displayName,
        skipSpawnEffect: false,
      });

      startPolling(id);
    }
  }

  // Evict agents that have been idle longer than SESSION_STALE_MS
  for (const [id, agent] of agents) {
    if (now - agent.lastDataAt > SESSION_STALE_MS) {
      console.log(`[Pixel Agents] Evicting stale agent ${id}`);
      broadcast({ type: 'agentClosed', id });
      removeAgent(id);
    }
  }
}

/** Start the session scan loop. */
export function startWatching(): void {
  if (scanInterval) return;
  // Run an initial scan immediately, then repeat
  scan();
  scanInterval = setInterval(scan, SESSION_SCAN_INTERVAL_MS);
}

/** Stop the scan loop and all polling intervals. */
export function stopWatching(): void {
  if (scanInterval) {
    clearInterval(scanInterval);
    scanInterval = null;
  }
  for (const [, interval] of pollIntervals) {
    clearInterval(interval);
  }
  pollIntervals.clear();

  for (const [, t] of waitingTimers) clearTimeout(t);
  waitingTimers.clear();

  for (const [, t] of permissionTimers) clearTimeout(t);
  permissionTimers.clear();
}
