import { useCallback, useEffect, useState } from 'react';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import type { SyncCheckResult, SyncFinding } from '@idx/protocol/schemas';
import { preload } from '../host/preload';
import { formatAge } from '../lib/format';
import { useActions, useClient } from '../store/context';
import { useLab } from '../store/labs';
import { Button, Tooltip, Truncate } from '../ui';
import { Card } from './parts';

const C = SYNC_CHECK.copy;

/**
 * ticket 520: Settings ▸ Diagnostics ▸ Sync check (Labs, Limited). Where git, chats, the tracker and the docs have drifted apart.
 * Read-only: the host reads and answers, nothing here writes anywhere. A check starts only when asked (the button, or opening a
 * card that was already checked once in this window); one click on a line opens its chat, pull request, commit or ticket.
 */
export function SyncCheckCard() {
  const client = useClient();
  const actions = useActions();
  const lab = useLab(SYNC_CHECK.labId);
  const [result, setResult] = useState<SyncCheckResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const run = useCallback((refresh: boolean) => {
    setBusy(true); setFailed(false);
    void client.call('syncCheck.run', refresh ? { refresh: true } : {}).then(setResult, () => { setFailed(true); }).finally(() => { setBusy(false); });
  }, [client]);

  // Following the switch: Off hides the list and drops the answer, so turning it on again starts from "not checked".
  useEffect(() => { if (lab.state === 'off') setResult(null); }, [lab.state]);

  if (lab.state === 'off') return null;

  const open = (f: SyncFinding): void => {
    const o = f.open;
    if (!o) return;
    if (o.kind === 'chat') void actions.openChat(o.projectId, o.sessionId);
    else void preload().openExternal(o.url);
  };

  return (
    <Card>
      <div className="flex min-w-0 flex-col gap-3 p-3" data-sync-check>
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 text-xs text-muted-foreground">{C.intro}</p>
          <Button size="sm" variant="secondary" disabled={busy} data-sync-run onClick={() => run(result !== null)}>{busy ? C.running : result ? C.again : C.run}</Button>
        </div>
        {failed ? <p className="text-sm text-error-foreground" role="alert" data-sync-failed>{C.failed}</p> : null}
        {result === null && !failed ? <p className="text-sm text-muted-foreground" data-sync-idle>{C.notRun}</p> : null}
        {result !== null ? <Result r={result} onOpen={open} /> : null}
      </div>
    </Card>
  );
}

function Result({ r, onOpen }: { r: SyncCheckResult; onOpen: (f: SyncFinding) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-3" data-sync-result>
      <p className="text-xs text-muted-foreground" data-sync-checked>
        {C.checked(r.counts.projects, r.counts.commits, r.counts.chats)}{r.ranAt ? ` ${C.checkedAt(formatAge(Date.now() - r.ranAt))}` : ''}
      </p>
      {r.notes.map((n) => <p key={n.code} className="text-xs text-muted-foreground" data-sync-note={n.code}>{n.text}</p>)}
      {r.findings.length === 0 ? <p className="text-sm" data-sync-clean>{C.clean}</p> : SYNC_CHECK.rules.map((rule) => {
        const list = r.findings.filter((f) => f.rule === rule);
        if (list.length === 0) return null;
        return (
          <section key={rule} className="flex min-w-0 flex-col gap-1" data-sync-rule={rule} aria-label={C.rules[rule].title}>
            <Tooltip label={C.rules[rule].hint} className="min-w-0"><h4 className="card-title" aria-description={C.rules[rule].hint}>{C.rules[rule].title} <span className="font-normal text-muted-foreground">({list.length})</span></h4></Tooltip>
            <ul className="flex min-w-0 flex-col divide-y divide-border">
              {list.map((f) => (
                <li key={f.id} className="flex min-w-0 items-center justify-between gap-3 py-1.5" data-sync-finding={f.id}>
                  <div className="flex min-w-0 flex-col">
                    <Truncate text={f.title} className="text-sm" />
                    <Truncate text={`${f.projectName} · ${f.detail}`} className="text-xs text-muted-foreground" />
                  </div>
                  {f.open ? <Button size="sm" variant="ghost" className="shrink-0" data-sync-open={f.open.kind} onClick={() => onOpen(f)}>{f.open.label}</Button> : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {r.more > 0 ? <p className="text-xs text-muted-foreground" data-sync-more>{C.more(r.more)}</p> : null}
    </div>
  );
}
