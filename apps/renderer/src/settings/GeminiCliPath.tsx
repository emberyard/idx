import { CLI_PATH, GEMINI_AUTH_LABELS, GEMINI_CLI } from '#config';
import { productName } from '../lib/productName';
import { useState } from 'react';
import type { GeminiCheck } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { Button, Input, toast } from '../ui';
import { Row } from './parts';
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
 * Gemini parity: Settings ▸ General ▸ Gemini CLI, the sibling of Claude Code's path. Empty = find it automatically.
 * Detect fills in what the app finds on its own; the line below always says what will actually run.
 */
export function GeminiCliPath() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => client.call('gemini.check', {}), [nonce]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const saved = settings.data?.geminiPath ?? '';
  const value = draft ?? saved;
  const save = async (path: string) => {
    const next = path.trim();
    if (next !== saved) {
      await client.call('settings.set', { geminiPath: next }).then(settings.retry, (e: unknown) => {
        toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
      });
    }
    setDraft(null);
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await client.call('gemini.check', { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: GEMINI_CLI.notFoundMessage, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: "Couldn't detect the Gemini CLI", description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  const c = check.data;
  return (
    <Row label="Gemini CLI" description={`The ${GEMINI_CLI.binaryName} command ${productName()} runs for Gemini accounts. Leave empty to find it automatically.`}>
      <div className="flex w-full max-w-settings-field flex-col items-end gap-1">
        <div className="flex w-full items-center gap-2">
          <Input aria-label="Gemini CLI path" placeholder="Automatic" spellCheck={false} maxLength={GEMINI_CLI.pathMaxLength}
            className="min-w-0 flex-1 font-mono text-xs" disabled={settings.status !== 'ready' && settings.data === null} value={value}
            onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== null) void save(draft); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <Button size="sm" variant="outline" disabled={detecting} onClick={() => void detect()}>{detecting ? 'Detecting…' : 'Detect'}</Button>
        </div>
        <p role="status" data-testid="gemini-path-status" data-found={c ? String(c.found) : undefined}
          className={c && !c.found ? 'text-xs text-warning-foreground' : 'text-xs text-muted-foreground'}>
          {check.status === 'loading' && !c ? 'Checking…' : c ? geminiStatusLine(c) : check.error ?? ''}
        </p>
      </div>
    </Row>
  );
}
