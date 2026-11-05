import { CLI_PATH, KIMI_CLI } from '#config';
import { useState } from 'react';
import type { CursorCheck } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Switch, toast } from '../ui';
import { Row } from './parts';
import { CliPathField } from './CliPathField';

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
 * IDX-969: Settings > CLIs > Kimi Code. The switch is off until the user turns it on; only then is Kimi offered in the CLI picker. The path
 * row appears with it. The check runs `kimi --version` and looks for a saved sign-in (presence only); it never logs in.
 */
export function KimiSettingsRows() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const on = settings.data?.kimiEnabled === true;
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => (on ? client.call('kimi.check', {}) : Promise.resolve(null)), [nonce, on]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const saved = settings.data?.kimiPath ?? '';
  const value = draft ?? saved;
  const set = (patch: { kimiEnabled?: boolean; kimiPath?: string }) => client.call('settings.set', patch).then(settings.retry, (e: unknown) => {
    toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
  });
  const save = async (path: string) => {
    const next = path.trim();
    if (next !== saved) await set({ kimiPath: next });
    setDraft(null);
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await client.call('kimi.check', { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: KIMI_CLI.notFoundMessage, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: "Couldn't detect Kimi", description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  const c = check.data;
  return (
    <>
      <Row label={KIMI_CLI.settings.switchLabel} description={KIMI_CLI.settings.switchHint}>
        <Switch aria-label={KIMI_CLI.settings.switchLabel} checked={on} disabled={settings.status !== 'ready'} onChange={(e) => { void set({ kimiEnabled: e.target.checked }); }} />
      </Row>
      {on ? (
        <CliPathField label={KIMI_CLI.settings.pathLabel} description={KIMI_CLI.settings.pathHint(KIMI_CLI.binaryNames[0]!)}
          inputLabel={KIMI_CLI.settings.pathLabel} placeholder="Automatic" maxLength={KIMI_CLI.pathMaxLength} value={value}
          disabled={settings.status !== 'ready' && settings.data === null} detecting={detecting}
          onChange={setDraft} onBlur={() => { if (draft !== null) void save(draft); }} onDetect={() => void detect()}
          statusTestId="kimi-path-status" found={c ? c.found : undefined} warn={!!c && !c.found}
          status={check.status === 'loading' && !c ? 'Checking…' : c ? kimiStatusLine(c) : check.error ?? ''} />
      ) : null}
    </>
  );
}
