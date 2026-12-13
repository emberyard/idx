import { CLI_PATH, GROK_CLI } from '#config';
import type { GrokCheck } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import type { CliSpec } from './CliPathField';
import { SwitchRow } from './row';

const SOURCE: Record<NonNullable<GrokCheck['source']>, string> = {
  setting: 'this setting', env: GROK_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};
const AUTH: Record<GrokCheck['auth'], string> = { 'api-key': 'XAI_API_KEY is set', login: 'a saved Grok login was found', none: 'no saved login found (run `grok` once in a terminal)' };

/** One line under the field: what will run, or why it can't. */
export function grokStatusLine(c: GrokCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, GROK_CLI.notFoundMessage);
  return `Grok ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'}) · ${AUTH[c.auth]}`;
}

/** ticket 458, ticket 1165: the Grok card's path line. Empty = find it automatically. The check only runs `grok --version` and looks for the saved login file (never opens it). */
export const GROK_SPEC: CliSpec<GrokCheck> = {
  id: 'grok', pathKey: 'grokPath', maxLength: GROK_CLI.pathMaxLength, statusTestId: 'grok-path-status',
  check: (client, p) => client.call('grok.check', p ?? {}), statusLine: grokStatusLine,
  notFound: GROK_CLI.notFoundMessage, detectFailed: "Couldn't detect Grok",
};

/** Ticket 458: whether Grok chats also load the user's Claude Code MCP servers, skills and hooks. Off by default (lean). In Agents > Advanced. */
export function GrokClaudeSetupRow() {
  const client = useClient();
  const installed = useAsync(() => client.call('grok.check', {}), []);
  // Absent on this Mac: the path row already says so. These choices apply once it is installed.
  if (installed.data && !installed.data.found) return null;
  return <SwitchRow k="grokUseClaudeSetup" more={GROK_CLI.claudeSetupHint} />;
}
