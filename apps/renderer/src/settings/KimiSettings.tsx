import { CLI_PATH, KIMI_CLI } from '#config';
import type { CursorCheck } from '../host/rpc';
import type { CliSpec } from './CliPathField';
import { SwitchRow } from './row';

const SOURCE: Record<NonNullable<CursorCheck['source']>, string> = {
  setting: 'this setting', env: KIMI_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function kimiStatusLine(c: CursorCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, KIMI_CLI.notFoundMessage);
  const auth = c.signedIn === true ? 'signed in' : c.signedIn === false ? 'not signed in (run `kimi login` in a terminal)' : 'sign-in not checked';
  return `Kimi ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'}) · ${auth}`;
}

/**
 * Settings > More CLIs > Kimi, ticket 1165. The path is the same as Claude's: the check runs `kimi --version` and looks for a saved sign-in (presence only); it
 * never logs in. Kimi is offered in the CLI picker only when its switch is on (off until then, as it always was).
 */
export const KIMI_SPEC: CliSpec<CursorCheck> = {
  id: 'kimi', pathKey: 'kimiPath', maxLength: KIMI_CLI.pathMaxLength, statusTestId: 'kimi-path-status',
  check: (client, p) => client.call('kimi.check', p ?? {}), statusLine: kimiStatusLine,
  notFound: KIMI_CLI.notFoundMessage, detectFailed: "Couldn't detect Kimi",
};

/** The "Offer in the CLI picker" switch. It writes `kimiEnabled` and nothing else. */
export function KimiSettingsRows() {
  return <><SwitchRow k="kimiEnabled" /><SwitchRow k="readKimiUsage" /></>;
}
