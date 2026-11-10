import { CLI_PATH, CURSOR_CLI } from '#config';
import type { CursorCheck } from '../host/rpc';
import type { CliSpec } from './CliPathField';

const SOURCE: Record<NonNullable<CursorCheck['source']>, string> = {
  setting: 'this setting', env: CURSOR_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function cursorStatusLine(c: CursorCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, CURSOR_CLI.notFoundMessage);
  const auth = c.signedIn === true ? 'signed in' : c.signedIn === false ? 'not signed in' : 'sign-in not checked';
  return `Cursor ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'}) · ${auth}`;
}

/** ticket 1165 (row 97): the Cursor card's path line. Empty = find it automatically. The check runs `cursor-agent --version`; it never logs in. */
export const CURSOR_SPEC: CliSpec<CursorCheck> = {
  id: 'cursor', pathKey: 'cursorPath', maxLength: CURSOR_CLI.pathMaxLength, statusTestId: 'cursor-path-status',
  check: (client, p) => client.call('cursor.check', p ?? {}), statusLine: cursorStatusLine,
  notFound: CURSOR_CLI.notFoundMessage, detectFailed: "Couldn't detect Cursor",
};
