import { CLI_PATH, GROK_CLI, GROK_CONTEXT, GROK_START, grokContextWindow } from '#config';
import type { GrokCheck } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { agentChoiceOf } from '../store/profiles';
import { grokEffortChoices, rememberGrokModels } from '../store/grokStart';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import type { CliSpec } from './CliPathField';
import { type Encoding, SelectRow, SwitchRow } from './row';

const SOURCE: Record<NonNullable<GrokCheck['source']>, string> = {
  setting: 'this setting', env: GROK_CLI.envPath, 'login-shell': 'your shell PATH', common: 'a standard install location',
};
const AUTH: Record<GrokCheck['auth'], string> = { 'api-key': 'XAI_API_KEY is set', login: 'a saved Grok login was found', none: 'no saved login found (run `grok` once in a terminal)' };

/** One line under the field: what will run, or why it can't. */
export function grokStatusLine(c: GrokCheck): string {
  if (!c.found) return CLI_PATH.onTheField(c.error, GROK_CLI.notFoundMessage);
  return `Grok ${c.version ?? ''} at ${c.path ?? ''} (from ${c.source ? SOURCE[c.source] : 'auto-detect'}) · ${AUTH[c.auth]}`;
}

/** ticket 458, ticket 1165: the Grok card's path line. Empty = find it automatically. The check only runs `grok --version` and looks for the saved login file (never opens it). */
export const GROK_SPEC: CliSpec<GrokCheck> = {
  id: 'grok', pathKey: 'grokPath', maxLength: GROK_CLI.pathMaxLength, statusTestId: 'grok-path-status',
  check: (client, p) => client.call('grok.check', p ?? {}), statusLine: grokStatusLine,
  notFound: GROK_CLI.notFoundMessage, detectFailed: "Couldn't detect Grok",
};

/** Ticket 458: whether Grok chats also load the user's Claude Code MCP servers, skills and hooks. Off by default (lean). Behind the Grok card's More. */
export function GrokClaudeSetupRow() {
  const client = useClient();
  const installed = useAsync(() => client.call('grok.check', {}), []);
  // Absent on this Mac: the path row already says so. These choices apply once it is installed.
  if (installed.data && !installed.data.found) return null;
  return <SwitchRow k="grokUseClaudeSetup" more={GROK_CLI.claudeSetupHint} />;
}

const MODEL: Encoding<string> = { read: (raw) => (typeof raw === 'string' ? raw : ''), write: (v) => (v === '' ? null : v), default: '' };
const WINDOW: Encoding<string> = { read: (raw) => String(grokContextWindow(raw as number | null | undefined)), write: (v) => Number(v), default: String(grokContextWindow(DEFAULT_PREFS.grokContextWindow)) };

/**
 * ticket 499, ticket 1165: the model and effort a new Grok chat starts on, and its context window (behind the Grok card's More). The lists are what Grok reported
 * on its last run in this app (it lists them only once it has run; nothing is started to ask). A project can pin its own from the project menu.
 * The write is the one it always was: `grokStart` as a whole, `grokContextWindow` as a number.
 */
export function GrokStartRows() {
  const client = useClient();
  const installed = useAsync(() => client.call('grok.check', {}), []);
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
  const levels = grokEffortChoices(list, model);
  const set = (change: Partial<typeof prefs.grokStart>) => prefs.update({ grokStart: { ...prefs.grokStart, ...change } });
  if (installed.data && !installed.data.found) return null;
  return (
    <>
      <SelectRow<string> k="grokStart.model" enc={MODEL} more={list.length === 0 ? GROK_START.notListed : GROK_START.hint}
        options={[{ value: '', label: GROK_START.cliDefault }, ...list.map((m) => ({ value: m.value, label: m.displayName }))]} onChange={(v) => set({ model: v === '' ? null : v })} />
      <SelectRow<string> k="grokStart.effort" enc={MODEL}
        options={[{ value: '', label: GROK_START.cliDefault }, ...levels.map((l) => ({ value: l.id, label: l.label }))]} onChange={(v) => set({ effort: v === '' ? null : v as typeof prefs.grokStart.effort })} />
      <SelectRow<string> k="grokContextWindow" enc={WINDOW} more={GROK_CONTEXT.hint}
        options={GROK_CONTEXT.windows.map((w) => ({ value: String(w), label: GROK_CONTEXT.labels[w] }))} onChange={(v) => prefs.update({ grokContextWindow: Number(v) as typeof prefs.grokContextWindow })} />
    </>
  );
}
