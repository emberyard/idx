import { BYPASS_HELD, heldKeyLabel, type HeldCategory } from '@idx/protocol/config-bypass';
import { useState } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, toast } from '../ui';

const C = BYPASS_HELD.copy;

/**
 * ticket 739: Settings ▸ Trust & permissions ▸ "Bypass still asks for": the held list (the same table the host and the Claude
 * callback read), what runs without asking, and the kinds he told Bypass to stop asking for, per project, each with Ask again,
 * plus one Reset. The list itself is fixed; only the per-project "stop asking" choices change.
 */
export function BypassHeldList() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const projects = useIdx((s) => s.projects);
  const [confirm, setConfirm] = useState(false);
  const learned = settings.data?.approvalBypassAllowed ?? {};
  const rows = Object.entries(learned).flatMap(([projectId, keys]) => keys.map((key) => ({ projectId, key })));
  const save = (next: Record<string, string[]>) => {
    void client.call('settings.set', { approvalBypassAllowed: next }).then(settings.retry, (e: unknown) => toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const drop = (projectId: string, key: string) => {
    const next: Record<string, string[]> = {};
    for (const [p, keys] of Object.entries(learned)) { const left = p === projectId ? keys.filter((k) => k !== key) : [...keys]; if (left.length > 0) next[p] = left; }
    save(next);
  };
  return (
    <div data-bypass-held-list className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{C.sectionHelp}</p>
      <ul className="rounded-xl border border-border bg-card">
        {(Object.keys(BYPASS_HELD.categories) as HeldCategory[]).map((c) => {
          const row = BYPASS_HELD.categories[c];
          return (
            <li key={c} data-held-category={c} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-2 last:border-b-0">
              <span className="text-sm font-medium text-foreground">{row.label}</span>
              <span className="min-w-0 flex-1 text-xs text-muted-foreground">{row.examples}</span>
              {row.learnable ? null : <span className="shrink-0 text-xs text-muted-foreground">{C.neverLearned}</span>}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{C.allowedTitle}: </span>{BYPASS_HELD.allowedExamples}</p>
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-foreground">{C.learnedTitle}</h3>
        {rows.length > 0 ? (confirm
          ? <span className="flex items-center gap-2 text-xs text-muted-foreground">{C.resetConfirm}
              <Button size="xs" variant="outline" onClick={() => { setConfirm(false); save({}); }}>{C.reset}</Button>
              <Button size="xs" variant="ghost-muted" onClick={() => setConfirm(false)}>Cancel</Button></span>
          : <Button size="xs" variant="ghost-muted" onClick={() => setConfirm(true)}>{C.reset}</Button>) : null}
      </div>
      {rows.length === 0 ? <p data-bypass-learned-empty className="text-xs text-muted-foreground">{C.learnedEmpty}</p> : (
        <ul className="rounded-xl border border-border bg-card">
          {rows.map(({ projectId, key }) => (
            <li key={`${projectId}|${key}`} data-bypass-learned={key} className="flex items-center gap-2 border-b border-border px-4 py-2 last:border-b-0">
              <span className="min-w-0 flex-1 truncate text-sm" title={heldKeyLabel(key)}>{heldKeyLabel(key)}</span>
              <span className="min-w-0 shrink truncate text-xs text-muted-foreground" title={projects[projectId]?.name ?? projectId}>{projects[projectId]?.name ?? projectId}</span>
              <Button size="xs" variant="ghost-muted" onClick={() => drop(projectId, key)}>{C.remove}</Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{C.terminalNote} {C.agyNote}</p>
    </div>
  );
}
