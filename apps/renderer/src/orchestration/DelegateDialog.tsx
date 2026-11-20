import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { useState } from 'react';
import type { OrchDelegateResult } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { Button, Card, Dialog, DialogFooter, Field, Select, Textarea, toast } from '../ui';

const C = ORCHESTRATION.copy;
type Ask = Extract<OrchDelegateResult, { status: 'ask' }>;
const CLIS = ['claude', 'gemini', 'grok', 'cursor'] as const;
/** The account select's first option ("the default account"); the stored choice stays the empty string. */
const DEFAULT_ACCOUNT = 'default';

/**
 * ticket 729: Delegate… A task, a CLI and an account. Nothing starts until Start child. The host's quota gate answers first; when an account is
 * near its limit (or billed per token) its question appears here with the person's choices, and nothing is started until they pick one.
 */
export function DelegateDialog({ open, onOpenChange, mainId, onStarted }: { open: boolean; onOpenChange: (v: boolean) => void; mainId: string; onStarted: () => void }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const mainKind = useIdx((s) => s.sessions[mainId]?.kind);
  const [task, setTask] = useState('');
  const [cli, setCli] = useState<(typeof CLIS)[number]>(() => (CLIS as readonly string[]).includes(mainKind ?? '') ? (mainKind as (typeof CLIS)[number]) : 'claude');
  const [profileId, setProfileId] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const accounts = profiles.filter((p) => p.provider === cli);

  const run = async (extra: { confirmQuota?: boolean; allowMetered?: boolean } = {}): Promise<void> => {
    setBusy(true);
    try {
      const r = await client.call('orchestration.delegate', { mainId, task, cli, ...(profileId ? { profileId } : {}), ...extra });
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
          <Field label={C.cliLabel} className="w-40">
            {(c) => <Select id={c.id} testId="delegate-cli" label={C.cliLabel} value={cli} emptyText="No agents" options={CLIS.map((x) => ({ id: x, label: x }))}
              onValueChange={(id) => { setCli(id as (typeof CLIS)[number]); setProfileId(''); setAsk(null); }} />}
          </Field>
          <Field label={C.accountLabel} className="min-w-0 flex-1">
            {(c) => <Select id={c.id} testId="delegate-account" label={C.accountLabel} value={profileId || DEFAULT_ACCOUNT} emptyText="No accounts"
              options={[{ id: DEFAULT_ACCOUNT, label: accounts[0]?.label ?? '' }, ...accounts.slice(1).map((a) => ({ id: a.id, label: a.label }))]}
              onValueChange={(id) => { setProfileId(id === DEFAULT_ACCOUNT ? '' : id); setAsk(null); }} />}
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
          <Button data-delegate-start disabled={busy || task.trim() === ''} onClick={() => void run()}>{C.start}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  );
}
