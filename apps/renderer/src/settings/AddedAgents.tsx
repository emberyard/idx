import { ACCOUNTS } from '#config';
import { type ReactNode, useEffect, useState } from 'react';
import { plainError } from '../lib/plainError';
import { ACP_COPY } from '@idx/protocol/config-acp-agents';
import type { AcpAgentRow, AcpCatalogRow, AgentInventoryRow } from '@idx/protocol/schemas';
import { useClient } from '../store/context';
import { Button, Dialog, Field, Input, Row, Textarea, toast, Tooltip } from '../ui';
import { AccountList, useAccountsRefresh } from './Accounts';
import { AnotherAccount } from './AnotherAccount';
import { CliCard } from './CliCard';
import { useResync, useCatchUp } from '../store/resync';

/** ticket 1350: never raw error text on screen (a stack, a code, JSON). */
const errText = (e: unknown): string => plainError(e);

/** Installed against the newest, or the reason an update is not run. One reading for the whole page. */
export function useAgentInventory(tick: number): { rows: AgentInventoryRow[]; reload(): void } {
  const client = useClient();
  const [rows, setRows] = useState<AgentInventoryRow[]>([]);
  const [local, setLocal] = useState(0);
  const sync = useResync('agent-inventory');
  useEffect(() => {
    let live = true;
    void client.call('agentUpdates.inventory', {}).then((r) => { if (live) setRows(Array.isArray(r) ? r : []); }, () => { if (live) setRows([]); });
    return () => { live = false; };
  }, [client, tick, local]);
  return { rows, reload: () => setLocal((n) => n + 1) };
}

export function AgentVersionLine({ row }: { row: AgentInventoryRow | undefined }) {
  if (!row) return null;
  const text = row.state === 'current' && row.installed
    ? `${row.installed} · up to date`
    : row.state === 'behind'
      ? `${row.installed ?? 'unknown'} · ${row.latest ?? 'a newer version'} is available`
      : row.why
        ? row.why
        : row.command
          ? row.command
          : row.installed
            ? row.installed
            : 'Version was not read.';
  return <div data-agent-version={row.id} className="border-b border-separator px-4 py-2 text-xs text-muted-foreground">{text}</div>;
}

/** ticket 2036: the one Update button on an agent's row; what is installed and what is newer are its tooltip (and the line behind More). */
export function AgentUpdateButton({ agent, row, onDone }: { agent: string; row: AgentInventoryRow | undefined; onDone(): void }) {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  if (!row?.canUpdate) return null;
  const update = async () => {
    setBusy(true);
    try {
      await client.call('agentUpdates.run', { ids: [row.id] });
      onDone();
    } catch (e) {
      toast({ title: 'The update did not finish', description: errText(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Tooltip label={`${row.installed ?? 'unknown'} · ${row.latest ?? 'a newer version'} is available`}>
      <Button size="sm" variant="secondary" loading={busy} disabled={busy} onClick={() => void update()}>{ACCOUNTS.copy.updateNamed(ACCOUNTS.copy.updateNames[agent] ?? agent)}</Button>
    </Tooltip>
  );
}

export function useAddedAgents(tick: number): AcpAgentRow[] {
  const client = useClient();
  const [rows, setRows] = useState<AcpAgentRow[]>([]);
  const sync = useResync('added-agents');
  useEffect(() => {
    let live = true;
    void client.call('acpAgents.list', {}).then((r) => { if (live) setRows(Array.isArray(r) ? r : []); }, () => { if (live) setRows([]); });
    return () => { live = false; };
  }, [client, tick]);
  return rows;
}

function RemoveAgent({ agent, onRemoved }: { agent: AcpAgentRow; onRemoved(): void }) {
  const client = useClient();
  const { refresh } = useAccountsRefresh();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await client.call('acpAgents.remove', { id: agent.id });
      setOpen(false);
      refresh();
      onRemoved();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => { setError(''); setOpen(true); }}>Remove</Button>
      <Dialog open={open} onOpenChange={setOpen} title={`Remove ${agent.name}`} severity="danger">
        <div className="flex flex-col gap-3 p-4">
          <p className="text-sm text-muted-foreground">Remove this agent and its accounts. A chat that still uses it has to be archived first.</p>
          {error ? <p className="text-sm text-danger-text" role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" data-dialog-cancel onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={() => void remove()}>Remove</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function AddedAgentCard({ agent, onChanged }: { agent: AcpAgentRow; onChanged(): void }) {
  const command = [agent.command, ...agent.args].join(' ');
  const env = Object.entries(agent.env).map(([k, v]) => `${k}=${v}`).join('\n');
  return (
    <CliCard id={agent.id} title={agent.name} mark={agent.mark || 'Aa'}
      rows={(
        <div className="flex flex-col gap-1 border-b border-border/70 px-4 py-2 text-xs text-muted-foreground">
          <Tooltip bare label={command}><p className="truncate text-foreground">{command}</p></Tooltip>
          <p>{agent.installedWhy}</p>
          {agent.note ? <p>{agent.note}</p> : null}
          {env ? <p className="whitespace-pre-wrap">{env}</p> : null}
        </div>
      )}
      foot={(
        <span className="flex flex-wrap items-center gap-2">
          <AnotherAccount kind="acp-home" config={{ acpAgentId: agent.id, acpName: agent.name, acpMark: agent.mark, ...(agent.homeEnv ? { acpHomeEnv: agent.homeEnv } : {}) }} />
          <RemoveAgent agent={agent} onRemoved={onChanged} />
        </span>
      )}>
      <AccountList provider="acp" title={agent.name} match={(p) => p.config?.acpAgentId === agent.id} />
    </CliCard>
  );
}

export function AddAgentButton({ onAdded, trigger }: { onAdded(): void; /** The control that opens the dialog, when it is not its own button (the page's Add menu). */ trigger?(open: () => void): ReactNode }) {
  const client = useClient();
  const { refresh } = useAccountsRefresh();
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<AcpCatalogRow[] | null>(null);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [env, setEnv] = useState('');
  const [homeEnv, setHomeEnv] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setCatalog(null);
    void client.call('acpAgents.catalog', {}).then((r) => { if (live) setCatalog(Array.isArray(r) ? r : []); }, () => { if (live) setCatalog([]); });
    return () => { live = false; };
  }, [client, open]);
  useCatchUp('agent-catalog', async () => { if (!open) return; const r = await client.call('acpAgents.catalog', {}); setCatalog(Array.isArray(r) ? r : []); });
  const finish = () => { setOpen(false); setError(''); refresh(); onAdded(); };
  const addCatalog = async (id: string) => {
    setBusy(true);
    setError('');
    try {
      await client.call('acpAgents.add', { catalogId: id });
      finish();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const addCustom = async () => {
    setBusy(true);
    setError('');
    try {
      await client.call('acpAgents.add', { name, command, args, env, ...(homeEnv.trim() ? { homeEnv } : {}) });
      finish();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const q = query.trim().toLowerCase();
  const shown = (catalog ?? []).filter((row) => q === '' || row.name.toLowerCase().includes(q) || row.id.toLowerCase().includes(q));
  return (
    <>
      {trigger ? trigger(() => setOpen(true)) : <Button size="sm" data-testid="add-agent" onClick={() => setOpen(true)}>{ACCOUNTS.copy.addAgent}</Button>}
      <Dialog open={open} onOpenChange={setOpen} title="Add agent" size="wide">
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto p-4" data-testid="add-agent-dialog">
          <Field label="Find a known agent">
            {(c) => <Input {...c} value={query} placeholder="Name" onChange={(e) => setQuery(e.target.value)} />}
          </Field>
          {catalog === null ? <p className="text-xs text-muted-foreground">Reading the list…</p> : shown.length === 0 ? <p className="text-xs text-muted-foreground">No matching agent. Add one by its command below.</p> : (
            <ul className="flex flex-col divide-y divide-border/70 rounded-lg border border-border/70">
              {shown.map((row) => (
                <li key={row.id}>
                  <Row size="lg" disabled={busy || row.added} title={`${row.name}${row.added ? ' · Already added' : ''}`} description={`The registry lists ${row.version}. ${row.installedWhy}`}
                    leading={<span aria-hidden className="type-caption">{row.mark}</span>} onClick={() => void addCatalog(row.id)} controlProps={{ className: 'rounded-none px-3 py-2' }} />
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-border/70 pt-3">
            <p className="mb-2 text-sm text-foreground">Or type a command</p>
            <div className="flex flex-col gap-3">
              <Field label="Name">
                {(c) => <Input {...c} value={name} onChange={(e) => setName(e.target.value)} />}
              </Field>
              <Field label="Command" help="A command name, npx, uvx, or a full path.">
                {(c) => <Input {...c} value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" />}
              </Field>
              <Field label="Arguments" help={ACP_COPY.quotes}>
                {(c) => <Input {...c} value={args} onChange={(e) => setArgs(e.target.value)} />}
              </Field>
              <Field label="Environment" help="One KEY=VALUE on each line. Optional.">
                {(c) => <Textarea {...c} value={env} rows={3} onChange={(e) => setEnv(e.target.value)} />}
              </Field>
              <Field label="Home variable" help="Optional. Set on an extra account to its own folder.">
                {(c) => <Input {...c} value={homeEnv} onChange={(e) => setHomeEnv(e.target.value)} placeholder="MY_AGENT_HOME" />}
              </Field>
            </div>
          </div>
          {error ? <p className="text-sm text-danger-text" role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={busy || name.trim() === '' || command.trim() === ''} onClick={() => void addCustom()}>Add</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
