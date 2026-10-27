import { OBSERVER, RENDERER } from '#config';
import { useMemo } from 'react';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { FoldChevron } from '../ui/Fold';
import { useSidebarFold } from './layout';
import { useActions, useIdx } from '../store/context';
import { useObserverStore } from '../store/observerStore';
import { placeOf, sessionLabel } from '../store/selectors';

/**
 * ticket 514: the Watch list: the chats that need a look, one line each (cause word, age, where, which chat), newest problem first. A click
 * opens the chat. It is there only while something is found, so a quiet sidebar stays quiet; the words are plain text in the warning
 * colour (no fill), the same quiet language as the rest of the rail. Snooze and the rules are in the chat menu and Settings.
 */
export function WatchList() {
  const list = useObserverStore((s) => s.list);
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const actions = useActions();
  const now = useNow(RENDERER.ageTickMs);
  const fold = useSidebarFold('watch');
  const rows = useMemo(() => list.flatMap((f) => { const s = sessions[f.sessionId]; return s ? [{ f, s }] : []; }), [list, sessions]);
  if (rows.length === 0) return null;
  const C = OBSERVER.copy;
  const shown = rows.slice(0, OBSERVER.listMax);
  return (
    <section aria-label={C.aria} data-watch-list={rows.length} className="flex flex-col gap-px px-2 pt-1.5">
      {/* ticket 617: the heading folds the lines (remembered); a right-click offers Hide Watch. */}
      <h2 data-section-head className="text-2xs font-medium text-sidebar-subtle-foreground">
        <button type="button" aria-expanded={fold.open} onClick={() => fold.set(!fold.open)} className="flex items-center gap-1 rounded-md px-1.5 transition-quick hover:text-sidebar-foreground">
          <FoldChevron open={fold.open} className="size-icon-status text-sidebar-subtle-foreground" />{C.heading} <span className="tabular-nums">{rows.length}</span>
        </button>
      </h2>
      {fold.open ? shown.map(({ f, s }) => {
        const age = formatAge(Math.max(0, Math.max(now, f.since) - f.from));
        const where = placeOf(projects[s.projectId]);
        return (
          <button key={s.id} type="button" data-watch-row={s.id} data-watch-rule={f.rule} title={`${f.text} ${C.jump}.`} aria-label={`${C.markAria(OBSERVER.rules[f.rule].word, age)}: ${sessionLabel(s)}, ${where}`}
            onClick={() => void actions.openChat(s.projectId, s.id)}
            className="flex min-w-0 items-baseline gap-1.5 rounded-md px-1.5 py-0.5 text-left text-xs transition-quick hover:bg-sidebar-row-hover">
            <span className="shrink-0 whitespace-nowrap font-medium text-warning-foreground">{OBSERVER.rules[f.rule].word} <span className="tabular-nums">{age}</span></span>
            <span className="min-w-0 truncate text-sidebar-muted-foreground">{where} · {sessionLabel(s)}</span>
          </button>
        );
      }) : null}
      {fold.open && rows.length > shown.length ? <p className="px-1.5 text-2xs text-sidebar-subtle-foreground">{C.more(rows.length - shown.length)}</p> : null}
    </section>
  );
}
