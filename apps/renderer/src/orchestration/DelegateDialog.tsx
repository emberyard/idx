import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { useState } from 'react';
import type { OrchDelegateResult } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { Button, Dialog, toast } from '../ui';

const C = ORCHESTRATION.copy;
type Ask = Extract<OrchDelegateResult, { status: 'ask' }>;
const CLIS = ['claude', 'gemini', 'grok', 'cursor'] as const;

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
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {C.taskLabel}
          <textarea data-delegate-task value={task} onChange={(e) => setTask(e.target.value)} placeholder={C.taskPlaceholder} rows={5} maxLength={ORCHESTRATION.taskMax}
            className="rounded-md border border-border bg-background p-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {C.cliLabel}
            <select data-delegate-cli value={cli} onChange={(e) => { setCli(e.target.value as (typeof CLIS)[number]); setProfileId(''); setAsk(null); }} className="h-control rounded-md border border-border bg-background px-2 text-sm text-foreground">
              {CLIS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
            {C.accountLabel}
            <select data-delegate-account value={profileId} onChange={(e) => { setProfileId(e.target.value); setAsk(null); }} className="h-control min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground">
              <option value="">{accounts[0]?.label ?? ''}</option>
              {accounts.slice(1).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
        </div>
        {ask ? (
          <div data-delegate-ask className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
            <p>{ask.message}</p>
            <div className="flex flex-wrap gap-2">
              {ask.reason === 'quota' && other ? <Button size="xs" variant="outline" onClick={() => { setProfileId(other.id); setAsk(null); }}>{C.quotaUseOther(other.label)}</Button> : null}
              {ask.reason === 'quota' ? <Button size="xs" variant="outline" disabled={busy} data-delegate-confirm onClick={() => void run({ confirmQuota: true })}>{C.quotaUseAnyway}</Button> : null}
              {ask.reason === 'metered' ? <Button size="xs" variant="outline" disabled={busy} data-delegate-confirm onClick={() => void run({ allowMetered: true })}>{C.meteredAllow}</Button> : null}
            </div>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{C.cancel}</Button>
          <Button data-delegate-start disabled={busy || task.trim() === ''} onClick={() => void run()}>{C.start}</Button>
        </div>
      </div>
    </Dialog>
  );
}
