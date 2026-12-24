import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { ChevronDown, Files, FileText, GitBranch, Image as ImageIcon, NotebookPen, Server, Square } from 'lucide-react';
import { memo, type ReactNode, useEffect, useMemo, useState } from 'react';
import { useChatRoster } from '../agentruns/useRoster';
import { showAgentRun, showAllAgents } from '../agentruns/agentsMemory';
import { isActive } from '../agentruns/roster';
import { limitBar } from '@idx/protocol/limit-view';
import { useStripFigures } from '../composer/pickers/Figures';
import type { Figure } from '../composer/pickers/figureModel';
import { useDetails } from '../details/useDetails';
import { useHostUi } from '../host/hostSession';
import { openMade } from '../info/infoTab';
import { chatOutputs } from '../info/outputs';
import { shownPath } from '../info/paths';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { usePaneCommands } from '../panel/RightPanel';
import { useProjectCardsSync } from '../projects/cards';
import { ShipAction, useShipState } from '../ship/ShipParts';
import { useGitStatus } from '../ship/useShip';
import type { Message, OrchRow } from '../host/rpc';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { Button, Card, IconButton, limitTextTone, LimitMeter, Meter, Row, StopConfirm, Truncate, useStopConfirm, Tooltip } from '../ui';
import { RENDERER } from '#config';
import { GoalLine } from './GoalLine';
import { useBackgroundCount, plainJobName } from './backgroundCount';
import { shortBranch, useBranchBadge } from './branchBadge';
import { jobTitle } from './jobs';
import { lastSummaryId, MeasuredChip } from './MeasuredChip';
import { VerdictRows } from './VerdictRows';
import { startFreshWithNotes } from './RecapCard';
import { buildTimeline } from './timeline';
import { useMessageFacts } from './useMessageFacts';
import { EMPTY_MESSAGES } from '../store/store';

const P = CALM_SCREEN.card;
const C = CALM_SCREEN.copy;

interface Running { id: string; name: string; since: number | null; stop?: (() => void) | undefined; open: () => void }

/** What runs behind the chat, helpers first, from the same roster the header and the sidebar count. */
const NO_WORKERS: readonly OrchRow[] = [];

function useRunning(sessionId: string): { rows: Running[]; helpers: number; jobs: number; workers: readonly OrchRow[] } {
  const { entries, counts, board } = useChatRoster(sessionId);
  const bg = useBackgroundCount(sessionId);
  const messages = useMessageFacts(sessionId);
  const actions = useActions();
  const panes = usePaneCommands();
  const details = useDetails(sessionId);
  const open = { openPanel: (t: 'info') => panes.open(t) };
  const helpers: Running[] = entries.filter((e) => isActive(e.state)).map((e) => {
    const task = e.run?.item.task;
    return {
      id: e.key, name: e.title, since: e.startedAt ?? task?.startedAt ?? null,
      open: () => (e.run ? showAgentRun(open, sessionId, e.run.id) : showAllAgents(open, sessionId)),
      stop: task ? () => void actions.stopTask(sessionId, task.taskId) : undefined,
    };
  });
  const jobs: Running[] = bg.jobs.filter((t) => t.taskType !== 'local_agent').map((t) => ({
    id: t.taskId, name: plainJobName(jobTitle(t, messages)), since: t.startedAt, open: () => details.open({ kind: 'job', id: t.taskId }),
    stop: !t.detached || t.pid !== undefined ? () => void actions.stopTask(sessionId, t.taskId) : undefined,
  }));
  return { rows: [...helpers, ...jobs], helpers: counts.helpers, jobs: counts.jobs, workers: board && !board.child ? board.rows : NO_WORKERS };
}

function RunningRow({ r }: { r: Running }) {
  const now = useNow(RENDERER.clockTickMs);
  const stop = useStopConfirm();
  return (
    <div data-facts-running={r.id} className="flex min-w-0 flex-col">
      <div className="flex min-w-0 items-center gap-1">
        <Button look="text" variant="quiet" size="sm" onClick={r.open} className={cn(press, 'flex-1 text-foreground')}>
          <span aria-hidden className="inline-flex size-icon-sm shrink-0 items-center justify-center"><span className="size-1.5 rounded-full bg-accent-text" /></span>
          <Truncate text={r.name} className="min-w-0 flex-1 text-left" />
          {r.since !== null ? <span className="shrink-0 tabular-nums text-muted-foreground">{formatDuration(Math.max(0, now - r.since))}</span> : null}
        </Button>
        {r.stop ? <IconButton ref={stop.trigger} label={C.stop(r.name)} size="xs" variant="quiet" aria-expanded={stop.asking} onClick={stop.ask}><Square className="scale-75 fill-current" /></IconButton> : <span aria-hidden className="w-control-xs shrink-0" />}
      </div>
      {stop.asking && r.stop ? <div className="px-2"><StopConfirm destructive initialFocus="cancel" question={C.stopAsk(r.name)} onConfirm={() => { stop.close(); r.stop?.(); }} onCancel={stop.close} /></div> : null}
    </div>
  );
}

const toolResults = (messages: readonly Message[]): number => messages.reduce((n, m) => n + m.parts.filter((p) => p.type === 'tool_result' && p.streaming !== true).length, 0);
/**
 * ticket 1899: the reports and pictures this chat and its helpers made, newest first, each one click away. Changed code is the "files changed" row
 * above. Nothing made, no rows. The list reads the whole chat, so it is built again only when a step has finished, never while words stream.
 */
const MadeRows = memo(function MadeRows({ sessionId, workers }: { sessionId: string; workers: readonly OrchRow[] }) {
  const details = useDetails(sessionId);
  const panes = usePaneCommands();
  const root = useIdx((s) => { const p = s.sessions[sessionId]?.projectId; return p ? s.projects[p]?.path ?? '' : ''; });
  const messages = useMessageFacts(sessionId);
  const finished = useMemo(() => toolResults(messages), [messages]);
  const made = useMemo(() => chatOutputs(buildTimeline(messages, false), root, workers).filter((r) => r.kind !== 'changed'), [finished, root, workers]); // eslint-disable-line react-hooks/exhaustive-deps
  const more = made.length - P.maxMade;
  return (
    <Part>
      {made.slice(0, P.maxMade).map((r) => {
        const { name: path, hover } = shownPath(r.path, root);
        const name = path.slice(path.lastIndexOf('/') + 1);
        const Icon = r.kind === 'picture' ? ImageIcon : FileText;
        return (
          <Button key={r.path} look="text" variant="quiet" size="sm" data-facts-made={name} onClick={() => details.open({ kind: 'file', id: r.path })} className={cn(press, 'text-foreground')}>
            <Icon aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={name} full={hover ? `${name} \u00b7 ${hover}` : path} />
          </Button>
        );
      })}
      {more > 0 ? <Button look="text" variant="quiet" size="sm" data-facts-made-more aria-label={C.moreMadeLabel(more)} onClick={() => openMade(panes, sessionId)} className={cn(press, 'text-muted-foreground')}><span aria-hidden className="size-icon shrink-0" />{C.moreMade(more)}</Button> : null}
    </Part>
  );
});

/** The chat is one turn that took steps: its turn line carries the same time the card would. */
function oneTurnWithSteps(messages: readonly Message[]): boolean {
  const prompts = messages.filter((m) => m.role === 'user' && !m.parts.some((p) => p.type === 'tool_result')).length;
  return prompts <= 1 && messages.some((m) => m.parts.some((p) => p.type === 'tool_use' || p.type === 'thinking'));
}

const line = 'flex min-h-control-sm min-w-0 items-center gap-2 px-2';
/** ticket 1903: every row of the card reads at one size (13 px), a thing to press or a fact alike. */
const press = 'min-w-0 justify-start gap-2 text-meta font-normal';
const Part = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col empty:hidden">{children}</div>;
const FIGURE_NAME = { context: C.context, plan: C.plan, week: C.week } as const;

/**
 * One meter: its name, the bar and a figure that says what the bar draws (the used share). The hover keeps what is left and the reset.
 * A reached or refused limit keeps its words. A figure the agent does not report is not listed.
 */
function FigureLine({ f }: { f: Figure }) {
  const plain = f.id !== 'context' && f.tone !== 'reached' && f.used !== undefined;
  // The window's own name ("5-hour"), taken from the figure's words.
  const window = f.id !== 'context' ? /^(.*?)\s+\d+% left$/.exec(f.short)?.[1] : undefined;
  const words = plain ? C.used(Math.round(f.used!)) : f.short;
  return (
    <Tooltip label={f.hover}>
    <div data-facts-figure={f.id} data-tone={f.tone} className={line}>
      <span className="w-14 shrink-0 text-muted-foreground">{window ?? FIGURE_NAME[f.id]}</span>
      {f.used === undefined ? null : f.id === 'context'
        ? <Meter value={f.used} label={f.hover} tone={f.tone === 'near' ? 'near' : f.tone === 'reached' ? 'reached' : 'ok'} className="w-12 shrink-0" />
        : <LimitMeter bar={limitBar({ percent: f.used, reached: f.tone === 'reached' })} label={f.hover} className="w-12" />}
      <span className={cn('ml-auto min-w-0 truncate tabular-nums', f.tone === 'near' || f.tone === 'reached' ? limitTextTone(f.tone) : 'text-foreground')}>{words}</span>
    </div>
    </Tooltip>
  );
}

/**
 * ticket 1877: one card for a chat's facts: where it runs, the branch, the changes with Commit, what runs behind it, the time, the
 * context and plan. Beside the chat when the column is wide; else one line that opens it. Every row reads the hook the old place read.
 */
export function FactsCard({ sessionId, beside }: { sessionId: string; beside: boolean }) {
  useProjectCardsSync();
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  // ticket 1903: the rows that read the whole chat come once the chat itself is on screen, so opening a chat never waits for them (the card is keyed by chat).
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (typeof requestIdleCallback !== 'function') { setSettled(true); return undefined; }
    const id = requestIdleCallback(() => setSettled(true), { timeout: P.settleMs });
    return () => cancelIdleCallback(id);
  }, []);
  // Folded state per way of standing: the card starts open beside the chat and closed as a line.
  const [open, setOpen] = useState<{ beside: boolean; line: boolean }>({ beside: true, line: false });
  const shown = beside ? open.beside : open.line;
  const toggle = (): void => setOpen((o) => (beside ? { ...o, beside: !o.beside } : { ...o, line: !o.line }));
  const badge = useBranchBadge(sessionId);
  const projectBranch = useIdx((s) => { const p = s.sessions[sessionId]?.projectId; const c = p ? s.projectCards[p] : undefined; return c?.git && c.branch ? c.branch : null; });
  const branch = badge?.branch ?? projectBranch;
  const ship = useShipState(sessionId);
  // While the chat works the count is read again after each step; the commit state and its action stay those of the last finished turn.
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const stepsDone = useIdx((s) => (working ? toolResults(s.messages[sessionId] ?? EMPTY_MESSAGES) : 0));
  const liveGit = useGitStatus(sessionId, working, working ? stepsDone : undefined);
  const git = working ? liveGit ?? ship.git : ship.git;
  const dirty = git?.repo ? git.dirty : null;
  const state = working ? undefined : ship.state;
  const timed = useIdx((s) => working || lastSummaryId(s.messages[sessionId]) !== '');
  const workedTwice = useIdx((s) => oneTurnWithSteps(s.messages[sessionId] ?? EMPTY_MESSAGES));
  const { rows, helpers, jobs, workers } = useRunning(sessionId);
  const figures = useStripFigures(sessionId).filter((f) => f.known);
  const near = figures.filter((f) => f.tone === 'near' || f.tone === 'reached');
  const changes = dirty === null ? C.changes : dirty === 0 ? C.noChanges : C.changedFiles(dirty);
  const runningWords = [helpers > 0 ? C.helpers(helpers) : '', jobs > 0 ? C.jobs(jobs) : ''].filter(Boolean).join(' \u00b7 ');
  const machine = useHostUi((s) => (s.remote ? s.label : null));
  const hide = <IconButton label={C.hide} size="xs" variant="quiet" aria-expanded onClick={toggle}><ChevronDown /></IconButton>;
  const card = (
    <Card padded={false} data-facts-card data-facts-open style={beside ? undefined : { width: P.width }}>
    {/* ticket 1899: no title row and no rules. The first row (the machine when it is not this Mac, else the branch) carries the hide button; parts stand 8 px apart. */}
    <div className="flex min-w-0 flex-col gap-2 p-1.5 type-meta">
      <Part>
        {/* A chat with no branch on this Mac has no first row to carry the button, so the card's name does. */}
        {machine || !branch ? <div className="flex min-w-0 items-center"><div className={cn(line, 'flex-1')}>{machine ? <><Server aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={machine} /></> : <span className="text-muted-foreground">{C.card}</span>}</div>{hide}</div> : null}
        {branch ? <div className="flex min-w-0 items-center"><Button look="text" variant="quiet" size="sm" aria-label={`${C.copyBranch}: ${branch}`} onClick={() => void copyText(branch, 'Branch')} className={cn(press, 'flex-1 text-foreground')}><GitBranch aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={shortBranch(branch)} /></Button>{machine ? null : hide}</div> : null}
        {branch ? (
          <div data-facts-changes className={cn('flex min-w-0 gap-1', state && state.kind !== 'changed' ? 'flex-col items-stretch' : 'items-center')}>
            <Button look="text" variant="quiet" size="sm" aria-label={C.openChanges} onClick={() => actions.openPanel('diff')} className={cn(press, 'flex-1 text-foreground')}><Files aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={!state ? changes : state.kind === 'changed' || (state.kind === 'committed' && state.sha) ? [state.kind === 'committed' && state.sha ? C.committed(state.sha.slice(0, 7)) : changes, state.note].filter(Boolean).join(' \u00b7 ') : state.text} /></Button>
            {state?.action ? <span className="flex shrink-0 justify-end [&_button]:text-meta"><ShipAction sessionId={sessionId} state={state} fixSends={ship.review?.fixSends ?? 0} /></span> : null}
          </div>
        ) : null}
      </Part>
      {settled ? <GoalLine sessionId={sessionId} /> : null}
      {settled ? <><VerdictRows sessionId={sessionId} /><MadeRows sessionId={sessionId} workers={workers} /></> : null}
      {rows.length > 0 ? (
        <Part>
          <div className={cn(line, 'text-muted-foreground')}>{C.running}</div>
          {rows.slice(0, P.maxRows).map((r) => <RunningRow key={r.id} r={r} />)}
          {rows.length > P.maxRows ? <Row size="sm" title={C.moreRunning(rows.length - P.maxRows)} onClick={() => showAllAgents({ openPanel: (t) => actions.openPanel(t) }, sessionId)} /> : null}
        </Part>
      ) : null}
      <Part>
        {/* One finished turn already says its time on its own line: not twice. */}
        {workedTwice || !timed ? null : <div data-facts-worked className={line}><span className="flex-1 text-muted-foreground">{C.worked}</span><MeasuredChip sessionId={sessionId} withSteps className="px-0 text-foreground" /></div>}
        {figures.map((f) => <FigureLine key={f.id} f={f} />)}
      </Part>
      <Part>
        <Button look="text" variant="quiet" size="sm" onClick={() => void startFreshWithNotes(client, actions, store, sessionId)} className={cn(press, 'text-foreground')}><NotebookPen aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />{C.startFresh}</Button>
      </Part>
    </div>
    </Card>
  );
  const summary = (
    <Button look="text" variant="quiet" size="sm" data-facts-card data-facts-line aria-label={C.show} aria-expanded={shown} onClick={toggle} className="min-w-0 max-w-full gap-1.5 font-normal text-muted-foreground">
      <Truncate text={[branch ? shortBranch(branch) : machine ?? C.where, branch && dirty !== 0 ? changes : '', runningWords].filter(Boolean).join(' \u00b7 ')} />
      {near.map((f) => <span key={f.id} className={cn('shrink-0', limitTextTone(f.tone === 'reached' ? 'reached' : 'near'))}>{f.short}</span>)}
      <ChevronDown aria-hidden className="size-icon-sm shrink-0 -rotate-90" />
    </Button>
  );
  if (beside) return <aside aria-label={C.card} className="absolute top-12 right-3 layer-float" style={{ width: P.width }}>{shown ? card : <div className="flex justify-end">{summary}</div>}</aside>;
  return (
    <aside aria-label={C.card} className="relative flex shrink-0 justify-end border-b border-separator px-3 pb-1">
      {summary}
      {shown ? <div className="absolute top-full right-3 layer-float mt-1 rounded-lg bg-background shadow-menu">{card}</div> : null}
    </aside>
  );
}
