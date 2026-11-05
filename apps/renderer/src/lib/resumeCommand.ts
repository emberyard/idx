import { CHAT_TERMINAL, CURSOR_CLI, KIMI_CLI, OPENCODE_CLI, GEMINI_CLI, GROK_CLI, RENDERER } from '#config';
import type { Session } from '../host/rpc';

/**
 * Gemini parity: Gemini sessions store their provider id with a prefix naming the CLI that owns it
 * (`gemini:<uuid>` for the gemini CLI over ACP, `agy:<uuid>` for an Antigravity conversation).
 */
const GEMINI_RESUME = { prefix: `${GEMINI_CLI.binaryName}:`, command: `${GEMINI_CLI.binaryName} --resume` } as const;
const AGY_RESUME = { prefix: 'agy:', command: 'agy --conversation' } as const;

/** The shell command that continues this session in a terminal, or null when there is none (not started, or a shell). */
export function resumeCommand(session: Pick<Session, 'kind' | 'providerSessionId'>): string | null {
  const id = session.providerSessionId;
  if (!id) return null;
  if (session.kind === 'claude') return `${RENDERER.resumeCommand} ${id}`;
  // ticket 468: the provider id is the CLI's own session / chat id.
  if (session.kind === 'grok') return `${CHAT_TERMINAL.cli.grok} ${GROK_CLI.resumeFlag} ${id}`;
  if (session.kind === 'kimi') return `${KIMI_CLI.binaryNames[0]} --session ${id}`;
  if (session.kind === 'opencode') return `${OPENCODE_CLI.binaryNames[0]} --session ${id}`;
  if (session.kind === 'cursor') return `${CHAT_TERMINAL.cli.cursor} ${CURSOR_CLI.resumeFlag} ${id}`;
  if (session.kind !== 'gemini') return null;
  for (const r of [GEMINI_RESUME, AGY_RESUME]) {
    if (id.startsWith(r.prefix)) return `${r.command} ${id.slice(r.prefix.length)}`;
  }
  return null;
}

/** Sessions the host can hand to their CLI in a terminal (`claude-handoff` also runs `gemini` / `grok` / `cursor-agent` with `--resume`). */
export const canHandOff = (session: Pick<Session, 'kind'>): boolean => session.kind === 'claude' || session.kind === 'gemini' || session.kind === 'grok' || session.kind === 'cursor';
