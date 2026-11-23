import { PROVENANCE } from '#config';
import { CornerDownRight } from 'lucide-react';
import { isUnresolvedModelId, modelLabel, useTurnModelLabel } from '../composer/models';
import { CliMark, agentOfSession } from '../ui/CliMark';
import { ModelName } from '../ui/ModelName';
import { Tooltip } from '../ui/Tooltip';
import { useIdx } from '../store/context';
import type { Lead } from './timeline';

const C = PROVENANCE.copy;

/**
 * ticket 823 / v5: the quiet line above the first reply of a turn: the agent that wrote it (its real mark and name) and the model that answered, or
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
  // v5: every reply starts under one quiet label (the real agent mark, its name, the model). The header names no agent.
  if (!lead.self && !agent) return null;
  // ticket 1259 polish: a turn the agent began by itself (a background helper finished) stays in the main thread under one quiet label:
  // a small mark and "Continued on its own" in tertiary ink. Real-app sweep: the model suffix read as internal words ("Opus → Claude Opus 5.5"); it lives in the work line's hover.
  if (lead.self) {
    return (
      <div data-turn-author data-self className="type-meta flex min-w-0 items-center gap-1.5 text-subtle-foreground">
        <CornerDownRight aria-hidden className="size-icon-sm shrink-0" />
        <span data-turn-self className="shrink-0">{C.onItsOwn}</span>
      </div>
    );
  }
  return (
    <div data-turn-author className="type-meta flex min-w-0 items-center gap-2 font-medium text-muted-foreground">
      {session && agent ? <CliMark session={session} agent={agent} always words surface="panel" /> : null}
      {/* ticket 1370: a long name is cut in the middle with its tag kept; the whole name is in the app tooltip. */}
      {model ? <Tooltip label={model} className="min-w-0"><span data-turn-model className="flex min-w-0 font-normal text-subtle-foreground"><ModelName text={model} className="min-w-0" /></span></Tooltip> : null}
    </div>
  );
}
