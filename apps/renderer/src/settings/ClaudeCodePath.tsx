import { CLAUDE_CLI, CLI_PATH } from '#config';
import type { ClaudeCheck, ShellEnvStatus } from '../host/rpc';
import type { CliSpec } from './CliPathField';
import { checkProblem } from '../claude/ClaudeSetupNotice';

const SOURCE: Record<NonNullable<ClaudeCheck['source']>, string> = {
  setting: 'this setting', env: 'IDX_CLAUDE_PATH', 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function claudeStatusLine(c: ClaudeCheck): string {
  if (!c.found) return checkProblem(c) ?? CLI_PATH.onTheField(c.error, CLAUDE_CLI.notFoundMessage);
  const who = `Claude Code ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'})`;
  const auth = c.signedIn === true ? ' · signed in' : c.signedIn === false ? ' · not signed in' : '';
  const ignored = c.ignoredPath ? ` — ${c.ignoredPath} is not an executable, so it was skipped.` : '';
  return `${who}${auth}${ignored}`;
}

/** Where the PATH every chat, terminal and tool gets came from (Dock launch fix). */
export function shellEnvLine(e: ShellEnvStatus): string {
  const how = e.source === 'login-shell'
    ? `from your login shell (${e.shell}, ${Math.round(e.durationMs)} ms)`
    : `${e.shell} ${e.timedOut ? 'timed out' : 'failed'}${e.error ? ` (${e.error})` : ''}; using the usual install folders`;
  return `Tools PATH ${how}`;
}

/**
 * ticket 47, ticket 1165: the Claude card's path line. Empty = find it automatically (shell PATH, then the usual install locations). Detect (card menu) fills in
 * what the app finds on its own; the line under the field always says what will actually run. "Refresh login shell" and the Tools PATH list moved to Diagnostics.
 */
export const CLAUDE_SPEC: CliSpec<ClaudeCheck> = {
  id: 'claude', pathKey: 'claudePath', maxLength: CLAUDE_CLI.pathMaxLength, statusTestId: 'claude-path-status',
  check: (client, p) => client.call('claude.check', p ?? {}), statusLine: claudeStatusLine,
  notFound: CLAUDE_CLI.notFoundMessage, detectFailed: "Couldn't detect Claude Code",
};
