import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { TOOLBOX_COMPAT } from '@idx/protocol/config-toolbox-compat';
import type { ToolboxItemView, ToolboxStatus } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, Check, Input, Switch, Textarea } from '../ui';
import { Section } from './row';

const KINDS = ['server', 'skill', 'command', 'plugin'] as const;
type Kind = (typeof KINDS)[number];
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
    catch (err) { setFault(err instanceof Error ? err.message : String(err)); return false; }
  };

  return (
    <>
      {fault ? <p role="alert" className="text-sm text-danger-text">{fault}</p> : null}
      {KINDS.map((kind) => (
        <Section key={kind} name={TITLES[kind]} title={TITLES[kind]} more={kind === 'server' ? TOOLBOX.copy.intro : MORE[kind]}>
          {loaded.status === 'error' && !status ? <p className="px-3 py-3 text-sm text-danger-text">{loaded.error}</p> : null}
          {kind === 'server' && status ? <Look status={status} busy={loaded.status === 'loading'} onScan={() => void run(client.call('toolbox.scan', {}))} onBring={(keys) => void run(client.call('toolbox.import', { keys }))} onTrustImported={() => void run(client.call('toolbox.trustImported', {}))} /> : null}
          {status ? status[kind === 'server' ? 'servers' : kind === 'skill' ? 'skills' : kind === 'command' ? 'commands' : 'plugins'].map((item) => (
            <Item key={item.id} item={item} sessionId={sessionId} onSet={(patch) => void run(client.call('toolbox.set', patch))} onRemove={() => void run(client.call('toolbox.remove', { id: item.id }))} onCheck={() => void run(client.call('toolbox.probe', { id: item.id }))} onTrust={() => void run(client.call('toolbox.trust', { id: item.id }))} />
          )) : null}
          {kind === 'server' && status ? <Asks status={status} onDecide={(id, decision) => void run(client.call('toolbox.secretDecide', { id, decision }))} /> : null}
          {kind === 'server' && status ? <Activity status={status} /> : null}
          {kind !== 'plugin' ? <Add kind={kind} projectId={projectId} onAdd={(input) => void run(client.call('toolbox.add', input))} /> : null}
          {kind === 'server' ? <Apply agentNote={status?.nextChat ?? ''} projectId={projectId} onPreview={(p) => client.call('toolbox.preview', p)} onApply={(p) => run(client.call('toolbox.apply', p))} /> : null}
        </Section>
      ))}
      {status?.compat && status.compat.length > 0 ? (
        <Section name={TOOLBOX_COMPAT.copy.compatTitle} title={TOOLBOX_COMPAT.copy.compatTitle} more="One line for each kind of thing, and which agents can use it.">
          {status.compat.map((row) => <Compat key={row.id} row={row} />)}
        </Section>
      ) : null}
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
          <p className="min-w-0 text-sm text-foreground">{row.name} <span className="text-muted-foreground">{row.agentName} · {row.scopeLabel} · {KIND_LABEL[row.kind] ?? row.kind}</span></p>
        </div>
      ))}
      {status.found.filter((row) => row.cloud && row.cloudNote).map((row) => <p key={`${row.key}-cloud`} className="text-sm text-attn-text">{row.cloudNote}</p>)}
    </div>
  );
}

function Item({ item, sessionId, onSet, onRemove, onCheck, onTrust }: {
  item: ToolboxItemView; sessionId: string | null;
  onSet(patch: { id: string; enabled?: boolean; agent?: string; on?: boolean; all?: boolean; chatId?: string; chatOff?: boolean }): void;
  onRemove(): void; onCheck(): void; onTrust(): void;
}) {
  const needsTrust = item.kind === 'server' && item.trusted === false;
  const tone = item.healthState === 'failed' ? 'text-danger-text' : item.healthState === 'remote' || item.keysNote || needsTrust ? 'text-attn-text' : 'text-muted-foreground';
  return (
    <div className="flex flex-col gap-2 border-b border-border px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-foreground">{item.name}</p>
          {item.about ? <p className="text-sm text-muted-foreground">{item.about}</p> : null}
          <p className="type-meta text-muted-foreground">{item.sourceLabel} · {item.scopeLabel}{item.allAgents ? ` · ${TOOLBOX.copy.allLater}` : ''}</p>
          <p className={cn('text-sm', tone)}>{needsTrust && item.confirm ? item.confirm : item.health}</p>
          {item.powers && item.powers.length > 0 ? <p className="type-meta text-muted-foreground">{item.powers.join(' · ')}</p> : null}
          {item.worksWith ? <p className="type-meta text-muted-foreground">{item.worksWith}</p> : null}
          {item.registryWarning ? <p className="text-sm text-attn-text">{item.registryWarning}</p> : null}
          {item.unpinned ? <p className="text-sm text-attn-text">{item.unpinned}</p> : null}
          {item.keysNote ? <p className="text-sm text-attn-text">{item.keysNote}</p> : null}
          {item.notPortable.map((n) => <p key={n.kind} className="text-sm text-attn-text">{TOOLBOX.copy.notShared}. {n.reason}</p>)}
        </div>
        {needsTrust ? <Button size="sm" variant="primary" onClick={onTrust}>{TOOLBOX_COMPAT.copy.trust}</Button> : <Switch checked={item.enabled} aria-label={item.name} onChange={(e) => onSet({ id: item.id, enabled: e.target.checked })} />}
      </div>
      {needsTrust ? null : <div className="flex flex-wrap gap-x-3 gap-y-2">
        {item.agents.map((a) => (
          <span key={a.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Switch checked={a.on} aria-label={`${item.name} for ${a.name}`} onChange={(e) => onSet({ id: item.id, agent: a.id, on: e.target.checked })} />
            {a.name}
          </span>
        ))}
      </div>}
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
    </div>
  );
}

function Add({ kind, projectId, onAdd }: { kind: 'server' | 'skill' | 'command'; projectId: string | null; onAdd(input: { kind: 'server' | 'skill' | 'command'; name: string; about?: string; scope: 'user' | 'project'; projectId?: string; command?: string; args?: string[]; env?: Record<string, string>; url?: string; body?: string; text?: string; store?: boolean }): void }) {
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
    <div className="flex flex-wrap gap-2 px-3 py-3">
      <Button size="sm" variant="secondary" onClick={() => { setStore(false); setOpen(true); }}>{label}</Button>
      {kind === 'server' ? <Button size="sm" variant="secondary" onClick={() => { setStore(true); setOpen(true); }}>{TOOLBOX_COMPAT.copy.addStore}</Button> : null}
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
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<{ agent: string; scope: 'user' | 'project'; projectId?: string } | null>(null);
  const ask = (agent: string) => {
    const scope = projectId ? 'project' as const : 'user' as const;
    const p = { agent, scope, ...(scope === 'project' && projectId ? { projectId } : {}) };
    void onPreview(p).then((view) => { setPending(p); setNote(`${view.note}\n${view.files.map((f) => `${f.action} ${f.file}`).join('\n')}`.trim()); }).catch((err: unknown) => setNote(err instanceof Error ? err.message : String(err)));
  };
  return (
    <div className="flex flex-col gap-2 px-3 py-3">
      <p className="type-meta text-muted-foreground">{agentNote}</p>
      <div className="flex flex-wrap gap-2">
        {['claude', 'gemini', 'codex'].map((agent) => <Button key={agent} size="sm" variant="secondary" onClick={() => ask(agent)}>{TOOLBOX.copy.previewTitle(agent === 'claude' ? 'Claude' : agent === 'gemini' ? 'Gemini' : 'Codex')}</Button>)}
        {pending ? <Button size="sm" variant="primary" onClick={() => { void onApply(pending).then((ok) => { if (!ok) return; setNote(TOOLBOX.copy.applyDone); setPending(null); }); }}>{TOOLBOX.copy.apply}</Button> : null}
      </div>
      {note ? <p className="whitespace-pre-wrap text-sm text-muted-foreground">{note}</p> : null}
    </div>
  );
}

function Asks({ status, onDecide }: { status: ToolboxStatus; onDecide(id: string, decision: 'chat' | 'always' | 'never'): void }) {
  if (!status.asks || status.asks.length === 0) return null;
  return (
    <>
      {status.asks.map((ask) => (
        <div key={ask.id} className="flex flex-col gap-2 border-b border-border px-3 py-3">
          <p className="text-sm text-attn-text">{TOOLBOX_COMPAT.copy.secretAsk(ask.agentName, ask.secret)}</p>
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

function Compat({ row }: { row: NonNullable<ToolboxStatus['compat']>[number] }) {
  return (
    <div className="flex flex-col gap-1 border-b border-border px-3 py-3">
      <p className="text-sm text-foreground">{row.label}</p>
      {row.cells.map((cell) => (
        <p key={cell.agent} className="type-meta text-muted-foreground">{cell.here ? `${cell.name} (${TOOLBOX_COMPAT.copy.here})` : cell.name}: {cell.how}. {cell.why}</p>
      ))}
    </div>
  );
}
