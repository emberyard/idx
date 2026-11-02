import { CLI_PATH, GROK_CLI, GROK_CONTEXT, GROK_START, grokContextWindow } from '#config';
import { productName } from '../lib/productName';
import { useState } from 'react';
import type { GrokCheck } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { agentChoiceOf } from '../store/profiles';
import { grokEffortChoices, rememberGrokModels } from '../store/grokStart';
import { effortLabel } from '../composer/ChatOptionsPickers';
import { usePrefs } from '../theme/prefs';
import { ChevronDown } from 'lucide-react';
import { Button, DropdownMenu, Input, Switch, toast } from '../ui';
import { Row } from './parts';

const SOURCE: Record<NonNullable<GrokCheck['source']>, string> = {
  setting: 'this setting', env: GROK_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};
const AUTH: Record<GrokCheck['auth'], string> = { 'api-key': 'XAI_API_KEY is set', login: 'a saved Grok login was found', none: 'no saved login found (run `grok` once in a terminal)' };

/** One line under the field: what will run, or why it can't. */
export function grokStatusLine(c: GrokCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, GROK_CLI.notFoundMessage);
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
      <Switch aria-label={GROK_CLI.claudeSetupLabel} checked={on} disabled={settings.status !== 'ready'}
        onChange={(e) => {
          void client.call('settings.set', { grokUseClaudeSetup: e.target.checked }).then(settings.retry, (err: unknown) => {
            toast({ title: "Setting wasn't saved", description: errorMessage(err), tone: 'error' });
          });
        }} />
    </Row>
  );
}

/**
 * ticket 499: Settings ▸ General ▸ the model and effort a new Grok chat starts on. The lists are what Grok reported on its last run in this
 * app (it lists them only once it has run; nothing is started to ask). A project can pin its own from the project menu.
 */
export function GrokStartRows() {
  const client = useClient();
  const prefs = usePrefs();
  const grokId = useIdx((s) => s.profiles.find((p) => agentChoiceOf(p) === 'grok')?.id);
  const models = useAsync(async () => {
    if (!grokId) return [];
    const r = await client.call('account.models', { id: grokId }).catch(() => null);
    const list = r?.models ?? [];
    rememberGrokModels(list);
    return list;
  }, [grokId]);
  const list = models.data ?? [];
  const model = prefs.grokStart.model;
  const modelName = model === null ? GROK_START.cliDefault : list.find((m) => m.value === model)?.displayName ?? model;
  const levels = grokEffortChoices(list, model);
  const effort = prefs.grokStart.effort;
  const set = (change: Partial<typeof prefs.grokStart>) => prefs.update({ grokStart: { ...prefs.grokStart, ...change } });
  return (
    <>
      <Row label={GROK_START.modelLabel} description={list.length === 0 ? GROK_START.notListed : GROK_START.hint}>
        <DropdownMenu label={GROK_START.modelLabel} align="end"
          entries={[
            { kind: 'item', id: 'default', label: GROK_START.cliDefault, checked: model === null, onSelect: () => set({ model: null }) },
            ...list.map((m) => ({ kind: 'item' as const, id: m.value, label: m.displayName, ...(m.description ? { description: m.description } : {}), checked: m.value === model, onSelect: () => set({ model: m.value }) })),
          ]}
          trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${GROK_START.modelLabel}: ${modelName}`}>{modelName}<ChevronDown /></Button>} />
      </Row>
      <Row label={GROK_START.effortLabel} description={levels.length === 0 ? GROK_START.notListed : undefined}>
        <DropdownMenu label={GROK_START.effortLabel} align="end"
          entries={[
            { kind: 'item', id: 'default', label: GROK_START.cliDefault, checked: effort === null, onSelect: () => set({ effort: null }) },
            ...levels.map((l) => ({ kind: 'item' as const, id: l.id, label: l.label, description: l.help, checked: l.id === effort, onSelect: () => set({ effort: l.id }) })),
          ]}
          trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${GROK_START.effortLabel}: ${effort === null ? GROK_START.cliDefault : effortLabel(effort)}`}>{effort === null ? GROK_START.cliDefault : effortLabel(effort)}<ChevronDown /></Button>} />
      </Row>
      <Row label={GROK_CONTEXT.settingLabel} description={GROK_CONTEXT.hint}>
        <DropdownMenu label={GROK_CONTEXT.settingLabel} align="end"
          entries={GROK_CONTEXT.windows.map((w) => ({
            kind: 'item' as const, id: String(w), label: GROK_CONTEXT.labels[w], checked: grokContextWindow(prefs.grokContextWindow) === w,
            onSelect: () => prefs.update({ grokContextWindow: w }),
          }))}
          trigger={(p) => <Button {...p} variant="outline" size="sm" aria-label={`${GROK_CONTEXT.settingLabel}: ${GROK_CONTEXT.labels[grokContextWindow(prefs.grokContextWindow)]}`}>{GROK_CONTEXT.labels[grokContextWindow(prefs.grokContextWindow)]}<ChevronDown /></Button>} />
      </Row>
    </>
  );
}
