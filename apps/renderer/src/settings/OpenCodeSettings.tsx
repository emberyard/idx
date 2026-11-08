import { CLI_PATH, OPENCODE_CLI } from '#config';
import { useState } from 'react';
import type { CursorCheck } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { toast } from '../ui';
import { CliPathField } from './CliPathField';

const SOURCE: Record<NonNullable<CursorCheck['source']>, string> = {
  setting: 'this setting', env: OPENCODE_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function opencodeStatusLine(c: CursorCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, OPENCODE_CLI.notFoundMessage);
  return `OpenCode ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'})`;
}

/** Settings > CLIs > OpenCode. The path is always shown. The check runs `opencode --version`; it never logs in. */
export function OpenCodeSettingsRows() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => client.call('opencode.check', {}), [nonce]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const saved = settings.data?.opencodePath ?? '';
  const value = draft ?? saved;
  const set = (patch: { opencodePath?: string }) => client.call('settings.set', patch).then(settings.retry, (e: unknown) => {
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
    <CliPathField label={OPENCODE_CLI.settings.pathLabel} description={OPENCODE_CLI.settings.pathHint(OPENCODE_CLI.binaryNames[0]!)}
      inputLabel={OPENCODE_CLI.settings.pathLabel} placeholder="Automatic" maxLength={OPENCODE_CLI.pathMaxLength} value={value}
      disabled={settings.status !== 'ready' && settings.data === null} detecting={detecting}
      onChange={setDraft} onBlur={() => { if (draft !== null) void save(draft); }} onDetect={() => void detect()}
      statusTestId="opencode-path-status" found={c ? c.found : undefined} warn={!!c && !c.found}
      status={check.status === 'loading' && !c ? 'Checking…' : c ? opencodeStatusLine(c) : check.error ?? ''}
      extra={<OpenCodeCustomForm />} />
  );
}

/** Settings section: one custom provider written into OpenCode's config. The key field is a variable name. */
function OpenCodeCustomForm() {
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
