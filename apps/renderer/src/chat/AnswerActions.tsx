import { Check, Copy, GitFork, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { IconButton, Tooltip } from '../ui';
import type { Answer } from './timeline';

/**
 * The row under a finished answer: Copy (markdown), Retry (sends the prompt again as a new turn) and
 * Fork (the whole session: the host cannot fork at a message yet). Hidden until hover or focus, except
 * on the latest answer; every button is in the tab order, so focus reveals the row.
 */
export function AnswerActions({ sessionId, answer, latest }: { sessionId: string; answer: Answer; latest: boolean }) {
  const sa = useSessionActions();
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const canFork = useIdx((s) => s.sessions[sessionId]?.providerSessionId !== undefined);
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(answer.markdown).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div role="group" aria-label="Answer actions"
      className={cn('-ml-1.5 mt-1 flex items-center gap-0.5 transition-quick', !latest && 'opacity-0 group-hover/answer:opacity-100 focus-within:opacity-100')}>
      <Tooltip label={copied ? 'Copied' : 'Copy as Markdown'}>
        <IconButton label="Copy answer" size="xs" variant="ghost-muted" onClick={copy} onBlur={() => setCopied(false)}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </Tooltip>
      {answer.promptId ? (
        <Tooltip label={working ? 'Wait for the current turn' : 'Send this prompt again'}>
          <IconButton label="Retry" size="xs" variant="ghost-muted" disabled={working}
            onClick={() => { if (answer.promptId) void sa.retryPrompt(sessionId, answer.promptId); }}>
            <RotateCcw />
          </IconButton>
        </Tooltip>
      ) : null}
      <Tooltip label={canFork ? 'Fork the whole session into a new one' : 'Nothing to fork yet'}>
        <IconButton label="Fork session" size="xs" variant="ghost-muted" disabled={!canFork} onClick={() => void sa.forkSession(sessionId)}>
          <GitFork />
        </IconButton>
      </Tooltip>
    </div>
  );
}
