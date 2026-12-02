import { RUN_WATCH, type RunRuleId } from '@idx/protocol/config-run-watch';
import { runAge, runWho, type RunItem, type RunList } from '@idx/protocol/run-watch';
import { TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatBytes, formatTokens } from '../lib/format';
import { useActions, useClient } from '../store/context';
import { Button, toast, Truncate } from '../ui';
import { Card } from './parts';

const C = RUN_WATCH.copy;

/** One line of facts for a thing: kind, who started it, how long, last activity, tokens, parent, proof, memory. Pure, so tests read it. */
export function itemFacts(i: RunItem, now: number, rss?: number): string {
  const who = runWho(i);
  const parent = i.parent === 'gone' ? C.parentGone : i.parent === 'archived' ? C.parentArchived : null;
  return [
    C.kind[i.kind], who ? C.startedBy(who) : null,
    i.startedAt !== null ? C.since(runAge(Math.max(0, now - i.startedAt))) : null,
    i.activityObserved ? (i.lastActivityAt !== null ? C.lastActive(runAge(Math.max(0, now - i.lastActivityAt))) : null) : C.notObserved,
    i.tokens !== null ? C.tokens(formatTokens(i.tokens)) : null, parent, i.alive === 'record' ? C.record : null,
    rss !== undefined ? formatBytes(rss) : null,
  ].filter((x): x is string => x !== null).join(' · ');
}

/**
 * ticket 1604: Settings ▸ Diagnostics ▸ Running now: the host's one list, grouped by project and then by chat, each row with its flags, Stop and Clear. Stop and
 * Clear go through the host (`running.stop`, `running.clear`); the list reads again when the host says it changed.
 */
export function RunWatchRows({ list, now, rss, onChanged }: { list: RunList; now: number; rss: ReadonlyMap<string, number>; onChanged(): void }) {
  const client = useClient();
  const actions = useActions();
  const busy = useRef(new Set<string>());
  const [, bump] = useState(0);
  const act = async (id: string, what: 'stop' | 'clear') => {
    if (busy.current.has(id)) return;
    busy.current.add(id); bump((n) => n + 1);
    try {
      if (what === 'stop') {
        const r = await client.call('running.stop', { id });
        if (!r.stopped) toast({ title: C.notFound, tone: 'neutral' });
      } else {
        const r = await client.call('running.clear', { id });
        toast({ title: r.cleared ? C.cleared : C.notFound, tone: 'neutral' });
      }
    } catch (e) {
      toast({ title: C.stopFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally { busy.current.delete(id); bump((n) => n + 1); onChanged(); }
  };
  // Project, then chat: a chat's own row heads its group; helpers, jobs and programs it started sit under it.
  const byProject = new Map<string, { name: string; chats: Map<string, RunItem[]> }>();
  for (const i of list.items) {
    const pk = i.projectId ?? '';
    const p = byProject.get(pk) ?? { name: i.project ?? C.noProject, chats: new Map<string, RunItem[]>() };
    const ck = i.sessionId ?? i.id;
    p.chats.set(ck, [...(p.chats.get(ck) ?? []), i]);
    byProject.set(pk, p);
  }
  const rank = (i: RunItem): number => (i.kind === 'chat' || i.kind === 'worker' ? 0 : 1);
  return (
    <div className="flex flex-col gap-3" data-testid="run-watch-list">
      {list.items.length === 0 ? <Card><p className="px-4 py-3 text-xs text-muted-foreground" data-testid="run-watch-empty">{C.empty}</p></Card> : null}
      {[...byProject.entries()].map(([pid, p]) => (
        <Card key={pid || 'none'}>
          <p className="group-label px-4 pt-3 text-muted-foreground" data-run-project={pid}>{p.name}</p>
          <ul className="flex flex-col divide-y divide-border">
            {[...p.chats.entries()].flatMap(([, rows]) => [...rows].sort((a, b) => rank(a) - rank(b))).map((i) => (
              <li key={i.id} data-run-item={i.id} data-run-kind={i.kind} className="flex flex-col gap-1 px-4 py-2">
                <div className="flex items-baseline gap-2">
                  <Truncate text={i.name} className={i.kind === 'chat' || i.kind === 'worker' ? 'text-sm font-medium' : 'pl-3 text-sm'} />
                  <span className="ml-auto flex shrink-0 items-center gap-1">
                    {i.sessionId && i.projectId ? <Button size="sm" variant="ghost" onClick={() => void actions.openChat(i.projectId!, i.sessionId!)}>{C.open}</Button> : null}
                    {i.canStop ? <Button size="sm" variant="ghost" disabled={busy.current.has(i.id)} aria-label={`${C.stop} ${i.name}`} onClick={() => void act(i.id, 'stop')}>{C.stop}</Button> : null}
                    {i.canClear ? <Button size="sm" variant="ghost" disabled={busy.current.has(i.id)} aria-label={`${C.clear} ${i.name}`} onClick={() => void act(i.id, 'clear')}>{C.clear}</Button> : null}
                  </span>
                </div>
                <p className="type-meta text-muted-foreground" data-run-facts>{itemFacts(i, now, i.sessionId && (i.kind === 'chat' || i.kind === 'worker') ? rss.get(i.sessionId) : undefined)}</p>
                {i.flags.map((f) => (
                  <p key={f.rule} data-run-flag={f.rule} className="text-xs"><span className="font-medium text-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{RUN_WATCH.rules[f.rule as RunRuleId].word}</span> <span className="text-muted-foreground">{f.text}</span></p>
                ))}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
