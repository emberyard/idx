import { MODEL_SWITCHER, PROVENANCE, RESTART_RESUME } from '#config';
import { CornerDownRight } from 'lucide-react';
import { isUnresolvedModelId, modelLabel, useTurnModelLabel } from '../composer/models';
import { CliMark, agentOfSession } from '../ui/CliMark';
import { ModelName } from '../ui/ModelName';
import { accountTag, withAccount } from '../accounts/shortName';
import { Tooltip } from '../ui/Tooltip';
import { useIdx } from '../store/context';
import type { Lead } from './timeline';
import type { ModelInfo } from '../host/rpc';

const C = PROVENANCE.copy;

/**
 * ticket 1380: the name of the model that wrote a reply, from what the chat stored about that reply only: its own record, else the model
 * the chat's "Model changed to …" lines say was in force. The chat's current model names only a turn still running (it has no record yet);
 * an older reply with nothing stored shows no model rather than a wrong one. Before, every reply without a record borrowed the current model,
 * so switching the chat renamed its earlier replies.
 */
export function replyModelLabel(lead: Lead, chatModel: string | undefined, models: readonly ModelInfo[]): string | undefined {
  const ref = lead.model;
  if (ref?.id) return modelLabel(ref.id, models);
  if (ref?.name) return ref.name;
  if (lead.live && chatModel && !isUnresolvedModelId(chatModel, models)) return modelLabel(chatModel, models);
  return undefined;
}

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
  const model = fromTurn ?? replyModelLabel(lead, session?.model, models);
  // ticket 1402: the account that wrote this reply, from the reply's own record (a running turn: the chat's account), only when its agent has several.
  const accountId = lead.usage?.profileId ?? (lead.live ? session?.profileId : undefined);
  const account = accountId ? accountTag(profiles.find((p) => p.id === accountId), profiles) : null;
  // v5: every reply starts under one quiet label (the real agent mark, its name, the model). The header names no agent.
  if (!lead.self && !agent) return null;
  // ticket 1259 polish: a turn the agent began by itself (a background helper finished) stays in the main thread under one quiet label:
  // a small mark and "Continued on its own" in tertiary ink. Real-app sweep: the model suffix read as internal words ("Opus → Claude Opus 5.5"); it lives in the work line's hover.
  if (lead.self) {
    return (
      <div data-turn-author data-self className="type-meta flex min-w-0 items-center gap-1.5 text-subtle-foreground">
        <CornerDownRight aria-hidden className="size-icon-sm shrink-0" />
        <span data-turn-self className="shrink-0">{lead.restart ? RESTART_RESUME.copy.resumedMarker : C.onItsOwn}</span>
      </div>
    );
  }
  return (
    <div data-turn-author className="type-meta flex min-w-0 items-center gap-2 font-medium text-muted-foreground">
      {session && agent ? <CliMark session={session} agent={agent} always words surface="panel" /> : null}
      {/* ticket 1370: a long name is cut in the middle with its tag kept; the whole name is in the app tooltip. */}
      {model ? <Tooltip label={withAccount(model, account)} className="min-w-0"><span data-turn-model className="flex min-w-0 font-normal text-subtle-foreground"><ModelName text={model} className="min-w-0" /></span></Tooltip> : null}
      {account ? <span data-turn-account className="shrink-0 whitespace-nowrap font-normal text-subtle-foreground">{MODEL_SWITCHER.copy.chipAccount(account)}</span> : null}
    </div>
  );
}
