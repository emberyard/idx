import { MODELS } from '#config';
import { isAutoModel } from '@idx/protocol/model-names';
import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/cn';
import { formatDuration, formatTokens, formatUsd, plural } from '../lib/format';
import { modelLabel, turnModelText } from '../composer/models';
import { useIdx } from '../store/context';
import { Button, DropdownMenu, type MenuEntry } from '../ui';
import { latestUsage, modelsUsed, useMetered } from './usage';

/**
 * ticket 156/187: the chat's model in the header. Names the model that really answered the last turn ("Auto → Gemini 3.5
 * Flash-Lite" when the chat asked for Auto) and opens a calm summary of the models this chat has used: per model the
 * replies, time and tokens (and cost on a metered account), plus the current and the requested one. Read-only: the composer picks.
 * A Claude chat shows it once it has a reply; a Gemini chat always (its CLI reports no plan to show instead).
 */
export function HeaderModelChip({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const model = useIdx((s) => s.sessions[sessionId]?.model);
  const models = useIdx((s) => s.models);
  const messages = useIdx((s) => s.messages[sessionId]);
  const metered = useMetered(sessionId);
  if (!kind) return null;
  const last = messages ? latestUsage(messages) : null;
  if (kind !== 'gemini' && !last?.model) return null;
  const provider = kind === 'gemini' ? 'gemini' : 'claude';
  const requested = model ?? (provider === 'gemini' ? MODELS.autoAlias : MODELS.defaultAlias);
  const current = modelLabel(model, models);
  const label = (last?.model ? turnModelText({ model: last.model, requestedModel: requested }, models, provider) : undefined)
    ?? (isAutoModel(model) && provider === 'gemini' ? MODELS.autoLabel : current);
  const used = messages ? modelsUsed(messages) : [];
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'now', label: `Now: ${current}${isAutoModel(requested) && last?.model ? ` (answering as ${modelLabel(last.model, models)})` : ''}` },
    ...(used.length > 0 ? [{ kind: 'separator', id: 'sep' } as MenuEntry, { kind: 'label', id: 'head', label: 'Used in this chat' } as MenuEntry] : [{ kind: 'label', id: 'none', label: 'No replies yet' } as MenuEntry]),
    ...used.map((u): MenuEntry => ({
      kind: 'label', id: `m:${u.model}`,
      label: `${modelLabel(u.model, models)} · ${plural(u.replies, 'reply', 'replies')} · ${formatDuration(u.ms)} · ${formatTokens(u.inputTokens)} in · ${formatTokens(u.outputTokens)} out${metered && u.costUsd > 0 ? ` · ≈ ${formatUsd(u.costUsd)}` : ''}`,
    })),
  ];
  return (
    <DropdownMenu label="Models used in this chat" align="end" entries={entries}
      trigger={(p) => (
        <Button {...p} data-testid="model-chip" variant="ghost-muted" size="xs" title={`Model: ${label}`} aria-label={`Model: ${label}`}
          className={cn('h-control-xs min-w-0 shrink gap-1 px-1.5 text-xs font-normal', className)}>
          <span className="truncate">{label}</span><ChevronDown aria-hidden />
        </Button>
      )} />
  );
}
