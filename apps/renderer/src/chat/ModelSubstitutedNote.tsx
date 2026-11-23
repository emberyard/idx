import { MODELS } from '#config';
import { substitution } from '../composer/models';
import { useIdx } from '../store/context';
import { latestUsage } from './usage';

/** One plain line when the agent ran a turn on another model than this chat asked for. It names both; the chip already shows the one in use. */
export function ModelSubstitutedNote({ sessionId }: { sessionId: string }) {
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const usage = useIdx((s) => latestUsage(s.messages[sessionId] ?? []));
  const models = useIdx((s) => s.models);
  const swapped = kind === 'gemini' ? substitution(usage, models) : null;
  if (!swapped) return null;
  return <p role="status" data-model-substituted className="type-meta wrap-anywhere text-muted-foreground">{MODELS.substituted(swapped.asked, swapped.ran)}</p>;
}
