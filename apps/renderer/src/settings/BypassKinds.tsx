import { BYPASS_HELD, heldKeyLabel, type SettableHeld } from '@idx/protocol/config-bypass';
import type { HostSettings } from '@idx/protocol/schemas';
import { useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, Segmented, toast } from '../ui';
import { Card } from './parts';

const C = BYPASS_HELD.copy;
type Choice = 'notify' | 'hold';

/**
 * ticket 916 (was ticket 739's held list): Settings ▸ Trust ▸ Bypass. Bypass never stops to ask: each risky kind runs and the person is told. Per kind: Tell me
 * (default) or Hold and ask, with Reset per row and Reset all; below, what runs without a notice, and the kinds he told Bypass to stop asking for per
 * project, each with Ask again. ticket 1165 (L0): split from BypassHeldList; the email rows are `EmailRows` (Notifications).
 */
export function BypassKinds() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const projects = useIdx((s) => s.projects);
  const [confirm, setConfirm] = useState(false);
  const held = settings.data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const learned = settings.data?.approvalBypassAllowed ?? {};
  const rows = Object.entries(learned).flatMap(([projectId, keys]) => keys.map((key) => ({ projectId, key })));
  const save = (patch: Partial<HostSettings>) => {
    void client.call('settings.set', patch).then(settings.retry, (e: unknown) => toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const choose = (k: SettableHeld, c: Choice) => save({ approvalBypassHeld: c === 'hold' ? [...held.filter((x) => x !== k), k] : held.filter((x) => x !== k) });
  const isDefault = (k: SettableHeld): boolean => held.includes(k) === BYPASS_HELD.defaultHeld.includes(k);
  const allDefault = BYPASS_HELD.rowOrder.every(isDefault);
  const drop = (projectId: string, key: string) => {
    const next: Record<string, string[]> = {};
    for (const [p, keys] of Object.entries(learned)) { const left = p === projectId ? keys.filter((k) => k !== key) : [...keys]; if (left.length > 0) next[p] = left; }
    save({ approvalBypassAllowed: next });
  };
  return (
    <div data-bypass-held-list className="flex flex-col gap-3">
      <p title={C.sectionHelp} className="line-clamp-2 text-xs text-muted-foreground">{C.sectionHelp}</p>
      <Card>
        {BYPASS_HELD.rowOrder.map((k) => {
          const row = BYPASS_HELD.categories[k];
          const value: Choice = held.includes(k) ? 'hold' : 'notify';
          return (
            <div key={k} data-held-category={k} data-held-choice={value} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b border-border px-4 py-2 last:border-b-0">
              <p className="text-sm font-medium text-foreground" title={row.examples}>{row.label}</p>
              <div className="flex items-center gap-2 justify-self-end">
                {isDefault(k) ? null : <Button size="xs" variant="ghost-muted" data-action="reset-held-row" onClick={() => choose(k, BYPASS_HELD.defaultHeld.includes(k) ? 'hold' : 'notify')}>{C.resetRow}</Button>}
                <Segmented<Choice> label={C.choiceLabel(row.label)} value={value} onValueChange={(c) => choose(k, c)}
                  options={[{ value: 'notify', label: C.notifyChoice }, { value: 'hold', label: C.holdChoice }]} />
              </div>
              {isDefault(k) ? null : <p className="col-span-2 line-clamp-2 text-xs text-muted-foreground">{row.examples}</p>}
            </div>
          );
        })}
      </Card>
      {allDefault ? null : <div><Button size="xs" variant="outline" data-action="reset-held-all" onClick={() => save({ approvalBypassHeld: [...BYPASS_HELD.defaultHeld] })}>{C.resetAll}</Button></div>}
      <p title={`${C.allowedTitle}: ${BYPASS_HELD.allowedExamples}`} className="line-clamp-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">{C.allowedTitle}: </span>{BYPASS_HELD.allowedExamples}</p>
      {rows.length > 0 || held.length > 0 ? (
        <>
          <div className="flex items-center gap-2">
            <h3 className="card-title">{C.learnedTitle}</h3>
            {rows.length > 0 ? (confirm
              ? <span className="flex items-center gap-2 text-xs text-muted-foreground">{C.resetConfirm}
                  <Button size="xs" variant="outline" onClick={() => { setConfirm(false); save({ approvalBypassAllowed: {} }); }}>{C.reset}</Button>
                  <Button size="xs" variant="ghost-muted" onClick={() => setConfirm(false)}>Cancel</Button></span>
              : <Button size="xs" variant="ghost-muted" onClick={() => setConfirm(true)}>{C.reset}</Button>) : null}
          </div>
          {rows.length === 0 ? <p data-bypass-learned-empty className="text-xs text-muted-foreground">{C.learnedEmpty}</p> : (
            <ul className="rounded-lg border border-border bg-card">
              {rows.map(({ projectId, key }) => (
                <li key={`${projectId}|${key}`} data-bypass-learned={key} className="flex items-center gap-2 border-b border-border px-4 py-2 last:border-b-0">
                  <span className="min-w-0 flex-1 truncate text-sm" title={heldKeyLabel(key)}>{heldKeyLabel(key)}</span>
                  <span className="min-w-0 shrink truncate text-xs text-muted-foreground" title={projects[projectId]?.name ?? projectId}>{projects[projectId]?.name ?? projectId}</span>
                  <Button size="xs" variant="ghost-muted" onClick={() => drop(projectId, key)}>{C.remove}</Button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
      <p title={`${C.terminalNote} ${C.agyNote}`} className="line-clamp-2 text-xs text-muted-foreground">{C.terminalNote} {C.agyNote}</p>
    </div>
  );
}
