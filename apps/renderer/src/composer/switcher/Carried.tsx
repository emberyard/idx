import { AGENT_CHOICE_LABEL, CLI_MARK, MODEL_SWITCHER, type AgentChoice } from '#config';
import { BrandIcon } from '../../ui/BrandIcon';
import { ArrowLeftRight, ArrowRight, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useActions, useIdx, useIdxStore } from '../../store/context';
import { Button, IconButton, TextLink, Tooltip } from '../../ui';
import { modelLabel } from '../models';
import { tokensText } from './switcherModel';
import { splitCarried, type CarriedParts } from './carry';

const C = MODEL_SWITCHER.copy;

/**
 * ticket 1266: where a chat continues from another agent's chat. The exchanges that were carried word for word show first, as the chat
 * they came from (so it reads as one conversation), then ONE quiet centred divider at the point of the switch: a hairline broken by a
 * swap glyph, "Handed over", the earlier agent's mark and model, an arrow, this agent's mark and model. Pressing it shows what was carried
 * and what was left out (listed, not copied), and opens the earlier chat. Nothing in it is sent again.
 */
export function CarriedMarker({ sessionId, parts }: { sessionId: string; parts: CarriedParts }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const actions = useActions();
  const kind = useIdx((s) => s.sessions[sessionId]?.kind ?? '');
  const model = useIdx((s) => s.sessions[sessionId]?.model ?? null);
  const models = useIdx((s) => s.models);
  const parentProject = useIdx((s) => s.sessions[parts.parentId]?.projectId ?? null);
  const cli = CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;
  const fromAgent = (Object.entries(AGENT_CHOICE_LABEL).find(([, name]) => name === parts.cli)?.[0] ?? null) as AgentChoice | null;
  const toModel = modelLabel(model, models);
  const label = `${C.marker.label}: ${parts.cli}${parts.model ? ` ${parts.model}` : ''} \u2192 ${C.marker.continued(cli, toModel)}`;
  return (
    <div data-carried-marker className="flex flex-col gap-6">
      {parts.turns.map((t, i) => (
        <div key={i} data-carried-turn className="flex flex-col gap-3">
          <div className="flex justify-end"><div className="max-w-bubble-max whitespace-pre-wrap wrap-anywhere rounded-xl bg-message px-3.5 py-2.5 text-read">{t.ask}</div></div>
          {t.replies.map((r, j) => <p key={j} className="whitespace-pre-wrap wrap-anywhere text-read text-foreground">{r}</p>)}
        </div>
      ))}
      <div className="flex flex-col items-center gap-2">
        <div className="flex w-full items-center gap-3">
          <span aria-hidden className="h-px flex-1 bg-border" />
          <Button size="sm" variant="quiet" data-continued aria-expanded={open} aria-controls={open ? panel : undefined} aria-label={label} onClick={() => setOpen(!open)}>
            <ArrowLeftRight aria-hidden />
            <span>{C.marker.label}</span>
            {fromAgent ? <BrandIcon id={fromAgent} size="icon" /> : null}
            <span className="text-foreground">{parts.model ?? parts.cli}</span>
            <ArrowRight aria-hidden />
            {kind ? <BrandIcon id={kind as AgentChoice} size="icon" /> : null}
            <span className="text-foreground">{toModel}</span>
          </Button>
          <span aria-hidden className="h-px flex-1 bg-border" />
        </div>
        {open ? (
          <div id={panel} className="flex w-full flex-col gap-2 type-meta text-muted-foreground">
            <div className="flex flex-wrap items-center justify-center gap-x-3">
              <span>{C.marker.from(parts.title, parts.cli)} · {C.marker.sizes(parts.exchanges, parts.listed)}</span>
              {parentProject ? <TextLink onClick={() => void actions.openChat(parentProject, parts.parentId)}>{C.marker.open}</TextLink> : null}
            </div>
            <pre data-carried-pack aria-label={C.marker.show}
              className="max-h-[calc(var(--idx-size-spacing)*100)] w-full overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-border p-3 type-code text-muted-foreground">{parts.pack}</pre>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Above the box of a chat that just went on in another agent, until its next message: the last carried exchanges as they read in the
 * earlier chat, and the hand-over line, so it reads as the same conversation going on. The cross sends the next message without it. */
export function CarryChip({ sessionId }: { sessionId: string }) {
  const store = useIdxStore();
  const carry = useIdx((s) => s.carryBySession[sessionId]);
  const draftAgent = useIdx((s) => s.sessions[sessionId]?.kind);
  const parts = carry ? splitCarried(carry.text) : null;
  const parentKind = useIdx((s) => (parts ? s.sessions[parts.parentId]?.kind : undefined));
  if (!carry) return null;
  const turns = parts?.turns.slice(-2) ?? [];
  const from = parentKind ? carryCli(parentKind) : parts?.cli ?? '';
  return (
    <div data-carry-chip className="mb-3 flex min-w-0 flex-col gap-3">
      {turns.length > 0 ? (
        <div className="flex max-h-[calc(var(--idx-size-spacing)*80)] flex-col gap-4 overflow-y-auto">
          {turns.map((t, i) => (
            <div key={i} className="flex flex-col gap-2">
              <div className="flex justify-end"><div className="max-w-bubble-max whitespace-pre-wrap wrap-anywhere rounded-xl bg-message px-3.5 py-2.5 text-read">{t.ask}</div></div>
              {t.replies.map((r, j) => <p key={j} className="line-clamp-4 whitespace-pre-wrap wrap-anywhere text-read text-foreground">{r}</p>)}
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-3 type-meta text-muted-foreground">
        <span aria-hidden className="h-px flex-1 bg-border" />
        <span className="flex min-w-0 shrink items-center gap-1.5">
          <ArrowLeftRight aria-hidden className="size-icon-sm shrink-0" />
          <span className="shrink-0">{C.marker.label}</span>
          {parentKind ? <BrandIcon id={parentKind as AgentChoice} size="icon" /> : null}
          <span className="truncate text-foreground">{parts?.model ?? from}</span>
          <ArrowRight aria-hidden className="size-icon-sm shrink-0" />
          {draftAgent ? <BrandIcon id={draftAgent as AgentChoice} size="icon" /> : null}
          <span className="truncate text-foreground">{carry.model ?? carry.cli}</span>
          <span className="shrink-0">· {C.marker.sizes(carry.turns, carry.omitted)} · {C.marker.tokens(tokensText(carry.chars))}</span>
        </span>
        <span aria-hidden className="h-px flex-1 bg-border" />
        <Tooltip label={C.confirm.cancel}>
          <IconButton size="sm" variant="quiet" label={C.confirm.cancel} onClick={() => store.setState((st) => { const { [sessionId]: _gone, ...rest } = st.carryBySession; return { carryBySession: rest }; })}><X /></IconButton>
        </Tooltip>
      </div>
    </div>
  );
}
const carryCli = (kind: string): string => CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;
