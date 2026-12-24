import { CLI_MARK } from '#config';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { plainError } from '../lib/plainError';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import type { ToolboxItemView, ToolboxStatus } from '@idx/protocol/schemas';
import { ChevronDown, TriangleAlert } from 'lucide-react';
import { agentHeld } from '@idx/protocol/config-default-on';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, Check, DropdownMenu, Fold, FoldToggle, Input, Notice, Switch, Textarea, Truncate } from '../ui';
import { Section } from './row';

type Kind = 'server' | 'skill' | 'command' | 'plugin';
const TITLES: Record<Kind, string> = { server: TOOLBOX.copy.servers, skill: TOOLBOX.copy.skills, command: TOOLBOX.copy.commands, plugin: TOOLBOX.copy.plugins };
const KIND_LABEL: Record<string, string> = { ...TITLES, memory: 'Memory' };
const MORE: Record<Kind, string> = { server: TOOLBOX.copy.serversMore, skill: TOOLBOX.copy.skillsMore, command: TOOLBOX.copy.commandsMore, plugin: TOOLBOX.copy.pluginsMore };

/**
 * Settings, Connections: one catalogue for tool servers, skills, commands and plugins.
 * The page only lists what is stored. Nothing is written into an agent until Apply.
 */
export function ToolboxCard() {
  const client = useClient();
  const sessionId = useIdx(selectActiveSessionId);
  const projectId = useIdx((s) => s.activeProjectId);
  const loaded = useAsync(
    () => client.call('toolbox.status', sessionId ? { chatId: sessionId } : {}),
    [sessionId],
  );
  const [override, setOverride] = useState<ToolboxStatus | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  const [seenFor, setSeenFor] = useState(sessionId);
  if (seenFor !== sessionId) { setSeenFor(sessionId); setOverride(null); setFault(null); }
  const status = override ?? loaded.data;
  const run = async (p: Promise<ToolboxStatus>): Promise<boolean> => {
    try { setOverride(await p); setFault(null); return true; }
    catch (err) { setFault(plainError(err)); return false; }
  };

  const section = (kind: Kind): ReactNode => (
    <Section name={TITLES[kind]} title={TITLES[kind]} more={kind === 'server' ? TOOLBOX.copy.intro : MORE[kind]}>
        {kind === 'server' && status && lookHasRows(status) ? <Look status={status} busy={loaded.status === 'loading'} onScan={() => void run(client.call('toolbox.scan', {}))} onBring={(keys) => void run(client.call('toolbox.import', { keys }))} onTrustImported={() => void run(client.call('toolbox.trustImported', {}))} /> : null}
        {status ? (
          <Capped rows={status[kind === 'server' ? 'servers' : kind === 'skill' ? 'skills' : kind === 'command' ? 'commands' : 'plugins'].map((item) => (
            <Item key={item.id} item={item} sessionId={sessionId} onSet={(patch) => void run(client.call('toolbox.set', patch))} onRemove={() => void run(client.call('toolbox.remove', { id: item.id }))} onCheck={() => void run(client.call('toolbox.probe', { id: item.id }))} onTrust={() => void run(client.call('toolbox.trust', { id: item.id }))} />
          ))} />
        ) : null}
        {kind === 'server' && status ? <Asks status={status} onDecide={(id, decision) => void run(client.call('toolbox.secretDecide', { id, decision }))} /> : null}
        {kind === 'server' && status ? <Activity status={status} /> : null}
        {kind !== 'plugin' ? <Add kind={kind} projectId={projectId} onAdd={(input) => void run(client.call('toolbox.add', input))}
          {...(kind === 'server' && status && !lookHasRows(status) ? { onLook: () => void run(client.call('toolbox.scan', {})), lookBusy: loaded.status === 'loading' } : {})} /> : null}
        {kind === 'server' ? <Apply agentNote={status?.nextChat ?? ''} projectId={projectId} onPreview={(p) => client.call('toolbox.preview', p)} onApply={(p) => run(client.call('toolbox.apply', p))} /> : null}
        {/* ticket 1327: the reference table is the last row of this card, closed; opened, one row per kind, each opening to one line per agent. */}
        {kind === 'server' && status?.compat && status.compat.length > 0 ? (
          <div data-toolbox-compat-all className="border-t border-border px-3">
            <Fold headerClassName="min-h-10 gap-2" label={<><span className="shrink-0 text-foreground">{TOOLBOX_COMPAT.copy.compatTitle}</span><span className="min-w-0 truncate">{TOOLBOX_COMPAT.copy.compatAll(status.compat.length)}</span></>}>
              {status.compat.map((row) => <Compat key={row.id} row={row} />)}
            </Fold>
          </div>
        ) : null}
    </Section>
  );
  return (
    <>
      {fault ? <p role="alert" className="text-sm text-danger-text">{fault}</p> : null}
      {/* ticket 1350: a list that did not load says so once, with Try again, not the same line inside every card. */}
      {loaded.status === 'error' && !status ? <Notice variant="error" title={TOOLBOX.copy.loadFailed} action={<Button size="sm" variant="secondary" onClick={loaded.retry}>{TOOLBOX.copy.tryAgain}</Button>}>{loaded.error}</Notice> : null}
      {section('server')}
      {/* ticket 1899: what was written once for every agent is one closed row; the count says whether there is anything in it. */}
      <Fold id="toolbox-skills" label={TOOLBOX.copy.skillsFold(status ? status.skills.length + status.commands.length + status.plugins.length : 0)}>
        <div className="flex flex-col gap-7 pt-2">{section('skill')}{section('command')}{!status || status.plugins.length > 0 ? section('plugin') : null}</div>
      </Fold>
    </>
  );
}

/** ticket 1327: does the "what agents already have" block have anything to list? With nothing, its button sits beside Add and the block is not drawn. */
const lookHasRows = (status: ToolboxStatus): boolean => status.found.length > 0 || status.problems.length > 0 || Boolean(status.canTrustImported);

/**
 * ticket 1327: a list shows its first `TOOLBOX_COMPAT.listFirst` rows; the rest open in place from "Show all". A person who brought in a hundred skills
 * had a hundred rows before anything else on the page.
 */
function Capped({ rows }: { rows: ReactNode[] }) {
  const [all, setAll] = useState(false);
  const id = useId();
  const first = TOOLBOX_COMPAT.listFirst;
  if (rows.length <= first) return <>{rows}</>;
  return (
    <>
      {rows.slice(0, first)}
      {all ? <div id={id}>{rows.slice(first)}</div> : null}
      <div className="border-b border-border px-3">
        <FoldToggle open={all} controls={id} data-toolbox-show-all onToggle={() => setAll(!all)} className="h-10">{all ? TOOLBOX_COMPAT.copy.showFewer : TOOLBOX_COMPAT.copy.showAll(rows.length)}</FoldToggle>
      </div>
    </>
  );
}

/** First run. Nothing is drawn when the scan finds nothing, and nothing is copied until the button. */
export function BringIn() {
  const client = useClient();
  const [status, setStatus] = useState<ToolboxStatus | null>(null);
  useEffect(() => {
    let live = true;
    void client.call('toolbox.scan', {}).then((next) => { if (live && next?.found) setStatus(next); }).catch(() => undefined);
    return () => { live = false; };
  }, [client]);
  if (!status || status.found.length === 0) return null;
  const run = async (p: Promise<ToolboxStatus>) => { try { setStatus(await p); } catch { /* the page shows the sentence */ } };
  return (
    <div className="max-h-40 overflow-auto">
      <Look status={status} busy={false} onScan={() => void run(client.call('toolbox.scan', {}))} onBring={(keys) => void run(client.call('toolbox.import', { keys }))} onTrustImported={() => void run(client.call('toolbox.trustImported', {}))} />
    </div>
  );
}

function Look({ status, busy, onScan, onBring, onTrustImported }: {
  status: ToolboxStatus; busy: boolean; onScan(): void; onBring(keys: string[]): void; onTrustImported(): void;
}) {
  const importable = status.found.filter((row) => !row.cloud).map((row) => row.key).join('|');
  const [sig, setSig] = useState(importable);
  const [ticks, setTicks] = useState<Record<string, boolean>>(() => Object.fromEntries(status.found.filter((row) => !row.cloud).map((row) => [row.key, true])));
  if (sig !== importable) {
    setSig(importable);
    setTicks(Object.fromEntries(status.found.filter((row) => !row.cloud).map((row) => [row.key, true])));
  }
  const chosen = status.found.filter((row) => !row.cloud && ticks[row.key] !== false).map((row) => row.key);
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" disabled={busy} onClick={onScan}>{TOOLBOX.copy.look}</Button>
        {chosen.length > 0 ? <Button size="sm" variant="primary" onClick={() => onBring(chosen)}>{TOOLBOX_COMPAT.copy.bringIn}</Button> : null}
        {status.canTrustImported ? <Button size="sm" variant="secondary" onClick={onTrustImported}>{TOOLBOX_COMPAT.copy.trustAll}</Button> : null}
      </div>
      {status.problems.map((p) => <p key={p} className="text-sm text-danger-text">{p}</p>)}
      {status.found.map((row) => (
        <div key={row.key} className="flex items-start gap-2">
          {row.cloud ? null : <Check aria-label={`Bring in ${row.name}`} checked={ticks[row.key] !== false} onChange={(e) => setTicks({ ...ticks, [row.key]: e.target.checked })} />}
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="min-w-0 text-sm text-foreground">{row.name} <span className="text-muted-foreground">{row.agentName} · {row.scopeLabel} · {KIND_LABEL[row.kind] ?? row.kind}</span></p>
            {row.commandLine ? <code data-toolbox-found-command className="min-w-0 type-code break-all text-muted-foreground">{row.commandLine}</code> : null}
            {row.sourceFile ? <p className="type-meta break-all text-muted-foreground">{TOOLBOX_COMPAT.copy.fromFile(row.sourceFile)}</p> : null}
          </div>
        </div>
      ))}
      {status.found.filter((row) => row.cloud && row.cloudNote).map((row) => <p key={`${row.key}-cloud`} className="text-sm text-attn-text">{row.cloudNote}</p>)}
    </div>
  );
}

/**
 * ticket 1335 (security review finding 6): what a tool server runs, every argument (secret-looking values masked by the host), and the file it
 * was found in. Shown in the row's detail; before Trust it is the first thing in the box, so the person sees the real command line.
 */
function ServerOrigin({ item, needsTrust }: { item: ToolboxItemView; needsTrust: boolean }) {
  const line = item.commandLine ?? item.address ?? null;
  const project = item.scopeLabel === TOOLBOX.copy.scopeProject;
  return (
    <div data-toolbox-origin className="my-1 flex min-w-0 flex-col gap-1">
      {line ? (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="type-meta text-muted-foreground">{item.commandLine ? TOOLBOX_COMPAT.copy.runs : TOOLBOX_COMPAT.copy.runsRemote}</span>
          <code data-toolbox-command className="block min-w-0 rounded-md bg-muted px-2 py-1 type-code break-all whitespace-pre-wrap text-foreground">{line}</code>
        </div>
      ) : null}
      <p data-toolbox-source className="type-meta break-all text-muted-foreground">{item.sourceFile ? TOOLBOX_COMPAT.copy.fromFile(item.sourceFile) : TOOLBOX_COMPAT.copy.addedByHand}</p>
      {needsTrust && project ? <p className="text-sm text-attn-text">{TOOLBOX_COMPAT.copy.projectOwnTrust}</p> : null}
    </div>
  );
}

/**
 * ticket 1327: does this item carry a risk the person should see before using it? A package from an unknown place, one with no pinned version, keys
 * that are missing, or a server that is not on this Mac. "Not confirmed yet" is not a risk: it is the ordinary state of a new item, so it is not orange.
 */
export const toolboxItemRisk = (item: ToolboxItemView): boolean => Boolean(item.registryWarning || item.unpinned || item.keysNote || item.healthState === 'remote');

/** ticket 1327: the one short state on a closed row. */
export function toolboxItemState(item: ToolboxItemView): { label: string; tone: 'muted' | 'attn' | 'danger' } {
  if (item.kind === 'server' && item.trusted === false) return { label: TOOLBOX_COMPAT.copy.needsOk, tone: toolboxItemRisk(item) ? 'attn' : 'muted' };
  if (!item.enabled) return { label: TOOLBOX_COMPAT.copy.stateOff, tone: 'muted' };
  return { label: item.health, tone: item.healthState === 'failed' ? 'danger' : toolboxItemRisk(item) ? 'attn' : 'muted' };
}
const TONE = { muted: 'text-muted-foreground', attn: 'text-attn-text', danger: 'text-danger-text' } as const;

/**
 * ticket 1327: one row for each item: its name, one line saying what it is for, its state and its switch. The row opens for the rest (where it came
 * from, what it can do, which agents get it, Check and Remove). Every item printed all of that at rest, so two servers filled a screen.
 */
function Item({ item, sessionId, onSet, onRemove, onCheck, onTrust }: {
  item: ToolboxItemView; sessionId: string | null;
  onSet(patch: { id: string; enabled?: boolean; agent?: string; on?: boolean; all?: boolean; chatId?: string; chatOff?: boolean; secretValues?: boolean }): void;
  onRemove(): void; onCheck(): void; onTrust(): void;
}) {
  const needsTrust = item.kind === 'server' && item.trusted === false;
  const state = toolboxItemState(item);
  const risk = toolboxItemRisk(item);
  return (
    <div data-toolbox-item={item.id} data-toolbox-risk={risk || undefined} className="border-b border-border px-3 last:border-b-0">
      <Fold headerClassName="min-h-10 gap-2" panelClassName="flex flex-col gap-2 pb-2 pl-6"
        label={<><span className="shrink-0 text-foreground">{item.name}</span>{item.about ? <Truncate text={item.about} /> : null}</>}
        actions={(
          <>
            <span data-toolbox-state className={cn('flex max-w-2/5 shrink-0 items-center gap-1 type-meta', TONE[state.tone])}>
              {risk ? <TriangleAlert aria-hidden className="size-icon-sm shrink-0" /> : null}
              <span className="min-w-0 truncate">{state.label}</span>
            </span>
            {needsTrust ? <Button size="sm" variant="primary" onClick={onTrust}>{TOOLBOX_COMPAT.copy.trust}</Button> : <Switch checked={item.enabled} aria-label={item.name} onChange={(e) => onSet({ id: item.id, enabled: e.target.checked })} />}
          </>
        )}>
        <div data-toolbox-detail className="flex min-w-0 flex-col gap-0.5">
          <p className="type-meta text-muted-foreground">{item.sourceLabel} · {item.scopeLabel}{item.allAgents ? ` · ${TOOLBOX.copy.allLater}` : ''}</p>
          {needsTrust && item.confirm ? <p className="text-sm text-muted-foreground">{item.confirm}</p> : null}
          {item.kind === 'server' ? <ServerOrigin item={item} needsTrust={needsTrust} /> : null}
          {item.powers && item.powers.length > 0 ? <p className="type-meta text-muted-foreground">{item.powers.join(' · ')}</p> : null}
          {item.worksWith ? <p className="type-meta text-muted-foreground">{item.worksWith}</p> : null}
          {item.registryWarning ? <p className="text-sm text-attn-text">{item.registryWarning}</p> : null}
          {item.unpinned ? <p className="text-sm text-attn-text">{item.unpinned}</p> : null}
          {item.keysNote ? <p className="text-sm text-attn-text">{item.keysNote}</p> : null}
          {item.notPortable.map((n) => <p key={n.kind} className="type-meta text-muted-foreground">{TOOLBOX.copy.notShared}. {n.reason}</p>)}
        </div>
        {needsTrust ? null : <div className="flex flex-wrap gap-x-3 gap-y-2">
          {item.agents.map((a) => (
            <span key={a.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Switch checked={a.on} aria-label={`${item.name} for ${a.name}`} onChange={(e) => onSet({ id: item.id, agent: a.id, on: e.target.checked })} />
              {a.name}
            </span>
          ))}
        </div>}
        {/* ticket 1477: off by default; an agent learns a secret exists and can run a command with it, but is never shown the value. */}
        {item.secretStore && !needsTrust ? (
          <div data-toolbox-secret-values className="flex flex-col gap-0.5">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Switch checked={item.secretValues === true} aria-label={`${item.name} ${TOOLBOX_COMPAT.copy.secretValues}`} onChange={(e) => onSet({ id: item.id, secretValues: e.target.checked })} />
              {TOOLBOX_COMPAT.copy.secretValues}
            </span>
            <p className="type-meta text-muted-foreground">{TOOLBOX_COMPAT.copy.secretValuesNote}</p>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {item.kind === 'server' && !needsTrust ? <Button size="sm" variant="secondary" onClick={onCheck}>{TOOLBOX.copy.check}</Button> : null}
          <Button size="sm" variant="secondary" onClick={onRemove}>{TOOLBOX.copy.remove}</Button>
          {sessionId ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Switch checked={item.chatOff} aria-label={`${item.name} ${TOOLBOX.copy.offThisChat}`} onChange={(e) => onSet({ id: item.id, chatId: sessionId, chatOff: e.target.checked })} />
              {TOOLBOX.copy.offThisChat}
            </span>
          ) : null}
        </div>
      </Fold>
    </div>
  );
}

function Add({ kind, projectId, onAdd, onLook, lookBusy }: { kind: 'server' | 'skill' | 'command'; projectId: string | null; /** ticket 1807.3: Look joins the one Add menu when it has nothing to list. */ onLook?: () => void; lookBusy?: boolean; onAdd(input: { kind: 'server' | 'skill' | 'command'; name: string; about?: string; scope: 'user' | 'project'; projectId?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string; body?: string; text?: string; store?: boolean }): void }) {
  const [open, setOpen] = useState(false);
  const [store, setStore] = useState(false);
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [url, setUrl] = useState('');
  const [env, setEnv] = useState('');
  const [body, setBody] = useState('');
  const [scope, setScope] = useState<'user' | 'project'>('user');
  const label = kind === 'server' ? TOOLBOX.copy.addServer : kind === 'skill' ? TOOLBOX.copy.addSkill : TOOLBOX.copy.addCommand;
  if (!open) return (
    <div className="flex flex-wrap gap-2 px-3 py-2">
      <DropdownMenu label={TOOLBOX.copy.addMenu} align="start"
        entries={[
          { kind: 'item', id: 'add', label, onSelect: () => { setStore(false); setOpen(true); } },
          ...(kind === 'server' ? [{ kind: 'item' as const, id: 'store', label: TOOLBOX_COMPAT.copy.addStore, onSelect: () => { setStore(true); setOpen(true); } }] : []),
          ...(onLook ? [{ kind: 'item' as const, id: 'look', label: TOOLBOX.copy.look, disabled: Boolean(lookBusy), onSelect: onLook }] : []),
        ]}
        trigger={(p) => <Button {...p} size="sm" variant="secondary">{TOOLBOX.copy.addMenu}<ChevronDown aria-hidden /></Button>} />
    </div>
  );
  const save = () => {
    const parsed: Record<string, string> = {};
    for (const line of env.split('\n')) {
      const at = line.indexOf('=');
      if (at > 0) parsed[line.slice(0, at).trim()] = line.slice(at + 1);
    }
    const aboutText = about.trim();
    onAdd({
      kind, name: name.trim(), ...(aboutText ? { about: aboutText } : {}), scope, ...(scope === 'project' && projectId ? { projectId } : {}),
      ...(kind === 'server' && store && command.trim() ? { store: true, command: command.trim() } : {}),
      ...(kind === 'server' && !store && command.trim() ? { command: command.trim(), args: args.trim() ? args.trim().split(/\s+/) : [] } : {}),
      ...(kind === 'server' && !store && url.trim() ? { url: url.trim() } : {}),
      ...(Object.keys(parsed).length > 0 ? { env: parsed } : {}),
      ...(kind === 'skill' ? { body } : {}),
      ...(kind === 'command' ? { text: body } : {}),
    });
    setOpen(false); setStore(false); setName(''); setAbout(''); setCommand(''); setArgs(''); setUrl(''); setEnv(''); setBody('');
  };
  return (
    <div className="flex flex-col gap-2 px-3 py-3">
      <Input aria-label={TOOLBOX.copy.name} placeholder={TOOLBOX.copy.name} value={name} onChange={(e) => setName(e.target.value)} />
      <Input aria-label={TOOLBOX.copy.about} placeholder={TOOLBOX.copy.about} value={about} onChange={(e) => setAbout(e.target.value)} />
      {kind === 'server' ? (
        <>
          <Input aria-label={TOOLBOX.copy.command} placeholder={store ? TOOLBOX_COMPAT.copy.storeCommand : TOOLBOX.copy.command} value={command} onChange={(e) => setCommand(e.target.value)} />
          {store ? <p className="type-meta text-muted-foreground">{TOOLBOX_COMPAT.copy.storeCommand}</p> : (
            <>
              <Input aria-label={TOOLBOX.copy.args} placeholder={TOOLBOX.copy.args} value={args} onChange={(e) => setArgs(e.target.value)} />
              <Input aria-label={TOOLBOX.copy.url} placeholder={TOOLBOX.copy.url} value={url} onChange={(e) => setUrl(e.target.value)} />
            </>
          )}
          <Textarea aria-label="Keys" placeholder="KEY=value" rows={2} value={env} onChange={(e) => setEnv(e.target.value)} />
          <p className="type-meta text-muted-foreground">{TOOLBOX.copy.secretNote}</p>
        </>
      ) : <Textarea aria-label={kind === 'skill' ? TOOLBOX.copy.body : TOOLBOX.copy.text} placeholder={kind === 'skill' ? TOOLBOX.copy.body : TOOLBOX.copy.text} rows={4} value={body} onChange={(e) => setBody(e.target.value)} />}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={scope === 'user' ? 'primary' : 'secondary'} onClick={() => setScope('user')}>{TOOLBOX.copy.scopeYou}</Button>
        <Button size="sm" variant={scope === 'project' ? 'primary' : 'secondary'} disabled={!projectId} onClick={() => setScope('project')}>{TOOLBOX.copy.scopeProject}</Button>
      </div>
      {scope === 'project' && !projectId ? <p className="text-sm text-attn-text">{TOOLBOX.copy.missingProject}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" variant="primary" onClick={save}>{TOOLBOX.copy.save}</Button>
        <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>{TOOLBOX.copy.cancel}</Button>
      </div>
    </div>
  );
}

function Apply({ projectId, agentNote, onPreview, onApply }: {
  projectId: string | null; agentNote: string;
  onPreview(p: { agent: string; scope: 'user' | 'project'; projectId?: string }): Promise<{ agent: string; note: string; files: Array<{ file: string; action: string; reason?: string | undefined; added: string[] }> }>;
  onApply(p: { agent: string; scope: 'user' | 'project'; projectId?: string }): Promise<boolean>;
}) {
  /** ticket 1807.3: one row per agent: its status, one button (it shows what will be written first; the same row then offers Apply). */
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<Record<string, { agent: string; scope: 'user' | 'project'; projectId?: string }>>({});
  const ask = (agent: string) => {
    const scope = projectId ? 'project' as const : 'user' as const;
    const p = { agent, scope, ...(scope === 'project' && projectId ? { projectId } : {}) };
    void onPreview(p)
      .then((view) => { setPending((o) => ({ ...o, [agent]: p })); setNotes((o) => ({ ...o, [agent]: `${view.note}\n${view.files.map((f) => `${f.action} ${f.file}`).join('\n')}`.trim() })); })
      .catch((err: unknown) => setNotes((o) => ({ ...o, [agent]: err instanceof Error ? err.message : String(err) })));
  };
  const apply = (agent: string) => {
    const p = pending[agent];
    if (!p) return;
    void onApply(p).then((ok) => {
      if (!ok) return;
      setDone((o) => ({ ...o, [agent]: true })); setNotes((o) => ({ ...o, [agent]: TOOLBOX.copy.applyDone })); setPending((o) => { const { [agent]: _gone, ...rest } = o; return rest; });
    });
  };
  const agents = ['claude', 'gemini', 'codex'].filter((agent) => !agentHeld(agent));
  return (
    <div className="flex flex-col gap-1 px-3 py-2">
      <p className="type-meta text-muted-foreground">{agentNote}</p>
      <ul aria-label={TOOLBOX.copy.agentsList} className="flex flex-col">
        {agents.map((agent) => {
          const name = CLI_MARK.names[agent as keyof typeof CLI_MARK.names];
          return (
            <li key={agent} data-toolbox-agent={agent} className="flex flex-col gap-1 border-b border-border/70 py-1.5 last:border-b-0">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 type-ui text-foreground">{name}</span>
                <span data-testid="toolbox-agent-status" className="type-meta text-muted-foreground">{done[agent] ? TOOLBOX.copy.statusApplied : TOOLBOX.copy.statusNotApplied}</span>
                {pending[agent]
                  ? <Button size="sm" variant="primary" aria-label={`${TOOLBOX.copy.apply} ${name}`} onClick={() => apply(agent)}>{TOOLBOX.copy.apply}</Button>
                  : <Button size="sm" variant="secondary" aria-label={TOOLBOX.copy.previewTitle(name)} onClick={() => ask(agent)}>{TOOLBOX.copy.apply}</Button>}
              </div>
              {notes[agent] ? <p className="whitespace-pre-wrap type-meta text-muted-foreground">{notes[agent]}</p> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Asks({ status, onDecide }: { status: ToolboxStatus; onDecide(id: string, decision: 'chat' | 'always' | 'never'): void }) {
  if (!status.asks || status.asks.length === 0) return null;
  return (
    <>
      {status.asks.map((ask) => (
        <div key={ask.id} className="flex flex-col gap-2 border-b border-border px-3 py-3">
          {/* ticket 1477: a run card names every secret and shows the exact command. */}
          {ask.kind === 'run' ? (
            <>
              <p className="text-sm text-attn-text">{TOOLBOX_COMPAT.copy.runAsk(ask.agentName, ask.names ?? [ask.secret])}</p>
              <code data-toolbox-ask-command className="min-w-0 type-code break-all whitespace-pre-wrap text-foreground">{ask.command}</code>
              {ask.held ? <p className="type-meta text-muted-foreground">{TOOLBOX_COMPAT.copy.runHeld(ask.held)}</p> : null}
            </>
          ) : <p className="text-sm text-attn-text">{TOOLBOX_COMPAT.copy.secretAsk(ask.agentName, ask.secret)}</p>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => onDecide(ask.id, 'chat')}>{TOOLBOX_COMPAT.copy.allowChat}</Button>
            <Button size="sm" variant="secondary" onClick={() => onDecide(ask.id, 'always')}>{TOOLBOX_COMPAT.copy.allowAlways}</Button>
            <Button size="sm" variant="secondary" onClick={() => onDecide(ask.id, 'never')}>{TOOLBOX_COMPAT.copy.allowNever}</Button>
          </div>
        </div>
      ))}
    </>
  );
}

function Activity({ status }: { status: ToolboxStatus }) {
  if (!status.activity || status.activity.length === 0) return null;
  return (
    <>
      {status.activity.slice(-8).map((row) => (
        <p key={`${row.at}-${row.tool}-${row.item}`} className="border-b border-border px-3 py-2 type-meta text-muted-foreground">{TOOLBOX_COMPAT.copy.activityLine(row.agent, row.tool)}</p>
      ))}
    </>
  );
}

/**
 * ticket 1327: one row for each kind of thing, saying how many agents can use it; it opens to one line per agent (how, then why, cut to the line with the
 * whole sentence on hover). Nine two-line paragraphs for each of five kinds stood open before.
 */
function Compat({ row }: { row: NonNullable<ToolboxStatus['compat']>[number] }) {
  const ok = row.cells.filter((cell) => cell.how !== 'Not possible').length;
  return (
    <div data-toolbox-compat={row.id} className="border-t border-border py-1 pl-6">
      <Fold headerClassName="min-h-10 gap-2" panelClassName="pb-2 pl-6" label={<span className="min-w-0 truncate text-foreground">{row.label}</span>}
        actions={<span className="shrink-0 type-meta tabular-nums text-muted-foreground">{TOOLBOX_COMPAT.copy.compatSummary(ok, row.cells.length)}</span>}>
        <ul className="flex flex-col gap-1">
          {row.cells.map((cell) => (
            <li key={cell.agent} data-compat-agent={cell.agent} className="flex min-w-0 items-baseline gap-2 type-meta text-muted-foreground">
              <span className="w-24 shrink-0 truncate text-foreground">{cell.name}</span>
              <span className="shrink-0">{cell.how}{cell.here ? ` · ${TOOLBOX_COMPAT.copy.here}` : ''}</span>
              <Truncate text={cell.why} className="flex-1" />
            </li>
          ))}
        </ul>
      </Fold>
    </div>
  );
}
