import { cn } from '../lib/cn';
import { CLAUDE_CLI, CLI_PATH } from '#config';
import { productName } from '../lib/productName';
import { useState } from 'react';
import type { ClaudeCheck, ShellEnvStatus } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useAsync } from '../lib/useAsync';
import { Button, Fold, Input, toast } from '../ui';
import { Row } from './parts';
import { checkProblem } from '../claude/ClaudeSetupNotice';

const SOURCE: Record<NonNullable<ClaudeCheck['source']>, string> = {
  setting: 'this setting', env: 'IDX_CLAUDE_PATH', 'login-shell': 'your shell PATH', common: 'a standard install location',
};

/** One line under the field: what will run, or why it can't. */
export function claudeStatusLine(c: ClaudeCheck): string {
  if (!c.found) return checkProblem(c) ?? CLI_PATH.onTheField(c.error, CLAUDE_CLI.notFoundMessage);
  const who = `Claude Code ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'})`;
  const auth = c.signedIn === true ? ' · signed in' : c.signedIn === false ? ' · not signed in' : '';
  const ignored = c.ignoredPath ? ` — ${c.ignoredPath} is not an executable, so it was skipped.` : '';
  return `${who}${auth}${ignored}`;
}

/** Where the PATH every chat, terminal and tool gets came from (Dock launch fix). */
export function shellEnvLine(e: ShellEnvStatus): string {
  const how = e.source === 'login-shell'
    ? `from your login shell (${e.shell}, ${Math.round(e.durationMs)} ms)`
    : `${e.shell} ${e.timedOut ? 'timed out' : 'failed'}${e.error ? ` (${e.error})` : ''}; using the usual install folders`;
  return `Tools PATH ${how}`;
}

/**
 * ticket 47: Settings ▸ General ▸ Claude Code. Empty = find it automatically (shell PATH, then the usual install
 * locations). Detect fills in what the app finds on its own; the line below always says what will actually run.
 */
export function ClaudeCodePath() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), []);
  const [nonce, setNonce] = useState(0);
  const check = useAsync(() => client.call('claude.check', {}), [nonce]);
  const [draft, setDraft] = useState<string | null>(null);
  const [detecting, setDetecting] = useState(false);
  const shellEnv = useAsync(() => client.call('shellEnv.status', {}), []);
  const [env, setEnv] = useState<ShellEnvStatus | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      setEnv(await client.call('shellEnv.refresh', {}));
      setNonce((n) => n + 1);
    } catch (err) {
      toast({ title: "Couldn't refresh the shell environment", description: errorMessage(err), tone: 'error' });
    } finally {
      setRefreshing(false);
    }
  };
  const shell = env ?? shellEnv.data ?? null;
  const saved = settings.data?.claudePath ?? '';
  const value = draft ?? saved;
  const save = async (path: string) => {
    const next = path.trim();
    if (next !== saved) {
      await client.call('settings.set', { claudePath: next }).then(settings.retry, (e: unknown) => {
        toast({ title: "Setting wasn't saved", description: errorMessage(e), tone: 'error' });
      });
    }
    setDraft(null);
    setNonce((n) => n + 1);
  };
  const detect = async () => {
    setDetecting(true);
    try {
      const found = await client.call('claude.check', { ignoreSetting: true });
      if (found.found && found.path) await save(found.path);
      else toast({ title: CLAUDE_CLI.notFoundMessage, description: `Looked in ${found.tried.length} places.`, tone: 'warning' });
    } catch (e) {
      toast({ title: "Couldn't detect Claude Code", description: errorMessage(e), tone: 'error' });
    } finally {
      setDetecting(false);
    }
  };
  const c = check.data;
  return (
    <Row label="Claude Code" description={`The claude command ${productName()} runs. Leave empty to find it automatically.`}>
      <div className="flex w-full max-w-settings-field flex-col items-end gap-1">
        <div className="flex w-full items-center gap-2">
          <Input aria-label="Claude Code path" placeholder="Automatic" spellCheck={false} maxLength={CLAUDE_CLI.pathMaxLength}
            className="min-w-0 flex-1 font-mono text-xs" disabled={settings.status !== 'ready' && settings.data === null} value={value}
            onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== null) void save(draft); }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <Button size="sm" variant="outline" disabled={detecting} onClick={() => void detect()}>{detecting ? 'Detecting…' : 'Detect'}</Button>
          <Button size="sm" variant="outline" disabled={refreshing} title="Re-read PATH and other settings from your login shell"
            onClick={() => void refresh()}>{refreshing ? 'Refreshing…' : 'Refresh'}</Button>
        </div>
        <p role="status" data-testid="claude-path-status" data-found={c ? String(c.found) : undefined}
          className={c && !c.found ? 'text-xs text-warning-foreground' : 'text-xs text-muted-foreground'}>
          {check.status === 'loading' && !c ? 'Checking…' : c ? claudeStatusLine(c) : check.error ?? ''}
        </p>
        {shell && (
          // ticket 82: the PATH (often 1000+ characters) is one click away, one entry per line in a capped scroll well,
          // instead of a wall of wrapped text that pushed the row's label to the middle of the page.
          <div data-testid="shell-env-status" data-source={shell.source} className="w-full text-xs">
            <Fold id="shell-env-path" label={<span className="min-w-0 truncate">{shellEnvLine(shell)}</span>} className="w-full"
              headerClassName={cn('min-h-control-xs w-auto text-xs', shell.source === 'fallback' ? 'text-warning-foreground' : 'text-muted-foreground hover:text-foreground')}
              panelClassName="ml-6">
              <pre aria-label="Tools PATH" className="mt-1 max-h-licence-text-max overflow-auto rounded-lg border border-border bg-well p-2 font-mono text-2xs text-well-foreground">
                {shell.path.split(':').join('\n')}
              </pre>
            </Fold>
          </div>
        )}
      </div>
    </Row>
  );
}
