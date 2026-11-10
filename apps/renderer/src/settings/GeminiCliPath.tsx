import { CLI_PATH, GEMINI_AUTH_LABELS, GEMINI_CLI } from '#config';
import type { GeminiCheck } from '../host/rpc';
import type { CliSpec } from './CliPathField';
import { GEMINI_AGY_NOTE, geminiCheckProblem } from '../gemini/GeminiSetupNotice';

const SOURCE: Record<NonNullable<GeminiCheck['source']>, string> = {
  setting: 'this setting', env: GEMINI_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function geminiStatusLine(c: GeminiCheck): string {
  if (!c.found) return [geminiCheckProblem(c) ?? CLI_PATH.onTheField(c.error, GEMINI_CLI.notFoundMessage), c.agyFound ? GEMINI_AGY_NOTE : ''].filter(Boolean).join(' ');
  const who = `Gemini CLI ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'})`;
  const ignored = c.ignoredPath ? ` — ${c.ignoredPath} is not an executable, so it was skipped.` : '';
  return `${who} · ${GEMINI_AUTH_LABELS[c.auth]}${ignored}`;
}

/**
 * Gemini parity, ticket 1165: the Gemini card's path line, the sibling of Claude Code's. Empty = find it automatically. Detect (card menu) fills in what the
 * app finds on its own; the line below always says what will actually run.
 */
export const GEMINI_SPEC: CliSpec<GeminiCheck> = {
  id: 'gemini', pathKey: 'geminiPath', maxLength: GEMINI_CLI.pathMaxLength, statusTestId: 'gemini-path-status',
  check: (client, p) => client.call('gemini.check', p ?? {}), statusLine: geminiStatusLine,
  notFound: GEMINI_CLI.notFoundMessage, detectFailed: "Couldn't detect the Gemini CLI",
};
