import { keysFor } from '#config';
import { Check, Copy, GitFork, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTurnModelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { IconButton, Tooltip } from '../ui';
import type { Answer } from './timeline';
import { usageLine, useMetered } from './usage';

/**
 * The row under a finished answer: Copy (markdown), Retry (sends the prompt again as a new turn) and
 * Fork (the whole session: the host cannot fork at a message yet). Targets are `control-sm`, aligned to the prose edge.
 * Hidden until hover or focus, except on the latest answer; every button is in the tab order, so focus reveals the row.
 */
export function AnswerActions({ sessionId, answer, latest }: { sessionId: string; answer: Answer; latest: boolean }) {
  const sa = useSessionActions();
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const canFork = useIdx((s) => s.sessions[sessionId]?.providerSessionId !== undefined);
  const [copied, setCopied] = useState(false);
  const metered = useMetered(sessionId);
  const modelLabel = useTurnModelLabel(answer.usage?.model);
  const copy = () => {
    void navigator.clipboard.writeText(answer.markdown).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <div role="group" aria-label="Answer actions"
      data-latest={latest || undefined}
      className={cn('-ml-1.5 flex items-center gap-0.5 transition-quick',
        // Latest: in the flow under the prose. Older: laid over the row gap below, so hidden rows take no space.
        latest ? 'mt-1' : 'absolute left-0 top-full z-10 opacity-0 group-hover/answer:opacity-100 focus-within:opacity-100')}>
      <Tooltip label={copied ? 'Copied' : 'Copy as Markdown'} {...(latest ? { keys: keysFor('answer.copy') } : {})}>
        <IconButton label="Copy answer" size="sm" variant="ghost-muted" onClick={copy} onBlur={() => setCopied(false)}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </Tooltip>
      {answer.promptId ? (
        <Tooltip label={working ? 'Wait for the current turn' : 'Send this prompt again'}>
          <IconButton label="Retry" size="sm" variant="ghost-muted" disabled={working}
            onClick={() => { if (answer.promptId) void sa.retryPrompt(sessionId, answer.promptId); }}>
            <RotateCcw />
          </IconButton>
        </Tooltip>
      ) : null}
      <Tooltip label={canFork ? 'Fork the whole chat into a new one' : 'Nothing to fork yet'} {...(canFork ? { keys: keysFor('session.fork') } : {})}>
        <IconButton label="Fork chat" size="sm" variant="ghost-muted" disabled={!canFork} onClick={() => void sa.forkSession(sessionId)}>
          <GitFork />
        </IconButton>
      </Tooltip>
      {/* Text-only turns have no "Worked for…" row, so their usage sits here, quiet, with the other answer actions. */}
      {answer.usage ? (
        <span data-testid="answer-usage" className="ml-1 text-xs tabular-nums text-muted-foreground">{usageLine(answer.usage, { metered, modelLabel })}</span>
      ) : null}
    </div>
  );
}
