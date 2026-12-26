import { NIGHTLY_CHANNEL, UPDATE_CENTRE, UPDATE_PILL, UPDATE_READY, UPDATE_RESTART_SHEET } from '#config';
import { moveFocus } from '../ui/focusPolicy';
import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useClient, useIdx } from '../store/context';
import { useShallow } from 'zustand/react/shallow';
import { Button, Loader, Meter, Tooltip } from '../ui';
import { autoOpenCard, putOffCard, useReadyCard } from './readyCardState';
import { RestartQuestion } from './RestartSheet';
import { closeSheet, requestRestart, sheetState, useRestartSheet } from './restartSheetState';
import { type RestartFacts, type RunCuts, restartFacts, runCuts } from './restartFacts';
import { useRunList } from '../runwatch/useRunList';
import { startUpdate } from './UpdateCentre';
import { useUpdateStatus } from './UpdatePill';
import { appReady, progressOf, setCentre, useCentre } from './updateCentreState';
import { RetryIcon } from '../ui/icons';

const C = UPDATE_CENTRE;

/**
 * Ticket 1113: the update progress line ("Updating OpenCode · 0 of 2 updated", "Restart when idle", a failure with Try again, a download). Self-contained
 * and with no layout of its own: it is meant for the window status strip. Renders nothing when nothing is going on.
 */
/** The progress line above the sidebar footer: agents updating, the app waiting for an idle moment, a failure with Try again, or a download. Nothing when nothing is going on. */
export function UpdateProgress() {
  const client = useClient();
  const app = useUpdateStatus();
  const s = useCentre();
  const armed = app.state === 'ready' && app.waiting === true;
  const p = progressOf(s, app);
  const { stage, inCard } = useRestartSheet();
  const asking = inCard && stage !== 'closed';
  // ticket 1597: the app's own update is one card from the first second: ready, why it waits, what the buttons do. Agents updating, a download and a failure keep their lines.
  const waiting = armed || p?.kind === 'waiting';
  // ticket 1958: the app is being replaced: said once, with no buttons left to press.
  if (app.state === 'ready' && app.installing) return <section aria-label="Update" role="status" data-testid="update-progress" className="mx-2 mb-1 flex items-center gap-2 rounded-md border border-sidebar-border px-2.5 py-2 type-meta text-sidebar-foreground"><Loader className="size-icon-status" />{UPDATE_PILL.restarting}</section>;
  if (appReady(app) && (asking || (stage !== 'installing' && (waiting || p === null)))) return <ReadyGate version={app.version} notes={app.notes} restartOnly={app.restartOnly} applyError={app.applyError} why={app.why} waiting={waiting} asking={asking} onCancel={() => { void preload().update.arm(false); if (s.phase === 'app-wait') setCentre({ phase: 'idle' }); }} />;
  if (!p) return null;
  const G = C.progress;
  const row = (icon: React.ReactNode, text: string, action?: React.ReactNode, extra?: React.ReactNode) => (
    <section aria-label="Update" role="status" data-testid="update-progress" className="mx-2 mb-1 flex flex-col gap-1.5 rounded-md border border-sidebar-border px-2.5 py-2 type-meta">
      <div className="flex min-w-0 items-center gap-2">
        <span aria-hidden className="inline-grid size-icon shrink-0 place-items-center text-muted-foreground [&_svg]:size-icon">{icon}</span>
        <p className={cn('min-w-0 flex-1 text-sidebar-foreground', p.kind === 'failed' ? '' : 'truncate')}>{text}</p>
        {action}
      </div>
      {extra}
    </section>
  );
  switch (p.kind) {
    case 'agents': return row(<Loader className="size-icon-status" />, G.updating(p.name, p.done, p.total));
    case 'waiting': return null;
    case 'restarting': return row(<Loader className="size-icon-status" />, G.restarting);
    case 'done': return row(<Download />, G.updated(p.count));
    case 'failed': return row(<RetryIcon />, p.row.status === 'blocked' ? G.blocked(p.row.name, p.row.error ?? '') : G.failed(p.row.name, p.row.error ?? ''),
      <Button size="sm" variant="secondary" onClick={() => void startUpdate(client, [p.row.id], false)}>{G.retry}</Button>);
    case 'downloading': return row(<Download />, G.downloading(p.version, p.percent), undefined,
      p.percent === undefined || !Number.isFinite(p.percent) ? null : <Meter label="Update download" value={Math.min(100, Math.max(0, p.percent))} valueText={`${Math.round(Math.min(100, Math.max(0, p.percent)))}% downloaded`} />);
  }
}

/**
 * ticket 1597: the facts under the title, from the chats and jobs this window holds right now. ticket 1644: plus the live helpers and background jobs
 * of the host's running list (`run`; undefined = not asked, null = no answer yet: never "Nothing is running").
 */
export function reasonOf(f: RestartFacts, run?: RunCuts | null, commands = 0): string {
  const chats = UPDATE_READY.chats(f.working, f.waiting);
  const live = run ?? { helpers: 0, jobs: 0 };
  // The host's job count replaces the window's own guess whenever the host answered with any.
  const stop = live.helpers + live.jobs === 0 && f.jobsStop > 0 ? UPDATE_RESTART_SHEET.jobsStop(f.jobsStop) : '';
  const running = live.helpers + live.jobs > 0 ? UPDATE_READY.helpersJobs(live.helpers, live.jobs) : '';
  const rest = [stop, running, commands > 0 ? UPDATE_READY.commands(commands) : ''].filter(Boolean).join('. ');
  if (chats === '' && rest === '') return run === null ? UPDATE_READY.unknown : UPDATE_READY.nothing;
  return UPDATE_READY.waiting(chats, rest);
}

/**
 * Ticket 1735: decides whether the card is on screen. Waiting ("When they finish" chosen) always shows it. Otherwise it opens by itself only when
 * nothing is running and the build was not put off, stays open once open, and is brought back by the footer icon. Never takes focus.
 */
function ReadyGate(props: { version: string; notes?: string[] | undefined; restartOnly?: boolean | undefined; applyError?: string | undefined; why?: string | undefined; waiting: boolean; asking: boolean; onCancel: () => void }) {
  const facts = useIdx(useShallow((st) => restartFacts(st)));
  const { list } = useRunList();
  const run = runCuts(list);
  const commands = useCommandCount(props.asking);
  const idle = run !== null && commands !== null && facts.working + facts.waiting + facts.jobsStop + run.helpers + run.jobs + commands === 0;
  const card = useReadyCard();
  useEffect(() => { if (idle || props.applyError) autoOpenCard(props.version); }, [idle, props.version, props.applyError]);
  if (!props.waiting && !props.asking && card.openFor !== props.version) return null;
  return props.asking ? <AskingCard /> : <ReadyCard {...props} commands={commands ?? 0} />;
}

/** ticket 1926: terminal and `!` commands a restart would end; null until the host answered. A host that cannot say counts none here: the restart question asks again. */
function useCommandCount(paused: boolean): number | null {
  const client = useClient();
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    if (paused) return;
    let live = true;
    const tick = (): void => {
      void Promise.resolve().then(() => client.call('restart.preview', {})).then((p) => { if (live) setN(p?.commands?.length ?? 0); }, () => { if (live) setN(0); });
    };
    tick();
    const timer = setInterval(tick, UPDATE_RESTART_SHEET.armedRetryMs);
    return () => { live = false; clearInterval(timer); };
  }, [client, paused]);
  return n;
}

/** ticket 1911: Restart now was pressed on the card: the card is the question now, so there is one pair of buttons and nothing over the chat list. Esc cancels. */
function AskingCard() {
  const cancel = useRef<HTMLButtonElement>(null);
  const { stage } = useRestartSheet();
  useEffect(() => { moveFocus(cancel.current); }, [stage]);
  // The card went away under the question (the update changed, the sidebar was hidden): the question goes with it.
  const here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; queueMicrotask(() => { if (!here.current && sheetState().inCard && sheetState().stage !== 'installing') closeSheet(); }); }; }, []);
  return (
    <section role="group" aria-label={UPDATE_RESTART_SHEET.label} data-testid="update-progress" data-update-card data-kind="asking" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); } }}
      className="mx-2 mb-1 rounded-md border border-sidebar-border px-2.5 py-2">
      <RestartQuestion cancelRef={cancel} />
    </section>
  );
}

/**
 * ticket 1597: "Update ready · <version>" with, when work runs, why it is waiting in plain words, then two buttons: Restart now (opens the confirm
 * when work runs) and When they finish (the restart happens by itself once no chat is working or waiting). While it is already waiting the second
 * button is Cancel. The version is shown whole (it wraps, it is never cut in the middle).
 */
export function ReadyCard({ version, notes, restartOnly, applyError, why, commands = 0, waiting, onCancel }: { version: string; notes?: string[] | undefined; restartOnly?: boolean | undefined; applyError?: string | undefined; why?: string | undefined; commands?: number; waiting: boolean; onCancel: () => void }) {
  const facts = useIdx(useShallow((st) => restartFacts(st)));
  const { list } = useRunList();
  const run = runCuts(list);
  const busyless = run !== null && facts.working + facts.waiting + facts.jobsStop + run.helpers + run.jobs === 0;
  const idle = busyless && commands === 0;
  return (
    <section aria-label="Update" role="status" data-testid="update-progress" data-update-card data-kind="ready" data-waiting={waiting || undefined} className="mx-2 mb-1 flex flex-col gap-2 rounded-md border border-sidebar-border px-2.5 py-2 type-meta">
      <div className="flex min-w-0 items-start gap-2">
        <Download aria-hidden className="mt-0.5 size-icon shrink-0 text-muted-foreground" />
        <Tooltip bare describe={false} label={notes && notes.length > 0 ? notes.join('\n') : ''}>
          <p data-testid="update-ready-title" aria-description={notes && notes.length > 0 ? notes.join('. ') : undefined} className="min-w-0 flex-1 type-ui text-sidebar-foreground [overflow-wrap:anywhere]">{restartOnly ? NIGHTLY_CHANNEL.words.olderBuild : applyError ? UPDATE_PILL.notApplied(version) : UPDATE_READY.title(version)}</p>
        </Tooltip>
      </div>
      {applyError ? <p data-testid="update-ready-error" className="text-foreground [overflow-wrap:anywhere]">{applyError}</p> : null}
      <p data-testid="update-ready-reason" className="text-muted-foreground">{waiting && why ? why : waiting && idle ? UPDATE_READY.quiet : reasonOf(facts, run, commands)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" data-testid="update-ready-restart" onClick={(e) => requestRestart(e.currentTarget)}>{applyError ? UPDATE_PILL.tryAgain : UPDATE_READY.restartNow}</Button>
        {waiting
          ? <Button size="sm" variant="secondary" data-testid="update-ready-cancel" onClick={onCancel}>{UPDATE_RESTART_SHEET.armedCancel}</Button>
          : idle || busyless ? null : <Button size="sm" variant="secondary" data-testid="update-ready-wait" onClick={() => { closeSheet(); void preload().update.arm(true); }}>{UPDATE_READY.whenFinish}</Button>}
        {waiting ? null : <Button size="sm" variant="quiet" data-testid="update-ready-later" onClick={() => putOffCard(version)}>{UPDATE_READY.later}</Button>}
      </div>
    </section>
  );
}
