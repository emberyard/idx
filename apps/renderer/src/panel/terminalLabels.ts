import { GEMINI_CLI } from '#config';
import { basename } from '../lib/fileUrl';
import type { TerminalTab } from '../store/store';

/** A handoff / sign-in tab is named after the CLI it runs (Gemini parity: Gemini chats hand off to `gemini`). */
function cliLabel(launch: TerminalTab['launch'], kindOf: (sessionId: string) => string | undefined): string | null {
  if (launch?.type === 'claude-handoff') return kindOf(launch.sessionId) === 'gemini' ? 'Gemini' : 'Claude';
  if (launch?.type === 'command') return basename(launch.file) === GEMINI_CLI.binaryName ? 'Gemini' : 'Claude';
  if (launch?.type === 'account-login') return launch.logout ? 'Sign out' : 'Sign in';
  return null;
}

/**
 * The project's name for a shell ("proj-greet"; a quick chat's title, never its folder id like "chat-kqn55y", ticket 59),
 * "Claude" / "Gemini" for a chat handoff; repeats get " 2", " 3"…
 */
export function terminalLabels(tabs: readonly TerminalTab[], projectName: string, kindOf: (sessionId: string) => string | undefined = () => undefined): string[] {
  const seen = new Map<string, number>();
  return tabs.map((t) => {
    const name = cliLabel(t.launch, kindOf) ?? (projectName.trim() || 'Terminal');
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} ${n}`;
  });
}
