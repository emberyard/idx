import { NEEDS_YOU, PROJECTS_PAGE, RENDERER } from '#config';
import { plainStop } from '../lib/plainError';
import { skipLead } from '@idx/protocol/config-chatstd';
import { useMemo } from 'react';
import { askText, byUrgency, firstSentence, needsKind, singleQuestion } from '../inbox/inboxModel';
import { liveStepOf } from '../inbox/liveStep';
import { useDoneToday } from '../inbox/useDoneToday';
import { usePendingRequests } from '../inbox/usePendingRequests';
import { useWorkingMessages } from '../inbox/useWorkingMessages';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useReadingWidth } from '../lib/readingWidth';
import { useNow } from '../lib/useNow';
import { nestedUnder } from '../sidebar/nest';
import { RowAgentMark, RowMark, type RowMarkKind } from '../sidebar/marks';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useShell } from '../shell/AppShell';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { useNewChatText } from '../store/newChatText';
import { placeOf, sessionLabel } from '../store/selectors';
import { Button, TextLink } from '../ui';
import { useSaidAbove } from '../work/columnOn';
import { useReviewRows } from '../work/useReviewRows';

/** The state of a Recent row, in the order the rows are listed: needs you, working, failed, finished. */
type State = 'needs' | 'working' | 'failed' | 'done';
const MARK: Record<State, RowMarkKind | null> = { needs: 'needs', working: 'running', failed: 'failed', done: null };
const WORD: Record<State, string> = { needs: NEEDS_YOU.label, working: PROJECTS_PAGE.recentWorking, failed: NEEDS_YOU.cause.error, done: '' };

interface Item { id: string; projectId: string; state: State; title: string; place: string; line: string; at: number; session: NeedsYouEntry['session'] }

/** What a chat that waits on you is asking, in plain words (the same reading the inbox rows use). */
function askOf(e: NeedsYouEntry, fetched: ReadonlySet<string>): string {
  const kind = needsKind(e.waiting, fetched);
  const request = e.waiting.requests[0];
  if (request && (kind === 'tool' || kind === 'edit')) return askText(request);
  const q = request && kind === 'question' ? singleQuestion(request) : null;
  return q?.question ?? e.waiting.attention?.summary ?? (plainStop(e.session.lastError) || NEEDS_YOU.cause[e.waiting.cause]);
}

const RANK: Record<State, number> = { needs: 0, working: 1, failed: 2, done: 3 };

/**
 * Design v5, New chat: under the message box, ONE section: up to five chats, the ones that need you first, then the ones working, then the ones that
 * failed, then the finished by time, from every project (closed ones too). Each row: its state mark, the title, its project (ticket 1711), one line of what it
 * is doing or its last result, and its age. With no chats
 * the section is absent. It steps aside while the person types (the matching-chat suggestions take that place).
 */
export function RecentChats() {
  const actions = useActions();
  const store = useIdxStore();
  const width = useReadingWidth();
  const typing = useNewChatText((t) => t.text.trim() !== '');
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const pendingArchive = useIdx((s) => s.pendingArchive);
  const needsAll = useNeedsYouList();
  const fetched = usePendingRequests(needsAll);
  const done = useDoneToday();
  // ticket 1899: with the sidebar open, what waits on you, works or is ready to review stands in it, a hand's width away: Recent is then the rest.
  const { wide } = useShell();
  const beside = useSaidAbove() && wide;
  const docked = useIdx((s) => s.sidebarOpen) && beside;
  const review = useReviewRows();
  const now = useNow(RENDERER.ageTickMs);
  const items = useMemo<Item[]>(() => {
    const listed = (x: NeedsYouEntry['session']): boolean => !x.archived && !pendingArchive[x.id] && projects[x.projectId] !== undefined && !projects[x.projectId]!.archived;
    const needs = byUrgency(needsAll, fetched).filter((e) => listed(e.session));
    const taken = new Set(needs.map((e) => e.sessionId));
    const asked: Item[] = needs.map((e) => ({
      id: e.sessionId, projectId: e.projectId, state: e.waiting.cause === 'error' ? 'failed' : 'needs',
      title: sessionLabel(e.session), place: placeOf(projects[e.projectId]), line: askOf(e, fetched), at: e.since, session: e.session,
    }));
    const results = new Map(done.results.map((r) => [r.sessionId, r]));
    const rest: Item[] = Object.values(sessions).filter((x) => listed(x) && !taken.has(x.id)).map((x) => {
      const at = x.lastActivityAt ?? x.lastEventAt;
      const r = results.get(x.id);
      const state: State = x.status === 'working' ? 'working' : x.status === 'error' || r?.outcome === 'failed' ? 'failed' : 'done';
      const spoken = x.status === 'error' ? plainStop(x.lastError) : r?.spokenSummary;
      const line = state === 'working' ? '' : firstSentence(spoken ? skipLead(spoken) : null) ?? firstSentence(x.smart?.summary ? skipLead(x.smart.summary) : null) ?? firstSentence(x.preview ? skipLead(x.preview) : null) ?? '';
      return { id: x.id, session: x, projectId: x.projectId, state, title: sessionLabel(x), place: placeOf(projects[x.projectId]), line, at: state === 'working' ? x.turnStartedAt ?? at : at };
    });
    // Needs you first (the inbox's own order, most urgent first), then working, failed and finished, each newest first.
    const order = new Map(asked.map((x, i) => [x.id, i]));
    const inSidebar = new Set<string>(docked ? review.map((r) => r.session.id) : []);
    // A lead stands under Working while a worker of its runs.
    if (docked) for (const x of rest) if (x.state === 'working') { const lead = nestedUnder(x.session, { sessions, pendingArchive }, { has: () => false }); if (lead) inSidebar.add(lead); }
    const kept = docked ? rest.filter((x) => x.state !== 'working' && !inSidebar.has(x.id)) : [...asked, ...rest];
    return kept.sort((a, b) => RANK[a.state] - RANK[b.state] || (a.state === 'needs' ? (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) : b.at - a.at)).slice(0, PROJECTS_PAGE.recentMax);
  }, [needsAll, fetched, sessions, projects, pendingArchive, done.results, docked, review]);
  const workingIds = useMemo(() => items.filter((i) => i.state === 'working').map((i) => i.id), [items]);
  useWorkingMessages(workingIds);
  if (typing || items.length === 0) return null;
  return (
    <section aria-label={PROJECTS_PAGE.recentHeading} data-recent-chats className={cn('mx-auto w-full px-gutter pt-7', width)}>
      <div className="flex items-baseline justify-between px-3 pb-1">
        <p data-recent-label className="type-caption font-medium text-subtle-foreground">{PROJECTS_PAGE.recentHeading}</p>
        <TextLink tone="inherit" data-recent-all onClick={() => actions.openAllChats()} className="type-caption text-subtle-foreground no-underline hover:text-foreground hover:underline">{PROJECTS_PAGE.recentAll}</TextLink>
      </div>
      <ul className="flex flex-col">
        {items.map((x) => {
          const step = x.state === 'working' ? liveStepOf(store.getState(), x.id, now) ?? PROJECTS_PAGE.recentWorking : x.line;
          const age = formatAge(Math.max(0, now - x.at));
          const mark = MARK[x.state];
          return (
            <li key={x.id} className="h-10.5">
              <Button variant="ghost" size="sm" data-recent-chat={x.id} data-recent-state={x.state} aria-label={PROJECTS_PAGE.recentOpen(x.title, x.place, age)}
                onClick={() => { void actions.openChat(x.projectId, x.id); }}
                className={cn('grid min-h-10.5 w-full min-w-0 grid-cols-[minmax(0,calc(var(--idx-size-spacing)*75))_minmax(0,calc(var(--idx-size-spacing)*36))_minmax(0,1fr)_auto] items-center gap-3 ps-3 pe-3 text-left font-normal type-ui',
                  x.state === 'done' ? 'text-subtle-foreground' : 'text-foreground')}>
                {/* ticket 1806: the status glyph sits inside the title cell, after the title, so the agent marks and titles share one column on every row. */}
                <span data-recent-title className="flex min-w-0 items-center gap-2"><RowAgentMark session={x.session} /><span className="min-w-0 truncate">{x.title}</span>{mark ? <span data-recent-mark className="shrink-0"><RowMark kind={mark} label={WORD[x.state]} /></span> : null}</span>
                {/* ticket 1711: the project, its tab open or closed (a click reopens it), so the latest chats of every project read at a glance. */}
                <span data-recent-place data-testid="recent-chat-project" className="min-w-0 truncate text-muted-foreground">{x.place}</span>
                <span data-recent-line className="min-w-0 truncate text-muted-foreground">{step}</span>
                <time data-recent-age className="type-caption tabular-nums text-subtle-foreground">{age}</time>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
