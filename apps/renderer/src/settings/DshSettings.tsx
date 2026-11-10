import { CLI_PATH, DSH_CLI } from '#config';
import type { DshCheck } from '../host/rpc';
import type { CliSpec } from './CliPathField';

/** One line under the field: what will run, or why it can't; then whether a DeepSeek key is in sight (its content is never read). */
export function dshStatusLine(c: DshCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, DSH_CLI.notFoundMessage);
  return `DeepSeek Harness ${c.version ?? ''} at ${c.path ?? ''} · ${c.keyFound ? DSH_CLI.settings.keyFound : DSH_CLI.settings.keyMissing}`;
}

/** Settings > More CLIs > DeepSeek Harness (in the Advanced fold), ticket 1165. Path only: `dshEnabled` has no control (wave 6 takes DSH out). A missing key is said on the status line. */
export const DSH_SPEC: CliSpec<DshCheck> = {
  id: 'dsh', pathKey: 'dshPath', maxLength: DSH_CLI.pathMaxLength, statusTestId: 'dsh-path-status',
  check: (client, p) => client.call('dsh.check', p ?? {}), statusLine: dshStatusLine, warn: (c) => !c.found || !c.keyFound,
  notFound: DSH_CLI.notFoundMessage, detectFailed: "Couldn't detect DeepSeek Harness",
};
