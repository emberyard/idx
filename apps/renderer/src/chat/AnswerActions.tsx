import { keysFor, LESSONS } from '#config';
import { BookmarkPlus, Check, Copy, GitFork, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { openSaveLesson } from '../lessons/lessonsUi';
import { useLab } from '../store/labs';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { IconButton, Tooltip } from '../ui';
import type { Answer } from './timeline';
import { TurnFooter } from './TurnFooter';

/**
 * The row under a finished answer: Copy (markdown), Retry (sends the prompt again as a new turn; a circular arrow) and
 * Fork (the whole session: the host cannot fork at a message yet). Targets are `control-sm`, aligned to the prose edge.
 * Hidden until hover or focus, except on the latest answer; every button is in the tab order, so focus reveals the row.
 */
export function AnswerActions({ sessionId, answer, latest }: { sessionId: string; answer: Answer; latest: boolean }) {
  const sa = useSessionActions();
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const canFork = useIdx((s) => s.sessions[sessionId]?.providerSessionId !== undefined);
  const lessons = useLab(LESSONS.labId);
  const session = useIdx((s) => s.sessions[sessionId]);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(answer.markdown).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div className="mt-1 flex min-w-0 items-center gap-2">
      {/* ticket 381: the buttons' tips open BELOW the row: above it they sat on the answer text being read. */}
      {/* ticket 187: the footer is always visible; only the buttons wait for hover or focus (except on the latest answer). */}
      {answer.usage ? <TurnFooter sessionId={sessionId} usage={answer.usage} sameModel={answer.sameModel === true} omitTime={answer.timeShown === true} className="min-w-0 truncate" /> : null}
      <div role="group" aria-label="Answer actions"
        data-latest={latest || undefined}
        className={cn('flex shrink-0 items-center gap-0.5 transition-quick', latest ? 'opacity-100' : 'opacity-0 group-hover/answer:opacity-100 focus-within:opacity-100')}>
        <Tooltip side="bottom" label={copied ? 'Copied' : 'Copy this answer (Markdown)'} keys={keysFor('answer.copy')}>
          <IconButton label="Copy answer" size="sm" variant="ghost-muted" onClick={copy} onBlur={() => setCopied(false)}>
            {copied ? <Check /> : <Copy />}
          </IconButton>
        </Tooltip>
        {answer.promptId ? (
          <Tooltip side="bottom" label={working ? 'Wait for the current turn' : 'Retry: ask again for a new answer'}>
            <IconButton label="Retry" size="sm" variant="ghost-muted" disabled={working}
              onClick={() => { if (answer.promptId) void sa.retryPrompt(sessionId, answer.promptId); }}>
              <RefreshCw />
            </IconButton>
          </Tooltip>
        ) : null}
        {lessons.allows({ projectId: session?.projectId ?? null }) ? (
          <Tooltip side="bottom" label={LESSONS.copy.saveTip}>
            <IconButton label={LESSONS.copy.saveAs} size="sm" variant="ghost-muted"
              onClick={() => openSaveLesson({ sessionId, projectId: session?.projectId ?? null, cli: session?.kind ?? null, fix: answer.markdown, promptId: answer.promptId })}>
              <BookmarkPlus />
            </IconButton>
          </Tooltip>
        ) : null}
        <Tooltip side="bottom" label={canFork ? 'Fork: copy this whole chat into a new one' : 'Nothing to fork yet'} {...(canFork ? { keys: keysFor('session.fork') } : {})}>
          <IconButton label="Fork chat" size="sm" variant="ghost-muted" disabled={!canFork} onClick={() => void sa.forkSession(sessionId)}>
            <GitFork />
          </IconButton>
        </Tooltip>
      </div>
    </div>
  );
}
