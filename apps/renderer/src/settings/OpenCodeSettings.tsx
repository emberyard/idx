import { CLI_PATH, OPENCODE_CLI } from '#config';
import { useState } from 'react';
import type { CursorCheck } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import type { CliSpec } from './CliPathField';
import { SwitchRow } from './row';

const SOURCE: Record<NonNullable<CursorCheck['source']>, string> = {
  setting: 'this setting', env: OPENCODE_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function opencodeStatusLine(c: CursorCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, OPENCODE_CLI.notFoundMessage);
  return `OpenCode ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'})`;
}

/** Settings > More CLIs > OpenCode, ticket 1165. The check runs `opencode --version`; it never logs in. */
export const OPENCODE_SPEC: CliSpec<CursorCheck> = {
  id: 'opencode', pathKey: 'opencodePath', maxLength: OPENCODE_CLI.pathMaxLength, statusTestId: 'opencode-path-status',
  check: (client, p) => client.call('opencode.check', p ?? {}), statusLine: opencodeStatusLine,
  notFound: OPENCODE_CLI.notFoundMessage, detectFailed: "Couldn't detect OpenCode",
};

/** The "Offer in the CLI picker" switch. It writes `opencodeEnabled` and nothing else. */
export function OpenCodeSettingsRows() {
  return <SwitchRow k="opencodeEnabled" />;
}

/** Settings section: one custom provider written into OpenCode's config. The key field is a variable name. */
export function OpenCodeCustomForm() {
  const client = useClient();
  const C = OPENCODE_CLI.custom;
  const listed = useAsync(() => client.call('opencode.providers', {}), []);
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [modelId, setModelId] = useState('');
  const [modelName, setModelName] = useState('');
  const [context, setContext] = useState('');
  const [keyEnv, setKeyEnv] = useState('');
  const [note, setNote] = useState('');
  const save = async () => {
    const parsed = context.trim() === '' ? undefined : Number(context);
    const r = await client.call('opencode.saveProvider', { id, name, baseUrl, modelId, modelName, ...(parsed !== undefined && Number.isFinite(parsed) ? { context: parsed } : {}), ...(keyEnv.trim() !== '' ? { keyEnv: keyEnv.trim() } : {}) });
    setNote(r.ok ? 'Saved. The model list will refresh.' : r.error ?? C.errors.write);
    if (r.ok) listed.retry();
  };
  return (
    <div className="mt-2 flex w-full max-w-settings-field flex-col gap-1" data-testid="opencode-custom">
      <p className="text-sm text-foreground">{C.heading}</p>
      <p className="text-xs text-muted-foreground">{C.hint}</p>
      <input aria-label={C.providerId} placeholder={C.providerId} value={id} maxLength={C.idMax} onChange={(e) => setId(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" />
      <input aria-label={C.providerName} placeholder={C.providerName} value={name} maxLength={C.nameMax} onChange={(e) => setName(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" />
      <input aria-label={C.baseUrl} placeholder={C.baseUrl} value={baseUrl} maxLength={C.urlMax} onChange={(e) => setBaseUrl(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" spellCheck={false} />
      <input aria-label={C.modelId} placeholder={C.modelId} value={modelId} maxLength={C.modelMax} onChange={(e) => setModelId(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" spellCheck={false} />
      <input aria-label={C.modelName} placeholder={C.modelName} value={modelName} maxLength={C.nameMax} onChange={(e) => setModelName(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" />
      <input aria-label={C.context} placeholder={C.context} value={context} onChange={(e) => setContext(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" inputMode="numeric" />
      <input aria-label={C.keyEnv} placeholder={C.keyEnv} value={keyEnv} maxLength={C.envMax} onChange={(e) => setKeyEnv(e.target.value)} className="rounded-sm border border-border bg-background px-2 py-1 text-sm" spellCheck={false} />
      <button type="button" className="self-start rounded-sm border border-border px-2 py-1 text-sm" onClick={() => void save()}>{C.save}</button>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {listed.data ? <p className="text-xs text-muted-foreground">{listed.data.providers.map((p) => `${p.name} (${p.models.length})`).join(', ') || listed.data.path}</p> : null}
    </div>
  );
}
