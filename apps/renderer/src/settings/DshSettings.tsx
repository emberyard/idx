import { CLI_PATH, DSH_CLI } from '#config';
import { useState } from 'react';
import type { DshCheck } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { toast } from '../ui';
import { CliPathField } from './CliPathField';

/** One line under the field: what will run, or why it can't; then whether a DeepSeek key is in sight (its content is never read). */
export function dshStatusLine(c: DshCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, DSH_CLI.notFoundMessage);
  return `DeepSeek Harness ${c.version ?? ''} at ${c.path ?? ''} · ${c.keyFound ? DSH_CLI.settings.keyFound : DSH_CLI.settings.keyMissing}`;
}

/** Settings ▸ CLIs ▸ DeepSeek Harness. The path is always shown. A missing key is said on the status line. */
export function DshSettings() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => client.call('dsh.check', {}), [nonce]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const saved = settings.data?.dshPath ?? '';
  const failed = (e: unknown) => toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
  const save = async (path: string) => {
    const next = path.trim();
    if (next !== saved) await client.call('settings.set', { dshPath: next }).then(settings.retry, failed);
    setDraft(null);
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await client.call('dsh.check', { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: DSH_CLI.notFoundMessage, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: "Couldn't detect DeepSeek Harness", description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  const c = check.data;
  return (
    <>
      <CliPathField label="DeepSeek Harness path" description={`The ${DSH_CLI.binaryNames[0]} command used for DeepSeek Harness chats. Leave empty to find it automatically. ${DSH_CLI.previewWarning}`}
        inputLabel="DeepSeek Harness path" placeholder="Automatic" maxLength={DSH_CLI.pathMaxLength} value={draft ?? saved}
        disabled={settings.status !== 'ready' && settings.data === null} detecting={detecting}
        onChange={setDraft} onBlur={() => { if (draft !== null) void save(draft); }} onDetect={() => void detect()}
        statusTestId="dsh-path-status" found={c ? c.found : undefined} warn={!!c && (!c.found || !c.keyFound)}
        status={check.status === 'loading' && !c ? 'Checking…' : c ? dshStatusLine(c) : check.error ?? ''} />
    </>
  );
}
