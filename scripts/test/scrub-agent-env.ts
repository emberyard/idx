// IDX-1390: tests must never reach the owner's real agent config or IDX data.
// A test run started from inside an IDX chat (every agent worker) inherits that chat's CLAUDE_CONFIG_DIR, IDX_DATA_DIR,
// IDX_CHAT_TOKEN and similar. Code that falls back to process.env when a test passes `env: {}` then wrote trust keys into the
// real account's .claude.json (24 Nov 2026). Every Node test package loads this file first (vitest `setupFiles`).
export const SCRUBBED_EXACT = [
  'CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'CLAUDE_PID', 'CLAUDE_EFFORT',
  'GEMINI_CLI_HOME', 'CODEX_HOME', 'GROK_HOME',
  'IDX_DATA_DIR', 'IDX_CHAT_ID', 'IDX_CHAT_TOKEN', 'IDX_INSECURE_SECRETS', 'IDX_PHONE_DIR', 'IDX_SHIPPED_BUILD',
] as const;
export const SCRUBBED_PREFIXES = ['CLAUDE_CODE_', 'CLAUDE_AGENT_SDK_', 'IDX_NIGHTLY_'] as const;

export function scrubAgentEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const removed: string[] = [];
  for (const k of Object.keys(env)) {
    if ((SCRUBBED_EXACT as readonly string[]).includes(k) || SCRUBBED_PREFIXES.some((p) => k.startsWith(p))) { delete env[k]; removed.push(k); }
  }
  return removed;
}

scrubAgentEnv();
