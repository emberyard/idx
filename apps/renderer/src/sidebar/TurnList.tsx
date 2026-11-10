import { cn } from '../lib/cn';
import { ICON_SLOT, LABEL_PAD } from './geometry';
import { RENDERER, TURN } from '#config';
import { useMemo } from 'react';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { placeOf, selectActiveSessionId } from '../store/selectors';
import { matchesTurnFilter } from '../store/turn';
import { SectionLabel } from './marks';
import { SessionRow } from './SessionRow';
import { useTurnFilter } from './turnFilterStore';
import { useTurnEntries } from './useTurnEntries';

/**
 * ticket 502: the chats of the chosen turn filter across every open project, grouped by project, newest first. It takes the place of the
 * sections while a choice is on. Rows are the normal chat rows (menus, drag-out, tags), but cannot be re-ordered here.
 */
export function TurnList() {
  const { filter, set } = useTurnFilter();
  const entries = useTurnEntries();
  const projects = useIdx((s) => s.projects);
  const active = useIdx(selectActiveSessionId);
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const groups = useMemo(() => {
    const by = new Map<string, typeof entries>();
    for (const e of entries.filter((x) => matchesTurnFilter(x.info, filter)).sort((a, b) => b.session.lastEventAt - a.session.lastEventAt)) {
      by.set(e.session.projectId, [...(by.get(e.session.projectId) ?? []), e]);
    }
    return [...by.entries()];
  }, [entries, filter]);
  if (filter === 'all') return null;
  const heading = TURN.filter.heading[filter];
  return (
    <section aria-label={heading} data-sidebar-section="turn-list" data-turn-list={filter} className="flex flex-col gap-px">
      <h2 className={cn('flex h-control-sm items-center gap-2 pl-1 group-label')}><span aria-hidden className={ICON_SLOT} /><SectionLabel label={heading} count={groups.reduce((n, [, g]) => n + g.length, 0)} />
        <button type="button" onClick={() => set('all')} className="ml-auto rounded-md px-1.5 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{TURN.filter.clear}</button>
      </h2>
      {groups.length === 0 ? <p className={cn(LABEL_PAD, 'py-1 pr-2 text-xs text-sidebar-muted-foreground')}>{TURN.filter.empty[filter]}</p> : null}
      {groups.map(([projectId, rows]) => (
        <div key={projectId} className="flex flex-col gap-px" data-turn-group={projectId}>
          <div className={cn(LABEL_PAD, 'truncate pr-2 pt-1 text-xs text-sidebar-muted-foreground')} title={placeOf(projects[projectId])}>{placeOf(projects[projectId])}</div>
          {rows.map((e) => (
            <SessionRow key={e.session.id} session={e.session} now={now} active={active === e.session.id} onSelect={() => void actions.openChat(projectId, e.session.id)} />
          ))}
        </div>
      ))}
    </section>
  );
}
