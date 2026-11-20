import { PROVENANCE } from '#config';
import { CornerDownRight } from 'lucide-react';
import { isUnresolvedModelId, modelLabel, useTurnModelLabel } from '../composer/models';
import { CliMark, agentOfSession } from '../ui/CliMark';
import { useIdx } from '../store/context';
import type { Lead } from './timeline';

const C = PROVENANCE.copy;

/**
 * ticket 823: the quiet line above the first reply of a turn: which CLI wrote it (its mark) and the model that answered, or
 * "Continued on its own" when no prompt began the turn. One per turn, never repeated on the rows that follow.
 */
export function TurnAuthor({ sessionId, lead }: { sessionId: string; lead: Lead }) {
  const session = useIdx((s) => s.sessions[sessionId]);
  const profiles = useIdx((s) => s.profiles);
  const models = useIdx((s) => s.models);
  const fromTurn = useTurnModelLabel(lead.usage);
  const agent = session ? agentOfSession(session, profiles) : null;
  const chatModel = session?.model && !isUnresolvedModelId(session.model, models) ? modelLabel(session.model, models) : undefined;
  const model = fromTurn ?? chatModel;
  // The chat header already names the agent. Repeat it only when this turn has a model or continued on its own.
  if (!lead.self && !model) return null;
  if (!agent && !lead.self) return null;
  // The session header already names this CLI and its model. The line earns its place when the turn used another model, or went on by itself.
  if (!lead.self && (model === undefined || model === chatModel)) return null;
  // ticket 1259 polish: a turn the agent began by itself (a background helper finished) stays in the main thread under one quiet label:
  // a small mark and "Continued on its own" in tertiary ink (the header already names the agent), plus the model only if it changed.
  if (lead.self) {
    return (
      <div data-turn-author data-self className="type-meta flex min-w-0 items-center gap-1.5 text-subtle-foreground">
        <CornerDownRight aria-hidden className="size-icon-sm shrink-0" />
        <span data-turn-self className="shrink-0">{C.onItsOwn}</span>
        {model && model !== chatModel ? <span data-turn-model className="min-w-0 truncate">{`\u00b7 ${model}`}</span> : null}
      </div>
    );
  }
  return (
    <div data-turn-author data-self={lead.self || undefined} className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {session && agent ? <CliMark session={session} agent={agent} always words surface="panel" /> : null}
      {model ? <span data-turn-model className="min-w-0 truncate">{model}</span> : null}
      {lead.self ? <span data-turn-self className="shrink-0">{agent && model ? '· ' : ''}{C.onItsOwn}</span> : null}
    </div>
  );
}
