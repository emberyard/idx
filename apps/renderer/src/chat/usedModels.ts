import { MODELS } from '#config';
import { isAutoModel } from '@idx/protocol/model-names';
import { formatDuration, formatTokens, formatUsd, plural } from '../lib/format';
import { modelLabel } from '../composer/models';
import type { ModelInfo } from '../host/rpc';
import { useIdx } from '../store/context';
import type { MenuEntry } from '../ui';
import { latestUsage, modelsUsed, useMetered } from './usage';

/**
 * ticket 156/187/230: the models this chat has used (per model the replies, time and tokens, and cost on a metered account),
 * with the model it runs now. It lives at the end of the composer's Model menu: the model is shown and changed in ONE place
 * (the composer), never also as a chip in the chat header. Each reply's footer names the model that really answered.
 */
export function usedModelEntries(a: { requested: string | null | undefined; kind: 'claude' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode'; models: readonly ModelInfo[]; messages: Parameters<typeof modelsUsed>[0] | undefined; metered: boolean }): MenuEntry[] {
  const { models, messages, metered } = a;
  const last = messages ? latestUsage(messages) : null;
  const used = messages ? modelsUsed(messages) : [];
  // A Claude chat has nothing to add before its first reply; a Gemini chat names "Auto" as it resolves.
  if (a.kind === 'claude' && !last?.model) return [];
  const requested = a.requested ?? (a.kind !== 'claude' ? MODELS.autoAlias : MODELS.defaultAlias);
  const answering = isAutoModel(requested) && last?.model ? ` (answering as ${modelLabel(last.model, models)})` : '';
  return [
    { kind: 'separator', id: 'sep-used' },
    ...(used.length > 0 ? [{ kind: 'label', id: 'used-head', label: `Used in this chat${answering}` } as MenuEntry] : [{ kind: 'label', id: 'used-none', label: 'No replies yet' } as MenuEntry]),
    ...used.map((u): MenuEntry => ({
      kind: 'label', id: `m:${u.model}`,
      label: `${modelLabel(u.model, models)} · ${plural(u.replies, 'reply', 'replies')} · ${formatDuration(u.ms)} · ${formatTokens(u.inputTokens)} in · ${formatTokens(u.outputTokens)} out${metered && u.costUsd > 0 ? ` · ≈ ${formatUsd(u.costUsd)}` : ''}`,
    })),
  ];
}

export function useUsedModelEntries(sessionId: string | null): MenuEntry[] {
  const kind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const model = useIdx((s) => (sessionId ? s.sessions[sessionId]?.model : undefined));
  const models = useIdx((s) => s.models);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] : undefined));
  const metered = useMetered(sessionId);
  if (!sessionId || !kind) return [];
  return usedModelEntries({ requested: model, kind: kind === 'gemini' || kind === 'grok' || kind === 'cursor' || kind === 'kimi' || kind === 'opencode' ? kind : 'claude', models, messages, metered });
}
