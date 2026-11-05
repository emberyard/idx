import { CLI_PATH, OPENCODE_CLI } from '#config';
import { useState } from 'react';
import type { CursorCheck } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Switch, toast } from '../ui';
import { Row } from './parts';
import { CliPathField } from './CliPathField';

const SOURCE: Record<NonNullable<CursorCheck['source']>, string> = {
  setting: 'this setting', env: OPENCODE_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function opencodeStatusLine(c: CursorCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, OPENCODE_CLI.notFoundMessage);
  return `OpenCode ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'})`;
}

/**
 * Settings > CLIs > OpenCode. The switch is off until the user turns it on; only then is OpenCode offered in the CLI picker. The path
 * row appears with it. The check runs `opencode --version`; it never logs in.
 */
export function OpenCodeSettingsRows() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const on = settings.data?.opencodeEnabled === true;
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => (on ? client.call('opencode.check', {}) : Promise.resolve(null)), [nonce, on]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const saved = settings.data?.opencodePath ?? '';
  const value = draft ?? saved;
  const set = (patch: { opencodeEnabled?: boolean; opencodePath?: string }) => client.call('settings.set', patch).then(settings.retry, (e: unknown) => {
    toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
  });
  const save = async (path: string) => {
    const next = path.trim();
    if (next !== saved) await set({ opencodePath: next });
    setDraft(null);
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await client.call('opencode.check', { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: OPENCODE_CLI.notFoundMessage, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: "Couldn't detect OpenCode", description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  const c = check.data;
  return (
    <>
      <Row label={OPENCODE_CLI.settings.switchLabel} description={OPENCODE_CLI.settings.switchHint}>
        <Switch aria-label={OPENCODE_CLI.settings.switchLabel} checked={on} disabled={settings.status !== 'ready'} onChange={(e) => { void set({ opencodeEnabled: e.target.checked }); }} />
      </Row>
      {on ? (
        <CliPathField label={OPENCODE_CLI.settings.pathLabel} description={OPENCODE_CLI.settings.pathHint(OPENCODE_CLI.binaryNames[0]!)}
          inputLabel={OPENCODE_CLI.settings.pathLabel} placeholder="Automatic" maxLength={OPENCODE_CLI.pathMaxLength} value={value}
          disabled={settings.status !== 'ready' && settings.data === null} detecting={detecting}
          onChange={setDraft} onBlur={() => { if (draft !== null) void save(draft); }} onDetect={() => void detect()}
          statusTestId="opencode-path-status" found={c ? c.found : undefined} warn={!!c && !c.found}
          status={check.status === 'loading' && !c ? 'Checking…' : c ? opencodeStatusLine(c) : check.error ?? ''} />
      ) : null}
    </>
  );
}
