import { useTurnModelLabel } from '../composer/models';
import { cn } from '../lib/cn';
import type { Usage } from './usage';
import { usageBriefLine, usageLine, useMetered } from './usage';

/**
 * ticket 187: the quiet one-line footer of a finished reply: "Gemini 3.5 Flash-Lite · 21.6k in · 35 out · 2s" (the model as
 * it really answered; "Auto → …" when the chat asked for Auto). Always visible, muted. When the model is the same as the
 * footer before it, only "35 out · 2s" shows; the title always holds the full line.
 */
export function TurnFooter({ sessionId, usage, sameModel = false, className }: { sessionId: string; usage: Usage; sameModel?: boolean | undefined; className?: string | undefined }) {
  const metered = useMetered(sessionId);
  const modelLabel = useTurnModelLabel(usage);
  const full = usageLine(usage, { metered, modelLabel });
  return (
    <span data-testid="answer-usage" data-same-model={sameModel || undefined} title={full} className={cn('text-xs tabular-nums text-muted-foreground', className)}>
      {sameModel ? usageBriefLine(usage, { metered }) : full}
    </span>
  );
}
