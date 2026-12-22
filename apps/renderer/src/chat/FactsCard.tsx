import { CALM_PROTO } from '@idx/protocol/config-calm-proto';
import { ChevronDown, Files, GitBranch, Laptop, NotebookPen, Square } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useChatRoster } from '../agentruns/useRoster';
import { showAgentRun, showAllAgents } from '../agentruns/agentsMemory';
import { isActive } from '../agentruns/roster';
import { useStripFigures } from '../composer/pickers/Figures';
import type { Figure } from '../composer/pickers/figureModel';
import { useDetails } from '../details/useDetails';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { formatDuration } from '../lib/format';
import { useNow } from '../lib/useNow';
import { usePaneCommands } from '../panel/RightPanel';
import { useProjectCardsSync } from '../projects/cards';
import { ShipAction, useShipState } from '../ship/ShipParts';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { Button, IconButton, limitTextTone, Meter, Row, StopConfirm, Truncate, useStopConfirm } from '../ui';
import { RENDERER } from '#config';
import { useBackgroundCount, plainJobName } from './backgroundCount';
import { shortBranch, useBranchBadge } from './branchBadge';
import { jobTitle } from './jobs';
import { MeasuredChip } from './MeasuredChip';
import { startFreshWithNotes } from './RecapCard';
import { EMPTY_MESSAGES } from '../store/store';

const P = CALM_PROTO.card;
const C = CALM_PROTO.copy;

interface Running { id: string; name: string; since: number | null; stop?: (() => void) | undefined; open: () => void }

/** What runs behind the chat, helpers first, from the same roster the header and the sidebar count. */
function useRunning(sessionId: string): { rows: Running[]; helpers: number; jobs: number } {
  const { entries, counts } = useChatRoster(sessionId);
  const bg = useBackgroundCount(sessionId);
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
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
  return { rows: [...helpers, ...jobs], helpers: counts.helpers, jobs: counts.jobs };
}

function RunningRow({ r }: { r: Running }) {
  const now = useNow(RENDERER.clockTickMs);
  const stop = useStopConfirm();
  return (
    <div data-facts-running={r.id} className="flex min-w-0 flex-col">
      <div className="flex min-w-0 items-center gap-1">
        <Button look="text" variant="quiet" size="sm" onClick={r.open} className="min-w-0 flex-1 justify-start gap-2 px-2 font-normal text-foreground">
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

const line = 'flex min-h-control-sm min-w-0 items-center gap-2 px-2';
const Part = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col border-t border-separator py-1.5 first:border-t-0">{children}</div>;
const FIGURE_NAME = { context: C.context, plan: C.plan, week: C.week } as const;

/** One meter: its name, the bar and the figure the box's strip showed. A figure the agent does not report is not listed. */
function FigureLine({ f }: { f: Figure }) {
  // One name per line: the window's own ("5-hour", "Week"), then what is left; a limit that is reached keeps its words.
  const left = f.id !== 'context' && f.tone !== 'reached' && f.used !== undefined ? /^(.*?)\s+(\d+% left)$/.exec(f.short) : null;
  // The card has room for the figure, not the reset too: that is in the hover, as in the narrow strip.
  return (
    <div data-facts-figure={f.id} data-tone={f.tone} className={line} title={f.hover}>
      <span className="w-14 shrink-0 text-muted-foreground">{left?.[1] ?? FIGURE_NAME[f.id]}</span>
      {f.used !== undefined ? <Meter value={f.used} label={f.hover} tone={f.tone === 'near' ? 'near' : f.tone === 'reached' ? 'reached' : 'ok'} className="w-12 shrink-0" /> : null}
      <span className={cn('ml-auto min-w-0 truncate tabular-nums', f.tone === 'near' || f.tone === 'reached' ? limitTextTone(f.tone) : 'text-foreground')}>{left?.[2] ?? f.short}</span>
    </div>
  );
}

/**
 * ticket 1877 (prototype): one card for a chat's facts: where it runs, the branch, the changes with Commit, what runs behind it, the time, the
 * context and plan. Beside the chat when the column is wide; else one line that opens it. Every row reads the hook the old place read.
 */
export function FactsCard({ sessionId, beside }: { sessionId: string; beside: boolean }) {
  useProjectCardsSync();
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  // Folded state per way of standing: the card starts open beside the chat and closed as a line.
  const [open, setOpen] = useState<{ beside: boolean; line: boolean }>({ beside: true, line: false });
  const shown = beside ? open.beside : open.line;
  const toggle = (): void => setOpen((o) => (beside ? { ...o, beside: !o.beside } : { ...o, line: !o.line }));
  const badge = useBranchBadge(sessionId);
  const projectBranch = useIdx((s) => { const p = s.sessions[sessionId]?.projectId; const c = p ? s.projectCards[p] : undefined; return c?.git && c.branch ? c.branch : null; });
  const branch = badge?.branch ?? projectBranch;
  const ship = useShipState(sessionId);
  const dirty = ship.git?.repo ? ship.git.dirty : null;
  const { rows, helpers, jobs } = useRunning(sessionId);
  const figures = useStripFigures(sessionId).filter((f) => f.known);
  const near = figures.filter((f) => f.tone === 'near' || f.tone === 'reached');
  const changes = dirty === null ? C.changes : dirty === 0 ? C.noChanges : C.changedFiles(dirty);
  const runningWords = [helpers > 0 ? C.helpers(helpers) : '', jobs > 0 ? C.jobs(jobs) : ''].filter(Boolean).join(' \u00b7 ');
  const card = (
    <div data-facts-card data-facts-open className="flex min-w-0 flex-col rounded-xl bg-card px-1.5 py-1 type-meta text-foreground ring-1 ring-inset ring-separator" style={beside ? undefined : { width: P.width }}>
      <div className="flex min-h-control-sm items-center pl-2">
        <h2 className="flex-1 group-label text-muted-foreground">{C.chat}</h2>
        <IconButton label={C.hide} size="xs" variant="quiet" aria-expanded onClick={toggle}><ChevronDown /></IconButton>
      </div>
      <Part>
        <div className={line}><Laptop aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><span>{C.where}</span></div>
        {branch ? <Button look="text" variant="quiet" size="sm" aria-label={`${C.copyBranch}: ${branch}`} onClick={() => void copyText(branch, 'Branch')} className="min-w-0 justify-start gap-2 px-2 font-normal text-foreground"><GitBranch aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={shortBranch(branch)} /></Button> : null}
        {branch ? (
          <div data-facts-changes className={cn('flex min-w-0 gap-1', ship.state && ship.state.kind !== 'changed' ? 'flex-col items-stretch' : 'items-center')}>
            <Button look="text" variant="quiet" size="sm" aria-label={C.openChanges} onClick={() => actions.openPanel('diff')} className="min-w-0 flex-1 justify-start gap-2 px-2 font-normal text-foreground"><Files aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><Truncate text={ship.state && ship.state.kind !== 'changed' ? ship.state.text : changes} /></Button>
            {ship.state?.action ? <span className="flex shrink-0 justify-end"><ShipAction sessionId={sessionId} state={ship.state} fixSends={ship.review?.fixSends ?? 0} /></span> : null}
          </div>
        ) : null}
      </Part>
      {rows.length > 0 ? (
        <Part>
          <div className={cn(line, 'text-muted-foreground')}>{C.running}</div>
          {rows.slice(0, P.maxRows).map((r) => <RunningRow key={r.id} r={r} />)}
          {rows.length > P.maxRows ? <Row size="sm" title={C.moreRunning(rows.length - P.maxRows)} onClick={() => showAllAgents({ openPanel: (t) => actions.openPanel(t) }, sessionId)} /> : null}
        </Part>
      ) : null}
      <Part>
        <div className={cn(line, 'has-[[data-testid=chat-measured]]:flex hidden')}><span className="flex-1 text-muted-foreground">{C.worked}</span><MeasuredChip sessionId={sessionId} withSteps className="px-0 text-foreground" /></div>
        {figures.map((f) => <FigureLine key={f.id} f={f} />)}
      </Part>
      <Part>
        <Button look="text" variant="quiet" size="sm" onClick={() => void startFreshWithNotes(client, actions, store, sessionId)} className="justify-start gap-2 px-2 font-normal text-foreground"><NotebookPen aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />{C.startFresh}</Button>
      </Part>
    </div>
  );
  const summary = (
    <Button look="text" variant="quiet" size="sm" data-facts-card data-facts-line aria-label={C.show} aria-expanded={shown} onClick={toggle} className="min-w-0 max-w-full gap-1.5 rounded-lg px-2 font-normal text-muted-foreground">
      <Truncate text={[branch ? shortBranch(branch) : C.where, branch && dirty !== 0 ? changes : '', runningWords].filter(Boolean).join(' \u00b7 ')} />
      {near.map((f) => <span key={f.id} className={cn('shrink-0', limitTextTone(f.tone === 'reached' ? 'reached' : 'near'))}>{f.short}</span>)}
      <ChevronDown aria-hidden className="size-icon-sm shrink-0 -rotate-90" />
    </Button>
  );
  if (beside) return <aside aria-label={C.chat} className="absolute top-12 right-3 layer-float" style={{ width: P.width }}>{shown ? card : <div className="flex justify-end">{summary}</div>}</aside>;
  return (
    <aside aria-label={C.chat} className="relative flex shrink-0 justify-end border-b border-separator px-3 pb-1">
      {summary}
      {shown ? <div className="absolute top-full right-3 layer-float mt-1 rounded-xl bg-background shadow-lg">{card}</div> : null}
    </aside>
  );
}
