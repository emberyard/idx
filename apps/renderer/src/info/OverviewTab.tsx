import { CHAT_INFO, PROJECTS_PAGE, RENDERER } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { FileCode, FileText, Image as ImageIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useWorkOpen } from '../agentruns/agentsMemory';
import { RunDot } from '../agentruns/RunDot';
import { type RosterEntry, isActive } from '../agentruns/roster';
import { type RunState } from '../agentruns/runs';
import { useChatRoster } from '../agentruns/useRoster';
import { detailsMemory } from '../details/detailsMemory';
import { useChatTimeline } from '../details/useChatItems';
import { liveStepOf } from '../inbox/liveStep';
import { activeGoal, GoalLine } from '../chat/GoalLine';
import { lastSummaryId, MeasuredChip } from '../chat/MeasuredChip';
import { RecapFacts } from '../chat/RecapCard';
import { latestUsage, useMetered } from '../chat/usage';
import { compactTime, formatUsd } from '../lib/format';
import { EMPTY_MESSAGES } from '../store/store';
import { useNow } from '../lib/useNow';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { Button, Row } from '../ui';
import { chatOutputs, type OutputKind, type OutputRow } from './outputs';
import { shownPath } from './paths';
import { type InfoTab, useMadeAll } from './infoTab';

const ICON: Record<OutputKind, typeof FileText> = { report: FileText, picture: ImageIcon, changed: FileCode };
const dotOf = (e: RosterEntry): RunState => (e.state === 'needs' ? 'needs' : e.state === 'failed' || e.state === 'stopped' ? 'stopped' : e.state === 'done' ? 'done' : 'working');

const Part = ({ id, title, children }: { id: string; title: string; children: React.ReactNode }) => (
  <section data-overview-part={id} aria-label={title} className="flex flex-col pb-3">
    <div role="heading" aria-level={3} className="pb-1 type-caption text-muted-foreground">{title}</div>
    {children}
  </section>
);

/** The chat's time on the app's clock, and its cost for an account billed per token (never a figure on a plan). */
function TimeAndCost({ sessionId }: { sessionId: string }) {
  const metered = useMetered(sessionId);
  const timed = useIdx((s) => s.sessions[sessionId]?.status === 'working' || lastSummaryId(s.messages[sessionId]) !== '');
  const cost = useIdx((s) => (metered ? latestUsage(s.messages[sessionId] ?? EMPTY_MESSAGES)?.totalCostUsd ?? null : null));
  if (!timed && cost === null) return null;
  return (
    <Part id="time" title={CALM_SCREEN.copy.timeAndCost}>
      {timed ? <p className="type-meta text-foreground"><MeasuredChip sessionId={sessionId} withSteps className="px-0" /></p> : null}
      {cost !== null ? <p data-overview-cost className="type-meta tabular-nums text-muted-foreground">{formatUsd(cost)}</p> : null}
    </Part>
  );
}

/** A working chat with nothing made or started yet says the step it is on (the same words as its Home row), never that nothing is running. */
function RunningNow({ sessionId }: { sessionId: string }) {
  const store = useIdxStore();
  const now = useNow(RENDERER.clockTickMs);
  return <p data-testid="info-overview-now" className="py-1 type-meta text-muted-foreground">{liveStepOf(store.getState(), sessionId, now) ?? PROJECTS_PAGE.recentWorking}</p>;
}

/**
 * What the chat and its helpers made, newest first. ticket 1899: "Show all" lists every file in place (it had a tab of its own), and the full list
 * also says when each was written and which ones the chat itself wrote.
 */
function Made({ sessionId, rows, root, onOpen }: { sessionId: string; rows: readonly OutputRow[]; root: string; onOpen(path: string): void }) {
  const T = CHAT_INFO.overview;
  const O = CHAT_INFO.outputsTab;
  const now = useNow(RENDERER.clockTickMs);
  const all = useMadeAll((s) => s.chat === sessionId);
  const more = rows.length > T.rowsMax;
  const full = all && more;
  return (
    <Part id="made" title={T.made}>
      <ul data-info-outputs className="flex flex-col">
        {(full ? rows : rows.slice(0, T.rowsMax)).map((r) => {
          const shown = shownPath(r.path, root);
          const Icon = ICON[r.kind];
          const who = r.by ?? (full ? O.thisChat : null);
          return (
            <li key={r.path}>
              <Row size="lg" title={shown.name} {...(shown.hover ? { titleFull: `${shown.name} \u00b7 ${shown.hover}` } : {})} leading={<Icon aria-hidden className="size-icon-sm text-subtle-foreground" />}
                note={<span className="type-caption text-subtle-foreground">{O.kinds[r.kind]}{who ? ` \u00b7 ${who}` : ''}</span>}
                meta={full && r.at !== null ? <span className="type-caption tabular-nums">{compactTime(r.at, now).replace(/^Today /, '')}</span> : undefined}
                onClick={() => onOpen(r.path)} controlProps={{ 'aria-label': CHAT_INFO.outputs.open(shown.name), 'data-overview-output': shown.name }} />
            </li>
          );
        })}
      </ul>
      {more ? <div><Button size="sm" variant="quiet" data-overview-more="outputs" aria-expanded={full} onClick={() => useMadeAll.getState().set(full ? null : sessionId)}>{full ? CHAT_INFO.tabs.showLess : T.showAllOutputs(rows.length)}</Button></div> : null}
    </Part>
  );
}

/**
 * ticket 1725: the chat at a glance, first tab of Details. Reads only what the window already holds (the thread, the roster and its board); no host
 * call, no model. Every row opens where it opens today. A part with nothing in it is left out, a zero is never printed, and it never takes focus.
 */
export function OverviewTab({ sessionId, projectId, goTo }: { sessionId: string; projectId: string; goTo(tab: InfoTab): void }) {
  const actions = useActions();
  const T = CHAT_INFO.overview;
  const items = useChatTimeline(sessionId);
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const { entries, counts, board } = useChatRoster(sessionId);
  const outputs = useMemo(() => chatOutputs(items, root, board && !board.child ? board.rows : []), [items, root, board]);
  const chats = entries.filter((e) => e.worker);
  const helpers = entries.filter((e) => !e.worker);
  const running = helpers.filter((e) => isActive(e.state));
  const done = helpers.filter((e) => e.state === 'done').length;
  const failed = helpers.filter((e) => e.state === 'failed' || e.state === 'stopped').length;
  const helperRows = [...running, ...helpers.filter((e) => !isActive(e.state))].slice(0, T.rowsMax);
  const workTotal = helpers.length + counts.jobs;
  const facts = useIdx((s) => { const m = s.messages[sessionId] ?? EMPTY_MESSAGES; return activeGoal(m) !== null || lastSummaryId(m) !== ''; });
  const openFile = (path: string) => { detailsMemory.open(sessionId, { kind: 'file', id: path }); actions.openPanel('details'); };
  const openHelper = (key: string) => { useWorkOpen.getState().set(sessionId, key); goTo('work'); };
  if (outputs.length === 0 && chats.length === 0 && workTotal === 0 && !facts) {
    if (working) return <RunningNow sessionId={sessionId} />;
    return <p data-testid="info-overview-empty" className="py-1 type-meta text-subtle-foreground">{T.nothing}</p>;
  }
  return (
    <div data-info-overview aria-label={T.label} className="flex flex-col">
      <GoalLine sessionId={sessionId} />
      <RecapFacts sessionId={sessionId} />
      <TimeAndCost sessionId={sessionId} />
      {outputs.length > 0 ? <Made sessionId={sessionId} rows={outputs} root={root} onOpen={openFile} /> : null}
      {chats.length > 0 ? (
        <Part id="chats" title={T.chats}>
          <ul className="flex flex-col">
            {chats.slice(0, T.rowsMax).map((e) => (
              <li key={e.key}>
                <Row size="lg" title={e.title} leading={<RunDot state={dotOf(e)} label={e.word} />}
                  note={<span className="type-caption text-subtle-foreground">{e.word}</span>}
                  {...(e.worker?.sessionId ? { onClick: () => { void actions.openChat(projectId, e.worker!.sessionId!); } } : {})}
                  controlProps={{ 'aria-label': T.openRow(e.title), 'data-overview-chat': e.key }} />
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
      {workTotal > 0 ? (
        <Part id="helpers" title={T.helpers}>
          <p data-overview-counts className="pb-1 type-meta text-muted-foreground">{T.counts(running.length, done, failed, counts.jobs)}</p>
          <ul className="flex flex-col">
            {helperRows.map((e) => (
              <li key={e.key}>
                <Row size="lg" title={e.title} leading={<RunDot state={dotOf(e)} label={e.word} />}
                  note={<span className="type-caption text-subtle-foreground">{e.word}{e.line ? ` · ${e.line}` : ''}</span>}
                  onClick={() => openHelper(e.key)} controlProps={{ 'aria-label': T.openRow(e.title), 'data-overview-helper': e.key }} />
              </li>
            ))}
          </ul>
          {workTotal > helperRows.length ? <div><Button size="sm" variant="quiet" data-overview-more="work" onClick={() => goTo('work')}>{T.showAllWork(workTotal)}</Button></div> : null}
        </Part>
      ) : null}
    </div>
  );
}
