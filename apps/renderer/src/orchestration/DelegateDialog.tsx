import { AGENT_CHOICE_LABEL } from '#config';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { useState } from 'react';
import type { SessionKind } from '@idx/protocol/schemas';
import type { OrchDelegateResult } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { Button, Card, Dialog, DialogFooter, Field, Select, Textarea, toast } from '../ui';

const C = ORCHESTRATION.copy;
type Ask = Extract<OrchDelegateResult, { status: 'ask' }>;
const CLIS = ['claude', 'gemini', 'grok', 'cursor'] as const;
/** The account select's first option ("the default account"); the stored choice stays the empty string. */
const DEFAULT_ACCOUNT = 'default';
type AgentOpt = { id: string; label: string; cli: (typeof CLIS)[number] | 'acp'; profileId?: string };

/**
 * ticket 729: Delegate… A task, an agent and an account. Nothing starts until Start child. The host's quota gate answers first; when an account is
 * near its limit (or billed per token) its question appears here with the person's choices, and nothing is started until they pick one.
 */
export function DelegateDialog({ open, onOpenChange, mainId, onStarted }: { open: boolean; onOpenChange: (v: boolean) => void; mainId: string; onStarted: () => void }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const mainKind = useIdx((s) => s.sessions[mainId]?.kind);
  const [task, setTask] = useState('');
  const [choice, setChoice] = useState(() => (CLIS as readonly string[]).includes(mainKind ?? '') ? (mainKind as string) : 'claude');
  const [profileId, setProfileId] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const options: AgentOpt[] = [
    ...CLIS.map((id) => ({ id, label: AGENT_CHOICE_LABEL[id], cli: id })),
    ...profiles.filter((p) => p.provider === 'acp' && p.kind === 'acp').map((p) => ({ id: `acp:${p.id}`, label: p.config?.acpName ?? p.label, cli: 'acp' as const, profileId: p.id })),
  ];
  const selected = options.find((o) => o.id === choice) ?? options[0]!;
  const agentId = selected.cli === 'acp' ? profiles.find((p) => p.id === selected.profileId)?.config?.acpAgentId : undefined;
  const accounts = selected.cli === 'acp'
    ? profiles.filter((p) => p.provider === 'acp' && p.config?.acpAgentId === agentId)
    : profiles.filter((p) => p.provider === selected.cli);

  const run = async (extra: { confirmQuota?: boolean; allowMetered?: boolean } = {}): Promise<void> => {
    setBusy(true);
    const cli: SessionKind = selected.cli;
    const pid = selected.cli === 'acp' ? (profileId || selected.profileId) : profileId;
    try {
      const r = await client.call('orchestration.delegate', { mainId, task, cli, ...(pid ? { profileId: pid } : {}), ...extra });
      if (r.status === 'ask') { setAsk(r); return; }
      setAsk(null); setTask(''); onOpenChange(false); onStarted();
    } catch (e) {
      toast({ title: C.delegateTitle, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally { setBusy(false); }
  };
  const other = ask ? accounts.find((a) => a.id !== ask.profileId) : undefined;
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setAsk(null); onOpenChange(v); }} title={C.delegateTitle}>
      <div className="flex flex-col gap-3 p-4" data-delegate-dialog>
        <Field label={C.taskLabel}>
          {(c) => <Textarea {...c} data-delegate-task value={task} onChange={(e) => setTask(e.target.value)} placeholder={C.taskPlaceholder} rows={5} maxLength={ORCHESTRATION.taskMax} />}
        </Field>
        <div className="flex flex-wrap gap-3">
          <Field label={C.cliLabel} className="min-w-40 flex-1">
            {(c) => <Select id={c.id} testId="delegate-cli" label={C.cliLabel} value={selected.id} emptyText="No agents" options={options.map((o) => ({ id: o.id, label: o.label }))}
              onValueChange={(id) => { setChoice(id); setProfileId(''); setAsk(null); }} />}
          </Field>
          <Field label={C.accountLabel} className="min-w-0 flex-1">
            {(c) => <Select id={c.id} testId="delegate-account" label={C.accountLabel} value={selected.cli === 'acp' ? (profileId || selected.profileId || '') : (profileId || DEFAULT_ACCOUNT)} emptyText="No accounts"
              options={selected.cli === 'acp'
                ? accounts.map((a) => ({ id: a.id, label: a.label }))
                : [{ id: DEFAULT_ACCOUNT, label: accounts[0]?.label ?? 'Default account' }, ...accounts.slice(1).map((a) => ({ id: a.id, label: a.label }))]}
              onValueChange={(id) => { setProfileId(selected.cli === 'acp' ? id : (id === DEFAULT_ACCOUNT ? '' : id)); setAsk(null); }} />}
          </Field>
        </div>
        {ask ? (
          <Card size="sm" data-delegate-ask className="flex flex-col gap-2 type-ui">
            <p>{ask.message}</p>
            <div className="flex flex-wrap gap-2">
              {ask.reason === 'quota' && other ? <Button size="sm" variant="secondary" onClick={() => { setProfileId(other.id); setAsk(null); }}>{C.quotaUseOther(other.label)}</Button> : null}
              {ask.reason === 'quota' ? <Button size="sm" variant="secondary" disabled={busy} data-delegate-confirm onClick={() => void run({ confirmQuota: true })}>{C.quotaUseAnyway}</Button> : null}
              {ask.reason === 'metered' ? <Button size="sm" variant="secondary" disabled={busy} data-delegate-confirm onClick={() => void run({ allowMetered: true })}>{C.meteredAllow}</Button> : null}
            </div>
          </Card>
        ) : null}
        <DialogFooter className="p-0">
          <Button variant="secondary" onClick={() => onOpenChange(false)}>{C.cancel}</Button>
          <Button variant="primary" data-delegate-start disabled={busy || task.trim() === ''} onClick={() => void run()}>{C.start}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  );
}
