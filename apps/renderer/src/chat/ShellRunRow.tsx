import { DETAILS, RENDERER, SHELL_MODE } from '#config';
import { Copy, PanelRight, Square, SquareTerminal } from 'lucide-react';
import { useContext, useLayoutEffect, useRef } from 'react';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { useNow } from '../lib/useNow';
import { Linkified } from '../links/Linkified';
import { useActions } from '../store/context';
import { Button, FOLD_HEADER, FoldChevron, IconButton, StatusGlyph, Tooltip, useFold } from '../ui';
import { agentTickMs } from '../details/agentFacts';
import { OpenChip } from '../details/OpenChip';
import { refOfCall } from '../details/itemKinds';
import { projectRelative } from './paths';
import { useFoldDefault } from './detailLevel';
import { formatElapsed } from './toolSteps';
import { OutputBlock, ProjectRootContext } from './ToolStep';
import type { TimelineItem } from './timeline';

type ShellItem = Extract<TimelineItem, { kind: 'shell' }>;
const C = SHELL_MODE.copy;

/** How the run stands, as a person reads it: "Running 4s", "Done 1.2s", "Exit 2 0.3s", "Stopped 12s". */
function endState(p: ShellItem['part'], elapsed: number | null): { word: string; fact: string | null } {
  const time = elapsed !== null ? formatElapsed(elapsed) : null;
  if (p.status === 'running') return { word: C.running, fact: time };
  if (p.status === 'stopped') return { word: C.stopped, fact: time };
  if (p.status === 'failed') return { word: C.failed(p.exitCode ?? null), fact: time };
  return { word: C.done, fact: time };
}

/** The tail of what a running command has printed, kept in view as it grows. */
function LiveOutput({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const stick = useRef(true);
  const tail = text.split('\n').slice(-RENDERER.toolOutputPreviewLines * 2).join('\n');
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
  };
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
  }, [tail]);
  return (
    <pre ref={ref} onScroll={onScroll} data-output data-live className="max-h-composer-max overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-well-border bg-well px-2.5 py-2 type-code text-well-foreground">
      <Linkified text={tail} />
    </pre>
  );
}

/**
 * ticket 357: a command the person ran with `!`: "You ran", the command, live output, how it ended, Stop while it runs, Copy, and the
 * Details chip for a long output. One fold like a tool step, with its own Detail-level default (it is what they asked for, so it
 * is open unless the level is Summary; a failed one is always open).
 */
export function ShellRunRow({ item, sessionId, enter }: { item: ShellItem; sessionId: string; enter?: boolean | undefined }) {
  const { part, call } = item;
  const actions = useActions();
  const running = part.status === 'running';
  const failed = part.status === 'failed';
  const root = useContext(ProjectRootContext);
  const fold = useFold(item.id, useFoldDefault('shell', { failed }));
  const now = useNow(agentTickMs(running));
  const elapsed = running ? Math.max(0, now - part.startedAt) : part.durationMs ?? null;
  const end = endState(part, elapsed);
  const details = running ? null : refOfCall(call);
  const firstLine = part.command.split('\n').find((l) => l.trim() !== '') ?? part.command;
  const multi = part.command.trim().includes('\n');
  const where = projectRelative(root, part.cwd) || part.cwd;
  const copyAll = () => void copyText(`$ ${part.command}${part.output ? `\n${part.output.replace(/\n$/, '')}` : ''}`, 'Command and output');
  return (
    <div data-shell-run data-status={part.status} data-testid="shell-run" className={cn('min-w-0', enter && 'animate-message-in')}>
      <div className="flex min-w-0 items-center gap-1">
        <Button variant="quiet" size="sm" {...fold.buttonProps} className="justify-start gap-1.5 font-normal group/step flex-1 gap-2 text-foreground min-w-0">
          <FoldChevron open={fold.open} />
          <SquareTerminal aria-hidden className={cn('size-icon shrink-0', failed ? 'text-error-foreground' : 'text-muted-foreground')} />
          <span className="shrink-0 font-normal">{C.rowTitle}</span>
          <span data-shell-command title={part.command} className="min-w-0 truncate type-code-inline text-muted-foreground">{firstLine}{multi ? ' …' : ''}</span>
          <span className="flex-1" />
          {running ? <span data-running className="flex shrink-0 items-center"><StatusGlyph kind="working" label="Running" /></span> : null}
          <span data-shell-state className={cn('shrink-0 text-xs', failed ? 'text-error-foreground' : 'text-muted-foreground')}>{end.word}</span>
          {end.fact ? <span data-elapsed className="shrink-0 text-xs text-muted-foreground tabular-nums">{end.fact}</span> : null}
        </Button>
        {running ? (
          <Tooltip label={C.stop}>
            <IconButton label={C.stop} size="xs" variant="quiet" data-testid="shell-stop" onClick={() => void actions.stopShell(sessionId, item.id)}><Square /></IconButton>
          </Tooltip>
        ) : null}
        <Tooltip label={C.copyBoth}>
          <IconButton label={C.copyBoth} size="xs" variant="quiet" data-testid="shell-copy" onClick={copyAll}><Copy /></IconButton>
        </Tooltip>
        {details ? <OpenChip item={details} label={DETAILS.copy.openOutput}><PanelRight aria-hidden />{DETAILS.copy.openOutput}</OpenChip> : null}
      </div>
      {part.context === 'unsupported' ? <p data-shell-context="unsupported" className="ml-6 text-xs text-muted-foreground">{C.contextUnsupported}</p> : null}
      {fold.open ? (
        <div {...fold.panelProps} className="mb-2 ml-6 mt-0.5 flex min-w-0 flex-col gap-1">
          {multi ? <pre data-shell-script className="max-h-composer-max overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-md border border-well-border bg-well px-2.5 py-2 type-code text-well-foreground">{part.command}</pre> : null}
          {part.error ? <p data-shell-error className="text-xs text-error-foreground wrap-anywhere">{part.error}</p> : null}
          {part.output.trim() === ''
            ? (running ? null : <p data-shell-empty className="text-xs text-muted-foreground">{C.noOutput}</p>)
            : running ? <LiveOutput text={part.output} /> : <OutputBlock text={part.output} error={failed} chipFor={call} />}
          {part.omittedChars ? <p data-shell-cut className="text-xs text-muted-foreground">{C.cutNote(part.omittedChars)}</p> : null}
          <p data-shell-facts className="text-xs text-muted-foreground tabular-nums">
            {[where, part.status === 'failed' && part.exitCode !== null && part.exitCode !== undefined ? C.exit(part.exitCode) : null,
              part.context === 'pending' ? C.contextPending : part.context === 'sent' ? C.contextSent : null].filter(Boolean).join(' · ')}
          </p>
        </div>
      ) : null}
    </div>
  );
}
