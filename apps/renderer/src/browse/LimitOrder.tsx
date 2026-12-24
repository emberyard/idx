import { CLI_MARK, LIMIT_CONTINUE } from '#config';
import type { LimitStep } from '@idx/protocol/config-limit-continue';
import { useEffect, useState } from 'react';
import { useClient, useIdx } from '../store/context';
import { isMetered } from '../store/profiles';
import { Button, Dialog, DialogFooter, toast } from '../ui';

const C = LIMIT_CONTINUE;

function stepLabel(step: LimitStep, nameOf: (id: string) => string): string {
  if (step.kind === 'wait') return 'Wait for the reset';
  if (step.kind === 'account') return nameOf(step.profileId);
  const agent = CLI_MARK.names[step.agent as keyof typeof CLI_MARK.names] ?? step.agent;
  return step.profileId ? `${agent} · ${nameOf(step.profileId)}` : agent;
}

/** The project's fallback order: wait, another account, or another agent. A pay per use account can be listed and is never used on its own. */
export function LimitOrderDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const client = useClient();
  const profiles = useIdx((s) => s.profiles);
  const [steps, setSteps] = useState<LimitStep[]>([]);
  const [saved, setSaved] = useState<Record<string, LimitStep[]>>({});
  const [adding, setAdding] = useState<'account' | 'agent' | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void client.call('settings.get', {}).then((r) => {
      if (!live) return;
      const map = (r.limitFallbackByProject ?? {}) as Record<string, LimitStep[]>;
      setSaved(map);
      setSteps(map[projectId] ?? []);
      setReady(true);
    }, () => { if (live) setReady(true); });
    return () => { live = false; };
  }, [client, projectId]);
  const nameOf = (id: string): string => {
    const p = profiles.find((x) => x.id === id);
    if (!p) return id;
    return isMetered(p) ? `${p.label} · ${C.payPerUseMark}` : p.label;
  };
  const full = steps.length >= C.maxSteps;
  const hasWait = steps.some((s) => s.kind === 'wait');
  const add = (step: LimitStep) => {
    if (full) return;
    setSteps((cur) => [...cur, step]);
    setAdding(null);
  };
  const move = (i: number, dir: -1 | 1) => {
    setSteps((cur) => {
      const j = i + dir;
      if (j < 0 || j >= cur.length) return cur;
      const next = [...cur];
      const [row] = next.splice(i, 1);
      if (!row) return cur;
      next.splice(j, 0, row);
      return next;
    });
  };
  const save = () => {
    const next = { ...saved };
    if (steps.length === 0) delete next[projectId];
    else next[projectId] = steps;
    void client.call('settings.set', { limitFallbackByProject: next }).then(onClose, (err: unknown) => {
      toast({ title: "Setting wasn't saved", description: err instanceof Error ? err.message : String(err), tone: 'error' });
    });
  };
  const agents = [...new Set(profiles.map((p) => p.provider))].filter((id) => (C.agents as readonly string[]).includes(id));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={C.orderTitle} description={C.terms}>
      <div className="flex max-h-112 flex-col gap-3 overflow-y-auto px-4 pb-1">
        <p className="text-sm text-muted-foreground">{C.orderHint}</p>
        {steps.length === 0 ? <p className="text-sm text-muted-foreground">{C.orderEmpty}</p> : (
          <ol className="flex flex-col">
            {steps.map((step, i) => (
              <li key={`${step.kind}-${i}`} className="flex items-center gap-2 border-b border-border py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-foreground">{stepLabel(step, nameOf)}</span>
                <Button type="button" size="sm" variant="quiet" disabled={i === 0} onClick={() => move(i, -1)}>{C.up}</Button>
                <Button type="button" size="sm" variant="quiet" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>{C.down}</Button>
                <Button type="button" size="sm" variant="quiet" onClick={() => setSteps((cur) => cur.filter((_, j) => j !== i))}>{C.remove}</Button>
              </li>
            ))}
          </ol>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" disabled={!ready || full || hasWait} onClick={() => add({ kind: 'wait' })}>{C.addWait}</Button>
          <Button type="button" size="sm" variant="secondary" disabled={!ready || full || profiles.length === 0} onClick={() => setAdding(adding === 'account' ? null : 'account')}>{C.addAccount}</Button>
          <Button type="button" size="sm" variant="secondary" disabled={!ready || full || agents.length === 0} onClick={() => setAdding(adding === 'agent' ? null : 'agent')}>{C.addAgent}</Button>
        </div>
        {adding === 'account' ? (
          <div className="flex flex-col border-t border-border">
            {profiles.map((p) => (
              <Button key={p.id} type="button" size="sm" variant="quiet" className="justify-start" onClick={() => add({ kind: 'account', profileId: p.id })}>{nameOf(p.id)}</Button>
            ))}
          </div>
        ) : null}
        {adding === 'agent' ? (
          <div className="flex flex-col border-t border-border">
            {agents.map((id) => (
              <Button key={id} type="button" size="sm" variant="quiet" className="justify-start" onClick={() => add({ kind: 'agent', agent: id })}>{CLI_MARK.names[id as keyof typeof CLI_MARK.names] ?? id}</Button>
            ))}
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>{C.cancel}</Button>
        <Button variant="primary" type="button" disabled={!ready} onClick={save}>{C.save}</Button>
      </DialogFooter>
    </Dialog>
  );
}
