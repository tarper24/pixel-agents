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
