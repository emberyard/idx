import { cn } from '../lib/cn';
import { isAutoModel } from '@idx/protocol/model-names';
import { modelLabel, turnModelText } from '../composer/models';
import { latestUsage } from './usage';
import { useIdx } from '../store/context';

/**
 * ticket 156: a Gemini chat's model in the chat header, next to its account chip (a Claude chat gets its plan from the
 * CLI; Gemini reports none, so without this the header showed only the token count). Read-only: the composer picks.
 */
export function HeaderModelChip({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const model = useIdx((s) => s.sessions[sessionId]?.model);
  const models = useIdx((s) => s.models);
  const messages = useIdx((s) => s.messages[sessionId]);
  if (kind !== 'gemini') return null;
  // ticket 166: on Auto the chip names the model that answered the last turn ("Auto → Gemini 3.8 Flash"), never just "Auto".
  const last = messages ? latestUsage(messages) : null;
  const label = (isAutoModel(model) && last?.model ? turnModelText({ model: last.model, requestedModel: model ?? 'auto' }, models, 'gemini') : undefined) ?? modelLabel(model, models);
  return (
    <span data-testid="model-chip" title={`Model: ${label}`} aria-label={`Model: ${label}`}
      className={cn('inline-flex h-control-xs min-w-0 shrink items-center rounded-md px-1.5 text-xs text-muted-foreground', className)}>
      <span className="truncate">{label}</span>
    </span>
  );
}
