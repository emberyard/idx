import { BACKGROUND_JOBS, BACKGROUND_WORK, revealInFolderLabel } from '#config';
import { Copy, FolderOpen } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { outputFileOf } from '../chat/ChatStatus';
import { jobTitle } from '../chat/jobs';
import { chatTasks, type TaskPart } from '../chat/timeline';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { uiPlatform } from '../lib/format';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, StatusGlyph, Tooltip, Truncate } from '../ui';
import { LinesViewer } from './LinesViewer';
import { RetryIcon } from '../ui/icons';

type LogReason = 'no_file' | 'refused' | 'unreadable' | 'failed' | null;
interface LogState { lines: string[]; reason: LogReason; truncated: boolean; loaded: boolean }

/** The job's state in words and its glyph (a detached job that ended has no exit code: Ended, never Done). */
function jobState(t: TaskPart): { glyph: 'working' | 'error' | 'done' | 'idle'; label: string } {
  if (t.status === 'running') return { glyph: 'working', label: t.taskType.includes('monitor') ? BACKGROUND_WORK.waiting : BACKGROUND_WORK.running };
  if (t.status === 'failed') return { glyph: 'error', label: BACKGROUND_WORK.failed };
  if (t.status === 'stopped') return { glyph: 'idle', label: BACKGROUND_WORK.stopped };
  return { glyph: 'done', label: t.exitUnknown ? BACKGROUND_WORK.ended : BACKGROUND_WORK.finished };
}

const reasonText = (r: LogReason): string | undefined =>
  r === 'no_file' ? BACKGROUND_WORK.log.noFile : r === 'refused' ? BACKGROUND_WORK.log.refused : r === 'unreadable' ? BACKGROUND_WORK.log.unreadable : r === 'failed' ? BACKGROUND_WORK.log.failed : undefined;

/** The nearest ancestor that scrolls (the Details body), so following the end scrolls only the panel. */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return p;
  }
  return null;
}

/**
 * ticket 1410: "View log" opens the job's output here, never in another app (a `.output` file has no app on macOS). The host reads only the
 * job's own file in the project or a scratch folder (`session.jobTail` with `full`); this view reads nothing itself. While the job runs the
 * log is asked for again every `tailPollMs` and the view stays at its end unless the person scrolled up. Copy, Copy path and Reveal in Finder
 * are the quiet secondary actions; focus never moves.
 */
export function JobLogView({ chat, taskId }: { chat: string; taskId: string }) {
  const actions = useActions();
  const messages = useIdx((s) => s.messages[chat] ?? EMPTY_MESSAGES);
  const task = useMemo(() => chatTasks(messages).find((t) => t.taskId === taskId), [messages, taskId]);
  const running = task?.status === 'running';
  const file = task ? outputFileOf(task, messages) : null;
  const [log, setLog] = useState<LogState>({ lines: [], reason: null, truncated: false, loaded: false });
  const hasTask = task !== undefined;
  const [attempt, setAttempt] = useState(0);
  const retry = (): void => setAttempt((n) => n + 1);
  useEffect(() => {
    if (!hasTask) return undefined;
    let alive = true;
    // One read at a time: a slow read of a big log is never stacked under the next tick.
    let busy = false;
    const pull = (): void => {
      if (busy) return;
      busy = true;
      void actions.jobLog(chat, taskId).then((r) => {
        busy = false;
        if (!alive) return;
        setLog((prev) => {
          // A failed read keeps the lines already shown (a running log does not flash a message); it says so only when there is nothing yet.
          if (r.reason === 'failed' && prev.lines.length > 0) return prev;
          return prev.loaded && prev.reason === r.reason && prev.truncated === r.truncated && prev.lines.length === r.lines.length && prev.lines.every((l, i) => l === r.lines[i])
            ? prev
            : { ...r, loaded: true };
        });
      });
    };
    pull();
    if (!running) return () => { alive = false; };
    const t = window.setInterval(pull, BACKGROUND_JOBS.tailPollMs);
    return () => { alive = false; window.clearInterval(t); };
  }, [actions, chat, taskId, running, hasTask, attempt]);

  // Follow the end while running: on at open, off once the person scrolls up, on again when they come back down.
  const endRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [followingShown, setFollowingShown] = useState(true);
  useEffect(() => {
    const sc = scrollerOf(endRef.current);
    if (!sc) return undefined;
    const onScroll = (): void => {
      const at = sc.scrollHeight - sc.scrollTop - sc.clientHeight <= BACKGROUND_JOBS.logFollowSlackPx;
      following.current = at;
      setFollowingShown(at);
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    return () => sc.removeEventListener('scroll', onScroll);
  }, [log.loaded]);
  useLayoutEffect(() => {
    if (!log.loaded || !following.current) return;
    const sc = scrollerOf(endRef.current);
    if (sc) sc.scrollTop = sc.scrollHeight;
  }, [log]);

  if (!task) return <div data-testid="job-log-view" data-state="gone" className="p-3 text-sm text-muted-foreground">{BACKGROUND_WORK.log.gone}</div>;
  const state = jobState(task);
  const title = jobTitle(task, messages);
  const text = log.lines.join('\n');
  const why = reasonText(log.reason);
  return (
    <div data-testid="job-log-view" data-status={task.status} data-reason={log.reason ?? undefined} className="flex min-w-0 flex-col gap-3 p-3">
      {/* The name, state and ways out stay in view while the log follows its end. */}
      <div data-job-log-head className="sticky top-0 layer-sticky -mx-3 -mt-3 flex min-w-0 flex-col gap-2 bg-background px-3 pt-3 pb-2">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <h2 data-testid="item-title" className="min-w-0 card-title"><Truncate text={title} full={task.description && task.description !== title ? task.description : undefined} /></h2>
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"><StatusGlyph kind={state.glyph} label={state.label} />{state.label}</span>
          {running ? <Tooltip label={BACKGROUND_WORK.log.following}><span data-job-log-live data-following={followingShown || undefined} className="shrink-0 text-xs text-muted-foreground">{BACKGROUND_WORK.log.live}</span></Tooltip> : null}
        </div>
        {/* The file name always shows; a long folder is what gets cut. */}
        {file ? (
          <Tooltip label={file}>
            <p data-job-log-path className="flex min-w-0 type-code-inline text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{file.slice(0, file.lastIndexOf('/') + 1)}</span>
              <span className="shrink-0">{file.slice(file.lastIndexOf('/') + 1)}</span>
            </p>
          </Tooltip>
        ) : null}
      </div>
      {file ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="quiet" data-job-log-copy-path onClick={() => void copyText(file, 'the path')}><Copy />{BACKGROUND_WORK.log.copyPath}</Button>
          <Button size="sm" variant="quiet" data-job-log-reveal onClick={() => void preload().revealInFinder(file).catch(() => undefined)}><FolderOpen />{revealInFolderLabel(uiPlatform())}</Button>
          {log.reason === 'failed' ? <Button size="sm" variant="quiet" data-job-log-retry onClick={retry}><RetryIcon />{BACKGROUND_WORK.log.retry}</Button> : null}
        </div>
      ) : null}
      </div>
      {log.truncated ? <p data-job-log-truncated className="text-xs text-muted-foreground">{BACKGROUND_WORK.log.truncated(BACKGROUND_JOBS.logLines)}</p> : null}
      {log.loaded ? (
        <LinesViewer text={text} failed={task.status === 'failed'} running={running && !why} emptyText={why ?? BACKGROUND_WORK.log.empty} />
      ) : null}
      <div ref={endRef} aria-hidden />
    </div>
  );
}
