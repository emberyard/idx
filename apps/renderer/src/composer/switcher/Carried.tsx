import { AGENT_CHOICE_LABEL, CLI_MARK, MODEL_SWITCHER, type AgentChoice } from '#config';
import { ArrowLeftRight, ArrowRight, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useActions, useIdx, useIdxStore } from '../../store/context';
import { BrandIcon } from '../../ui/BrandIcon';
import { Button, IconButton, TextLink, Tooltip } from '../../ui';
import { modelLabel } from '../models';
import type { ModelInfo } from '../../host/rpc';
import { splitCarried, type CarriedParts } from './carry';

const C = MODEL_SWITCHER.copy;
const NO_MODELS: readonly ModelInfo[] = [];
/** The agent behind a name the pack or the header used ("Claude", "Gemini CLI", "Grok Build"…). */
const agentOfName = (name: string): AgentChoice | null => (Object.entries(AGENT_CHOICE_LABEL).find(([, n]) => n === name)?.[0]
  ?? Object.entries(CLI_MARK.names).find(([, n]) => n === name)?.[0] ?? null) as AgentChoice | null;
const nameOfKind = (kind: string): string => CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;

/**
 * ticket 1266: the ONE mark where a chat went on in another agent: a hairline across the column broken by a swap glyph, "Handed over",
 * the earlier agent's mark and model, an arrow, the new agent's mark and model, and how much was carried in words. Pressing it shows
 * where it came from, opens the earlier chat, and shows exactly what the new agent was given. The carried text itself never shows as a
 * message: the conversation above this line is the earlier chat's own messages, drawn as they were.
 */
function HandOverLine({ from, fromAgent, to, toAgent, parts, trailing }: { from: string; fromAgent: AgentChoice | null; to: string; toAgent: AgentChoice | null; parts: CarriedParts | null; trailing?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const actions = useActions();
  const parentProject = useIdx((s) => (parts ? s.sessions[parts.parentId]?.projectId ?? null : null));
  const label = `${C.marker.label}: ${from} → ${to}`;
  return (
    <div data-carried-marker className="flex flex-col items-center gap-2">
      <div className="flex w-full min-w-0 items-center gap-3">
        <span aria-hidden className="h-px min-w-6 flex-1 bg-border" />
        <Button size="sm" variant="quiet" data-continued aria-expanded={parts ? open : undefined} aria-controls={open ? panel : undefined} aria-label={label}
          onClick={() => { if (parts) setOpen(!open); }} className="min-w-0 max-w-full">
          <ArrowLeftRight aria-hidden />
          <span className="shrink-0">{C.marker.label}</span>
          {fromAgent ? <BrandIcon id={fromAgent} size="icon" /> : null}
          <span data-from className="min-w-0 truncate text-foreground">{from}</span>
          <ArrowRight aria-hidden />
          {toAgent ? <BrandIcon id={toAgent} size="icon" /> : null}
          <span data-to className="min-w-0 truncate text-foreground">{to}</span>
          {parts ? <span className="shrink-0">{`· ${C.marker.sizes(parts.exchanges, parts.listed)}`}</span> : null}
        </Button>
        <span aria-hidden className="h-px min-w-6 flex-1 bg-border" />
        {trailing}
      </div>
      {open && parts ? (
        <div id={panel} className="flex w-full flex-col gap-2 type-meta text-muted-foreground">
          <div className="flex flex-wrap items-center justify-center gap-x-3">
            <span>{C.marker.from(parts.title, parts.cli)}</span>
            {parentProject ? <TextLink onClick={() => void actions.openChat(parentProject, parts.parentId)}>{C.marker.open}</TextLink> : null}
          </div>
          <pre data-carried-pack aria-label={C.marker.show}
            className="max-h-[calc(var(--idx-size-spacing)*100)] w-full overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-border p-3 type-code text-muted-foreground">{parts.pack}</pre>
        </div>
      ) : null}
    </div>
  );
}

/** The line in the chat at the message that carried the earlier conversation (that message's carried part is never drawn). */
export function CarriedMarker({ sessionId, parts }: { sessionId: string; parts: CarriedParts }) {
  const kind = useIdx((s) => s.sessions[sessionId]?.kind ?? '');
  const model = useIdx((s) => s.sessions[sessionId]?.model ?? null);
  const models = useIdx((s) => (s.modelsAccount === s.sessions[sessionId]?.profileId ? s.models : NO_MODELS));
  // What really answered first in this chat names the line once it has answered (a "Default" pick resolves to its real model).
  const answered = useIdx((s) => {
    // Usage arrives on its own row, whatever its role.
    for (const m of s.messages[sessionId] ?? []) {
      const u = m.parts.find((p) => p.type === 'usage') as { model?: string } | undefined;
      if (u?.model) return u.model;
    }
    return null;
  });
  const to = answered ? modelLabel(answered, models) : parts.toModel ?? (model ? modelLabel(model, models) : nameOfKind(kind));
  const toAgent = (kind || (parts.toCli ? agentOfName(parts.toCli) : null) || null) as AgentChoice | null;
  return <HandOverLine from={parts.model ?? parts.cli} fromAgent={agentOfName(parts.cli)} to={to} toAgent={toAgent} parts={parts} />;
}

/** Above the box of a chat that just went on in another agent, until its next message: the same line, with a way to drop the carried part. */
export function CarryChip({ sessionId }: { sessionId: string }) {
  const store = useIdxStore();
  const carry = useIdx((s) => s.carryBySession[sessionId]);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  if (!carry) return null;
  const parts = splitCarried(carry.text);
  const drop = (
    <Tooltip label={C.confirm.cancel}>
      <IconButton size="sm" variant="quiet" label={C.confirm.cancel} onClick={() => store.setState((st) => { const { [sessionId]: _gone, ...rest } = st.carryBySession; return { carryBySession: rest }; })}><X /></IconButton>
    </Tooltip>
  );
  return (
    <div data-carry-chip className="mb-3 min-w-0">
      <HandOverLine from={parts?.model ?? parts?.cli ?? ''} fromAgent={parts ? agentOfName(parts.cli) : null} to={carry.model ?? carry.cli} toAgent={(kind ?? null) as AgentChoice | null} parts={parts} trailing={drop} />
    </div>
  );
}
