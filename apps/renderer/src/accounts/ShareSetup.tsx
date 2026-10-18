import { ACCOUNTS } from '#config';
import { useCallback, useEffect, useState } from 'react';
import type { AccountSharing, Profile } from '../host/rpc';
import { useClient } from '../store/context';
import { Badge, Button, Segmented, toast } from '../ui';

const C = ACCOUNTS.share.copy;
type Mode = 'share' | 'clean' | 'selected';
const TONE = { linked: 'success', own: 'neutral', 'not-shared': 'neutral', missing: 'neutral', 'copy-clean': 'warning', refreshed: 'success', broken: 'warning' } as const;
const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Ticket 279 "Shares with your setup" on an account row: Share my setup / Start clean / Choose, and the live "What this account
 * inherits" table (Linked, Own copy, Not shared, Missing at source) with Re-link. Every link points back at the user's own
 * file; nothing is copied, nothing existing is overwritten (a replacement keeps a backup and is only done when asked).
 */
export function ShareSetup({ account, onChanged }: { account: Profile; onChanged(): void }) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<AccountSharing | undefined>();
  const load = useCallback(() => { client.call('account.sharing', { id: account.id }).then(setData, () => undefined); }, [client, account.id]);
  useEffect(() => { if (open) load(); }, [open, load]);
  if (account.sharingMode === undefined) return null;
  const apply = (p: Promise<AccountSharing>) => p.then((d) => { setData(d); onChanged(); }, (e: unknown) => toast({ title: "That wasn't changed", description: errText(e), tone: 'error' }));
  const setMode = (mode: Mode) => void apply(client.call('account.setSharing', { id: account.id, mode, selected: data?.selected ?? [] }));
  const toggle = (id: string, on: boolean) => {
    const selected = on ? [...new Set([...(data?.selected ?? []), id])] : (data?.selected ?? []).filter((x) => x !== id);
    void apply(client.call('account.setSharing', { id: account.id, mode: 'selected', selected }));
  };
  const mode = data?.mode ?? account.sharingMode;
  return (
    <div data-testid="share-setup" className="flex flex-col gap-1 text-xs">
      <button type="button" aria-expanded={open} aria-label={`${C.heading}: ${account.label}`} className="self-start text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen((v) => !v)}>
        {C.heading}: {C.modes[account.sharingMode]}
      </button>
      {open ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-2">
          <Segmented<Mode> label={`${C.heading} for ${account.label}`} value={mode}
            options={(['share', 'clean', 'selected'] as const).map((m) => ({ value: m, label: C.modes[m], hint: C.modeHint[m] }))} onValueChange={setMode} />
          <p className="text-muted-foreground">{C.modeHint[mode]}</p>
          <p className="font-medium text-foreground">{C.inherits}</p>
          <ul className="flex flex-col gap-1">
            {(data?.rows ?? []).map((r) => (
              <li key={r.id} data-share-item={r.id} data-state={r.state} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                {mode === 'selected' ? (
                  <input type="checkbox" className="accent-primary" aria-label={`Share ${r.label}`} checked={data?.selected.includes(r.id) ?? false} onChange={(e) => toggle(r.id, e.target.checked)} />
                ) : null}
                <span className="text-foreground">{r.label}</span>
                <Badge tone={TONE[r.state]}>{C.states[r.state] ?? r.state}</Badge>
                <code className="min-w-0 max-w-full truncate font-mono text-muted-foreground" title={r.source}>{r.source}</code>
                {r.state === 'broken' ? <Button size="xs" variant="ghost" aria-label={`${C.relink}: ${r.label}`} onClick={() => void apply(client.call('account.relinkShare', { id: account.id, item: r.id }))}>{C.relink}</Button> : null}
                {r.state === 'own' && r.id !== 'settings' && r.id !== 'settingsLayer' && mode !== 'clean'
                  ? <Button size="xs" variant="ghost-muted" aria-label={`${C.replaceWithLink}: ${r.label}`} onClick={() => void apply(client.call('account.relinkShare', { id: account.id, item: r.id, replace: true }))}>{C.replaceWithLink}</Button> : null}
                <span className="basis-full text-muted-foreground">{r.detail ?? C.stateHint[r.state]}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
