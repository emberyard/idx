import { GROK_CLI } from '#config';
import { productName } from '../lib/productName';
import { useState } from 'react';
import type { GrokCheck } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Check, Input, toast } from '../ui';
import { Row } from './parts';

const SOURCE: Record<NonNullable<GrokCheck['source']>, string> = {
  setting: 'this setting', env: GROK_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};
const AUTH: Record<GrokCheck['auth'], string> = { 'api-key': 'XAI_API_KEY is set', login: 'a saved Grok login was found', none: 'no saved login found (run `grok` once in a terminal)' };

/** One line under the field: what will run, or why it can't. */
export function grokStatusLine(c: GrokCheck): string {
  if (!c.found) return `${c.error ?? GROK_CLI.notFoundMessage}`;
  return `Grok ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'}) · ${AUTH[c.auth]}`;
}

/**
 * ticket 458: Settings ▸ General ▸ Grok, the sibling of the Gemini CLI path. Empty = find it automatically. Detect fills in what the
 * app finds on its own. The check only runs `grok --version` and looks for the saved login file (never opens it).
 */
export function GrokCliPath() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => client.call('grok.check', {}), [nonce]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const saved = settings.data?.grokPath ?? '';
  const value = draft ?? saved;
  const save = async (path: string) => {
    const next = path.trim();
    if (next !== saved) {
      await client.call('settings.set', { grokPath: next }).then(settings.retry, (e: unknown) => {
        toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
      });
    }
    setDraft(null);
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await client.call('grok.check', { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: GROK_CLI.notFoundMessage, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: "Couldn't detect Grok", description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  const c = check.data;
  return (
    <Row label="Grok" description={`The ${GROK_CLI.binaryName} command ${productName()} runs for Grok chats. Leave empty to find it automatically. ${GROK_CLI.privacyNote}`}>
      <div className="flex w-full max-w-settings-field flex-col items-end gap-1">
        <div className="flex w-full items-center gap-2">
          <Input aria-label="Grok path" placeholder="Automatic" spellCheck={false} maxLength={GROK_CLI.pathMaxLength}
            className="min-w-0 flex-1 font-mono text-xs" disabled={settings.status !== 'ready' && settings.data === null} value={value}
            onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== null) void save(draft); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <Button size="sm" variant="outline" disabled={detecting} onClick={() => void detect()}>{detecting ? 'Detecting…' : 'Detect'}</Button>
        </div>
        <p role="status" data-testid="grok-path-status" data-found={c ? String(c.found) : undefined}
          className={c && !c.found ? 'text-xs text-warning-foreground' : 'text-xs text-muted-foreground'}>
          {check.status === 'loading' && !c ? 'Checking…' : c ? grokStatusLine(c) : check.error ?? ''}
        </p>
      </div>
    </Row>
  );
}

/** Ticket 458: whether Grok chats also load the user's Claude Code MCP servers, skills and hooks. Off by default (lean). */
export function GrokClaudeSetupRow() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const on = settings.data?.grokUseClaudeSetup === true;
  return (
    <Row label={GROK_CLI.claudeSetupLabel} description={GROK_CLI.claudeSetupHint}>
      <Check aria-label={GROK_CLI.claudeSetupLabel} checked={on} disabled={settings.status !== 'ready'}
        onChange={(e) => {
          void client.call('settings.set', { grokUseClaudeSetup: e.target.checked }).then(settings.retry, (err: unknown) => {
            toast({ title: "Setting wasn't saved", description: errorMessage(err), tone: 'error' });
          });
        }} />
    </Row>
  );
}
